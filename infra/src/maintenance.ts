import {
  DescribeRuleCommand,
  DisableRuleCommand,
  EnableRuleCommand,
  ListRulesCommand,
  ListTargetsByRuleCommand,
  type EventBridgeClient,
} from '@aws-sdk/client-eventbridge';
import {
  DeleteFunctionConcurrencyCommand,
  GetFunctionConcurrencyCommand,
  ListFunctionsCommand,
  PutFunctionConcurrencyCommand,
  type LambdaClient,
} from '@aws-sdk/client-lambda';
import { apiFunctions } from './api-functions.ts';
import { cleanupRuleDescription, functionDescription, type StageName } from './config.ts';

export const maintenanceActions = ['stop', 'status', 'reopen'] as const;
export type MaintenanceAction = (typeof maintenanceActions)[number];

export interface MaintenanceClients {
  lambda: LambdaClient;
  events: EventBridgeClient;
}

/** Work that has already started may continue for as long as the longest timeout. */
export const waitMinutes = Math.ceil(
  Math.max(...Object.values(apiFunctions).map(({ timeoutSeconds }) => timeoutSeconds)) / 60,
);

/** Collects all pages of a list. */
async function allPages<T>(
  read: (token: string | undefined) => Promise<{ items: T[] | undefined; next?: string }>,
): Promise<T[]> {
  const found: T[] = [];
  let token: string | undefined;
  do {
    const { items, next } = await read(token);
    found.push(...(items ?? []));
    token = next;
  } while (token);
  return found;
}

function exactlyOne<T>(matches: T[], what: string): T {
  const [first] = matches;
  if (first === undefined || matches.length !== 1) {
    throw new Error(`Found ${matches.length} instead of 1: ${what}.`);
  }
  return first;
}

/** Finds the stage's functions and cleanup schedule. Changes nothing. */
async function findTargets({ lambda, events }: MaintenanceClients, stage: StageName) {
  const deployed = await allPages(async (Marker) => {
    const page = await lambda.send(new ListFunctionsCommand({ Marker }));
    return { items: page.Functions, next: page.NextMarker };
  });
  const functions = Object.keys(apiFunctions).map((name) => {
    const description = functionDescription(stage, name);
    const { FunctionName, FunctionArn } = exactlyOne(
      deployed.filter(({ Description }) => Description === description),
      `function "${description}"`,
    );
    if (!FunctionName || !FunctionArn) throw new Error(`AWS returned no name for ${description}.`);
    return { name, id: FunctionName, arn: FunctionArn };
  });

  const description = cleanupRuleDescription(stage);
  const rules = await allPages(async (NextToken) => {
    const page = await events.send(new ListRulesCommand({ NextToken }));
    return { items: page.Rules, next: page.NextToken };
  });
  const { Name: rule } = exactlyOne(
    rules.filter(({ Description }) => Description === description),
    `schedule "${description}"`,
  );
  if (!rule) throw new Error(`AWS returned no name for ${description}.`);
  const targets = await allPages(async (NextToken) => {
    const page = await events.send(new ListTargetsByRuleCommand({ Rule: rule, NextToken }));
    return { items: page.Targets, next: page.NextToken };
  });
  const target = exactlyOne(targets, `target of schedule ${rule}`);
  if (target.Arn !== functions.find(({ name }) => name === 'cleanup')?.arn) {
    throw new Error(`Schedule ${rule} does not start the cleanup function of ${stage}.`);
  }
  return { functions, rule };
}

/**
 * Stops or reopens the whole API and the cleanup schedule of one stage, or only reads their state.
 * Any failure ends it with an error that says whether something may have changed. Running it again
 * is safe. Returns whether the state is clear:
 * after `stop` and `reopen` always true, after `status` false if only some parts are stopped.
 */
export async function runMaintenance(
  clients: MaintenanceClients,
  stage: StageName,
  action: MaintenanceAction,
  print: (line: string) => void,
): Promise<boolean> {
  const { lambda, events } = clients;
  let mayHaveChanged = false;
  const consequence = () =>
    mayHaveChanged ? 'Some parts may have changed.' : 'Nothing was changed.';
  /** Names the step that failed, because AWS messages often do not. */
  const step = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      throw new Error(`Failed to ${what}. ${reason}\n${consequence()}`, { cause: error });
    }
  };

  const { functions, rule } = await step('find everything', () => findTargets(clients, stage));

  // Also after an error, because AWS may have made a change without being able to say so.
  mayHaveChanged = action !== 'status';
  // The schedule is off whenever the functions are being changed.
  if (action === 'stop') {
    await step('disable the cleanup schedule', () =>
      events.send(new DisableRuleCommand({ Name: rule })),
    );
    for (const { name, id } of functions) {
      await step(`stop ${name}`, () =>
        lambda.send(
          new PutFunctionConcurrencyCommand({ FunctionName: id, ReservedConcurrentExecutions: 0 }),
        ),
      );
    }
  }
  if (action === 'reopen') {
    for (const { name, id } of functions) {
      await step(`reopen ${name}`, () =>
        lambda.send(new DeleteFunctionConcurrencyCommand({ FunctionName: id })),
      );
    }
    await step('enable the cleanup schedule', () =>
      events.send(new EnableRuleCommand({ Name: rule })),
    );
  }

  const states: { part: string; state: string }[] = [];
  const { State } = await step('read the cleanup schedule', () =>
    events.send(new DescribeRuleCommand({ Name: rule })),
  );
  states.push({
    part: 'cleanup schedule',
    state: State === 'DISABLED' ? 'stopped' : State === 'ENABLED' ? 'open' : `unknown (${State})`,
  });
  for (const { name, id } of functions) {
    const { ReservedConcurrentExecutions: limit } = await step(`read ${name}`, () =>
      lambda.send(new GetFunctionConcurrencyCommand({ FunctionName: id })),
    );
    states.push({
      part: name,
      state: limit === 0 ? 'stopped' : limit === undefined ? 'open' : `limited to ${limit}`,
    });
  }
  for (const { part, state } of states) print(`${part}: ${state}`);

  const all = (wanted: string) => states.every(({ state }) => state === wanted);
  if (action === 'status') {
    if (all('stopped')) print(`${stage} is stopped.`);
    else if (all('open')) print(`${stage} is open.`);
    else print(`${stage} is only partly stopped. Run stop or reopen.`);
    return all('stopped') || all('open');
  }
  const wanted = action === 'stop' ? 'stopped' : 'open';
  if (!all(wanted)) {
    const wrong = states.filter(({ state }) => state !== wanted).map(({ part }) => part);
    throw new Error(
      `Not confirmed as ${wanted}: ${wrong.join(', ')}. Run ${action} again.\n${consequence()}`,
    );
  }
  print(
    action === 'stop'
      ? `Confirmed: ${stage} is stopped. Wait ${waitMinutes} minutes before changing data, because work that had already started can take that long.`
      : `Confirmed: ${stage} is open.`,
  );
  return true;
}
