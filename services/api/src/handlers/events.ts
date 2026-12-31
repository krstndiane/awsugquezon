import { eventsFunction } from '../functions/events.ts';
import { lambdaTable, originSecret } from '../lambda.ts';

export const handler = eventsFunction(originSecret(), lambdaTable());
