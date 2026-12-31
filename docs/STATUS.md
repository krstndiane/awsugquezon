# Status

Updated 2027-01-01 by the lead. Orca run: `run_04b751874d56`.

| Task | Agent | Model | Orca task | State |
| --- | --- | --- | --- | --- |
| T1 Workspace setup | Infrastructure | claude-opus-5-6 | `task_0feb5bdab874` | Merged; checks rerun by the lead from a clean clone |
| T2 API contract | Backend | claude-opus-5-6 | `task_509c22bc7acf` | Merged and frozen; checks rerun by the lead on the merged code |
| T3 Copy and privacy draft | Content | claude-sonnet-5-6 | `task_20b937b98f26` | Merged; checks rerun by the lead from a clean clone |
| T4 API and data | Backend | claude-opus-5-6 | `task_156069443078` | Second fix round done (363c77a); removing `restore:member`, then review by claude-sonnet-5-6 |
| T5 Website | Frontend | gpt-6.3-astra | `task_dbebfe635049` | Merged; all review findings closed |
| T6 AWS infrastructure and pipeline | Infrastructure | claude-opus-5-6 | `task_4e74554589b1` | Merged (de43b5a) |
| T7 Test suite | Testing | claude-opus-5-6 | `task_12b8abe70ed5` | Accepted (19fd5d6): API 124 of 124 and 141 of 141 on each of three browsers against the real product, run by T7; merges after T4, then the lead reruns it |
| T8 Full verification | Testing | claude-opus-5-6 | `task_f0c07242a916` | Waiting for T4 to T7 |
| T9 Launch runbook | Lead | claude-opus-5-6 | none | Waiting for T8 |

Reviews: gpt-6.3-astra reviewed T4 and T6 until its credits ran out; claude-sonnet-5-6 finishes them. claude-opus-5-6 reviewed T5.

## Blockers

None. gpt-6.3-astra has been unavailable since 2026-12-31, because the ChatGPT workspace is out of credits. See the reviewer decision below.

## Branches

`integration` holds accepted work. `api-data` (T4) and `test-suite` (T7) are unfinished: they are not approved or not merged yet, so do not deploy them. `main` is not pushed until release 1 is approved.

## Website update 01

Instructions: `docs/UPDATE_01.md` (from Dia, 2027-01-01). Order: finish and merge T4, T6 and T7, then U2 and U3, review U4, then T8.

| Task | Model | Orca task | State |
| --- | --- | --- | --- |
| U1 Copy | claude-sonnet-5-6 | `task_f55ed436755a` | Merged (1b857fb) |
| U2 Logo, page removal, Join, sound | claude-opus-5-6 | not created | Waits for T7 |
| U3 Tests | claude-opus-5-6 | not created | Waits for T7 |
| U4 Review | claude-sonnet-5-6 | not created | Waits for U2 and U3 |
| Final review of T6 | claude-sonnet-5-6 | `task_1c0e28282799` | Approved at 9fe7dc8; follow-ups closed in de43b5a; merged |
| Final review of T4 | claude-sonnet-5-6 | see Orca | Running on 33857c2, which passed two full test runs (269 of 269) |

- Dia chose claude-opus-5-6 to build U2, because gpt-6.3-astra still has no credits (2027-01-01). Sonnet therefore does U4.
- The update stays in the existing Orca run, so mail about T4 and T6 keeps reaching the lead.
- Dia chose the 3D design on `grove-home` as the website (2027-01-01), with the logo, without the core team, and with a better Join page. The lead built it there, so it replaces U2, including the sounds. Dia also asked for the footer columns and a sponsors section with Tutorials Dojo and PDYN Technologies. The home page is about 275 KB, over the 200 KB target; Dia had been told about 250 KB. Its check allows 280 KB for that page only. The T7 browser tests still need updating for it.
- Dia changed a form field (2027-01-01): the Join form asks for the age in years (`age`, a whole number from 1 to 120) instead of `isUnder18`. The contract, the form, the organizer list and the privacy draft on `grove-home` have it. **Still to do when merging:** `services/api/src/domain/membership.ts` on `api-data` and the people, stubs and Join tests on `test-suite` still use `isUnder18`. Until then sign-up does not work against the real API. No lowest age to join has been set.
- Dia replaced the "1 to 2 events a month" and "local chapter" lines on Home with "From coconut roots to cloud heights" and "Bridging opportunities to Quezon talents" (2027-01-01), and asked for event cards on the Events page.
- Joining is free. Whether the kickoff has an entrance fee is not decided, so no page may say it is free.
- Join success step 2 is "Follow the steps in the email.", because an already registered address has nothing to confirm. `timeNote` stays hidden until someone measures the time.
- For the runbook: link preview tags need the absolute site address once Dia chooses the domain.

## Decisions

- Dia left self-service data recovery out of release 1 (2027-01-01). `restore:member` and the restore guide are removed. Point-in-time backups, the script that stops and reopens the API, `check:table` and `--fix-counters` stay. If data is lost: stop the stage, leave it stopped, do not delete or deploy anything, and get technical help.
- Dia approved claude-sonnet-5-6 as the reviewer for T4 and T6 while gpt-6.3-astra has no credits (2027-01-01).
- Dia approved pushing the code with a private GitHub address instead of a personal email (2027-01-01). The history was rewritten for this before the first push; the code did not change. Pushing to `main` still needs approval.
- T4 review: sign-up answers after a fixed minimum time instead of through a queue, and the scheduled `cleanup` function finishes interrupted promotions and unsent ticket emails. Both keep the architecture as it is.
- T6 review, preview and production: they stay in one AWS account for release 1. A deployment to preview therefore has the same power as one to production, so both need approval from the same people. A separate preview account is the stronger option; Dia was told and has not asked for it.
- T6 review, 404: CloudFront may replace the body of an API 404, because the site relies on the status.
- Firewall limit: 1,000 API requests per IP address in 5 minutes. Logs are kept 30 days until Dia decides.
- The firewall answers 403, not 429, because the CloudFront Free plan has no custom WAF responses (reported by T6 from AWS documentation, 2026-12-31).
- packages/contract is frozen at 0cc6bd0. Its 25 interpretations are accepted.
- docs/INTERFACES.md settles what T4 to T7 share, including seat link expiry (end of the event day) and repeated sign-ups.
- Dia approved running the Codex workers under the current ChatGPT workspace (2026-12-31).
- Dia said the GitHub repository is fine as it is, so it stays public for now (2026-12-31).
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
- Data recovery is not self-service. Say what to stop, what not to touch and whom to ask. Run `check:table --fix-counters` if `update:event` refuses a lower limit.
- The person running `check:table` needs `Scan`.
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
