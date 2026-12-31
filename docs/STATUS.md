# Status

Updated 2026-12-31 by the lead. Orca run: `run_04b751874d56`.

| Task | Agent | Model | Orca task | State |
| --- | --- | --- | --- | --- |
| T1 Workspace setup | Infrastructure | claude-opus-5-6 | `task_0feb5bdab874` | Merged; checks rerun by the lead from a clean clone |
| T2 API contract | Backend | claude-opus-5-6 | `task_509c22bc7acf` | Merged and frozen; checks rerun by the lead on the merged code |
| T3 Copy and privacy draft | Content | claude-sonnet-5-6 | `task_20b937b98f26` | Merged; checks rerun by the lead from a clean clone |
| T4 API and data | Backend | claude-opus-5-6 | `task_156069443078` | Second fix round done (7119f2c); third review stopped, because the reviewer has no credits |
| T5 Website | Frontend | gpt-6.3-astra | `task_dbebfe635049` | Merged; all review findings closed |
| T6 AWS infrastructure and pipeline | Infrastructure | claude-opus-5-6 | `task_4e74554589b1` | Paused: restore guide failed its third review; waiting for Dia. All other findings closed |
| T7 Test suite | Testing | claude-opus-5-6 | `task_12b8abe70ed5` | Accepted (fef746c): API 124 of 124 and 141 of 141 on each of three browsers against the real product, run by T7; merges after T4, then the lead reruns it |
| T8 Full verification | Testing | claude-opus-5-6 | `task_f0c07242a916` | Waiting for T4 to T7 |
| T9 Launch runbook | Lead | claude-opus-5-6 | none | Waiting for T8 |

Reviews: gpt-6.3-astra reviews T4 and T6; claude-opus-5-6 reviews T5.

## Blockers

- gpt-6.3-astra is unavailable since 2026-12-31 13:01: the ChatGPT workspace is out of credits and gives no reset time. It reviews T4 and T6 and wrote T5. Reported to Dia, not replaced. Dia decides between a refill, another account and claude-sonnet-5-6 as the reviewer. T4 is not merged until a different model than its author approves it.
- T6, restore guide (`infra/README.md` on `aws-infra` a41135e): changes needed after three reviews, so work on it stopped as the brief requires. Dia decides whether to allow a fourth attempt. T6 is not merged. T4 and T7 continue. T4's `restore:member` waits for the same decision: its review found that restoring from an older copy can leave a member unconfirmed but holding a seat, or leave a seat link behind after a deletion. Two problems are open:
  - Blocking: during a practice run in preview, following the guide with `PRODUCTION_TABLE_NAME` set would stop preview but repair the live production table. Proposed fix: preview always uses its own table, and the maintenance script refuses a table that the stopped functions do not use.
  - Major: a second restore on the same day reuses the copy's name, so a failed restore can go unnoticed and the older copy be used. Proposed fix: a unique name for each attempt, and a check of the copy's source and restore time before it is used or deleted.

## Decisions

- Restore: no hand-typed repair commands. T6 provides a tested script that stops and reopens the API, and T4 provides tested scripts that restore one member from a copy and correct the seat counters. Replacing the whole table is not a self-service procedure in release 1.
- T4 review: sign-up answers after a fixed minimum time instead of through a queue, and the scheduled `cleanup` function finishes interrupted promotions and unsent ticket emails. Both keep the architecture as it is.
- T6 review, preview and production: they stay in one AWS account for release 1. A deployment to preview therefore has the same power as one to production, so both need approval from the same people. A separate preview account is the stronger option; Dia has been asked.
- T6 review, restore: the live table stays in use and only damaged records are copied back. Replacing the whole table is the last resort, with every function stopped until the data is checked.
- T6 review, 404: CloudFront may replace the body of an API 404, because the site relies on the status.
- Firewall limit: 1,000 API requests per IP address in 5 minutes. Logs are kept 30 days until Dia decides.
- The firewall answers 403, not 429, because the CloudFront Free plan has no custom WAF responses (reported by T6 from AWS documentation, 2026-12-31).
- packages/contract is frozen at 759948d. Its 25 interpretations are accepted.
- docs/INTERFACES.md settles what T4 to T7 share, including seat link expiry (end of the event day) and repeated sign-ups.
- Dia approved running the Codex workers under the current ChatGPT workspace (2026-12-31).
- Dia said the GitHub repository is fine as it is, so it stays public for now (2026-12-31). Nothing has been pushed; pushing still needs Dia's approval.
- Codex workers run on the Codex 0.180.0 bundled with Orca. gpt-6.3-astra answered a test prompt on 2026-12-31.
- Where the architecture plan PDF and the brief differ, the brief wins.
- DynamoDB Local runs with Java because Docker is not installed.
- Workers must not use the AWS credentials folder on the Mac.
- Node.js 26, pnpm 10 and TypeScript 6.0. TypeScript 7 is not yet supported by the lint and Astro check tools.
- Workers may add dependencies to their own package.json, with the matching pnpm-lock.yaml change. The lead resolves lockfile conflicts by running `pnpm install`.
- Municipality values are the snake_case keys in content/shared/form.json: 41 places plus `outside_quezon`.
- Release 1 has no way for an existing member to request a kickoff seat, or a new one after cancelling. The copy tells them to email the group. Adding this would change the scope, so it is Dia's decision.

## For the runbook (T9)

- Check the Lambda concurrency limit of the new account and request an increase if needed. Each sign-up keeps a function busy for up to 1.7 seconds, so 20 sign-ups per second need about 40 at once.
- `seed:event` needs `--yes`.
- `join` can run for about 8 seconds when DynamoDB or SES is slow; allow for it in the concurrency limit.
- Copying a lost event record back from a restored table is a manual step that has not been rehearsed. Run `check:table` after any restore, and `check:table --fix-counters` if `update:event` refuses a lower limit.
- The person running `check:table` needs `Scan`. For `restore:member` they need read access to the copy, and read and write access to the live table, including `ConditionCheckItem`.
- `check:table` may report free places with people waiting for up to 10 minutes after a failure or a higher limit. That is normal.

## Facts and approvals still needed from Dia

- The AWS account must be on the paid account plan; free-plan accounts cannot join the CloudFront Free plan
- An alert email address for alarms and the budget
- Test addresses the preview site may email (GitHub secret PREVIEW_RECIPIENTS)
- The deployment approval step in GitHub works on a public repository, or on a private one only with GitHub Enterprise. Tell the lead before making the repository private.
- Contact email, social links, site domain, data protection officer name
- Kickoff venue, time, schedule, speakers and whether there is an entrance fee
- How long download and deletion records and technical logs are kept
- What counts as "activity" for the 2-year retention rule (no automated deletion job is in the brief)
- Legal review of the privacy notice, including guardian consent for under-18s, which the form does not record
- Whether the notice may say that no personal information goes to partners or sponsors; the architecture plan mentions partner reporting
- The mission sentence and the spelling of team names
