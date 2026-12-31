# Status

Updated 2026-12-31 by the lead. Orca run: `run_04b751874d56`.

| Task | Agent | Model | Orca task | State |
| --- | --- | --- | --- | --- |
| T1 Workspace setup | Infrastructure | claude-opus-5-6 | `task_0feb5bdab874` | Merged; checks rerun by the lead from a clean clone |
| T2 API contract | Backend | claude-opus-5-6 | `task_509c22bc7acf` | Started |
| T3 Copy and privacy draft | Content | claude-sonnet-5-6 | `task_20b937b98f26` | Started |
| T4 API and data | Backend | claude-opus-5-6 | `task_156069443078` | Waiting for T2 |
| T5 Website | Frontend | gpt-6.3-astra | `task_dbebfe635049` | Waiting for T2, T3 and the Codex CLI |
| T6 AWS infrastructure and pipeline | Infrastructure | claude-opus-5-6 | `task_4e74554589b1` | Waiting for T2 |
| T7 Test suite | Testing | claude-opus-5-6 | `task_12b8abe70ed5` | Waiting for T2 |
| T8 Full verification | Testing | claude-opus-5-6 | `task_f0c07242a916` | Waiting for T4 to T7 |
| T9 Launch runbook | Lead | claude-opus-5-6 | none | Waiting for T8 |

Reviews: gpt-6.3-astra reviews T4 and T6; claude-opus-5-6 reviews T5.

## Blockers

- The Codex CLI is not installed on the Mac. It blocks T5 and the reviews of T4 and T6.
- The GitHub repository is public; the brief requires private. Nothing has been pushed.

## Decisions

- Where the architecture plan PDF and the brief differ, the brief wins.
- DynamoDB Local runs with Java because Docker is not installed.
- Workers must not use the AWS credentials folder on the Mac.
- Node.js 26, pnpm 10 and TypeScript 6.0. TypeScript 7 is not yet supported by the lint and Astro check tools.
- Workers may add dependencies to their own package.json, with the matching pnpm-lock.yaml change. The lead resolves lockfile conflicts by running `pnpm install`.
