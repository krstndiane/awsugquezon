# Interfaces between agents

Written by the lead on 2026-12-31 so T4, T5, T6 and T7 can run in parallel. `docs/BUILD_BRIEF.md` wins if they differ. Ask the lead before departing from anything here.

`packages/contract` is frozen at commit 759948d. The 25 interpretations in its README are accepted.

## Behavior the brief leaves open

- **Seat links** expire at the end of the event day, Philippine time. Every ticket email carries a new token; earlier seat tokens keep working until they expire.
- **Signing up again while `PENDING`:** the newest details replace the old ones, a new confirmation email is sent, the 7 days restart, and only the newest confirmation link works.
- **Signing up again while `CONFIRMED`:** nothing changes. Only the `alreadyRegistered` email is sent, using the stored name.
- **Waiting order** is the order of confirmation.
- **Failed email:** a change that is already saved is not undone. A ticket email that was not sent is remembered with the registration and tried again by `cleanup`, so a person may in rare cases get it twice. Log a failure code without personal data, so an alarm can count it.
- `POST /api/members` must not reveal through its status, body or obvious timing whether an email is known.

## Lambda functions (T4 writes, T6 deploys)

Each file is `services/api/src/handlers/<name>.ts` and exports `handler`. T6 bundles them with esbuild for `nodejs26.x`, arm64. HTTP functions take the API Gateway HTTP API payload, version 2.0.

| File | Contract routes or trigger | Sends email |
| --- | --- | --- |
| `join` | `joinMember` | Yes |
| `confirm` | `confirmMember` | Yes |
| `events` | `listEvents` | No |
| `seat` | `viewSeat`, `cancelSeat` | Yes |
| `admin-read` | `listMembers`, `listEventRegistrations` | No |
| `admin-export` | `exportMembers` | No |
| `admin-delete` | `deleteMember` | Yes, when someone is promoted |
| `cleanup` | EventBridge schedule, every 10 minutes: deletes unconfirmed members and email locks older than 7 days, gives free places to people waiting if an earlier request stopped halfway, and sends ticket emails that were saved but not sent | Yes |

Until T4 is merged, T6 tests use stub handlers inside `infra/`. After the merge, synth must use the real files.

| Setting | Meaning |
| --- | --- |
| `TABLE_NAME` | DynamoDB table |
| `SITE_ORIGIN` | For example `https://example.org`; used in email links |
| `MAIL_FROM`, `CONTACT_EMAIL` | Email sender and contact address |
| `SES_CONFIGURATION_SET` | SES configuration set |
| `ORIGIN_VERIFY_SECRET` | Expected value of the `x-origin-verify` header. Every HTTP function answers 403 `FORBIDDEN` if it is absent or wrong, and refuses to run if the setting is missing. T6 generates it in Secrets Manager and passes it by dynamic reference, never as text in the repository. |

Table: string keys `PK` and `SK`; index `GSI1` with string keys `GSI1PK` and `GSI1SK`, all attributes projected; TTL attribute `expiresAt` in epoch seconds.

Rules that match the deployed permissions:

- No function uses the DynamoDB `Scan` action.
- `events` and `admin-read` only read: `GetItem`, `BatchGetItem` and `Query`, including `GSI1`.
- `admin-export` reads the same way and can also use `PutItem`, only for keys starting with `AUDIT#`.
- `join`, `confirm`, `seat`, `admin-delete` and `cleanup` read and write items, including in transactions.
- Email goes out through the SES v2 `SendEmail` call, from `MAIL_FROM`, with `SES_CONFIGURATION_SET`.
- `cleanup` also uses `SITE_ORIGIN`, `MAIL_FROM`, `CONTACT_EMAIL` and `SES_CONFIGURATION_SET`.
- `join`, `confirm`, `seat` and `admin-delete` have a 29-second timeout, because they retry for up to 20 seconds when many people compete for seats.
- When an email cannot be sent, the log line contains the exact word `EMAIL_SEND_FAILED` and no personal data. An alarm counts it.

The event record is created once per environment by a T4 script, `pnpm --filter @cloud-quezon/api run seed:event`, that reads its values from arguments. The runbook will explain it. Agents run it only against DynamoDB Local.

Operator scripts, run by a person with their own AWS sign-in and never by a Lambda function. Those from T4 need `--region` or `--endpoint`, and write only with `--yes`:

| Command | Owner | Purpose |
| --- | --- | --- |
| `pnpm --filter @cloud-quezon/api run seed:event`, `update:event` | T4 | Create or change the event |
| `pnpm --filter @cloud-quezon/api run check:table` | T4 | Read-only check; `--fix-counters` corrects `placesTaken` and `waitingCount` from the registrations |
| `pnpm --filter @cloud-quezon/api run restore:member` | T4 | Copy one member from a restored table, with the email lock and event registration |
| `pnpm --filter @cloud-quezon/infra run maintenance <stage> <stop, status or reopen>` | T6 | Stop or reopen the API and the cleanup schedule |

Bounces and complaints: use the SES account suppression list, SES event metrics and alarms. No extra function.

## Website and CloudFront (T5 and T6)

- The site calls `/api/...` on its own origin.
- Astro builds directory pages (`/about/index.html`) and a `404.html`. A CloudFront Function rewrites `/about` and `/about/` to the file and adds the security headers.
- The content security policy allows only `'self'` for scripts, styles, fonts and images, plus the Cognito sign-in domain in `connect-src`. T5 must not produce inline scripts or styles, including those Astro inlines by default.
- CloudFront error pages apply to the whole distribution, including the API. Only 404 may have one, and it must keep status 404. Never replace 403. The API's JSON body for a 404 is therefore lost in production. This is accepted: `toApiError` turns status 404 into `NOT_FOUND` whatever the body, so the site must rely on it and never read a 404 body itself.
- The firewall blocks with its standard 403 and an HTML body, because custom WAF responses need the Pro plan. API Gateway throttling still answers 429 with JSON. The site treats a 403 whose body is not the contract error shape as a firewall block and shows the `rateLimited` text. It checks this before calling `toApiError`, which stays unchanged.
- Build settings for the site: `PUBLIC_SITE_ORIGIN`, `PUBLIC_CONTACT_EMAIL`, `PUBLIC_SOCIAL_LINKS`, `PUBLIC_DPO_NAME`, `PUBLIC_COGNITO_DOMAIN`, `PUBLIC_COGNITO_CLIENT_ID`. A missing value shows `TBA`.
- `PUBLIC_COGNITO_DOMAIN` is a full origin, starting with `https://`. Sign-in uses the authorization code flow with PKCE and a scope that includes `openid`. The page sends the access token to the API.
- Cognito redirects to `/admin` after both sign-in and sign-out.

## Running locally (T4 and T5 provide, T7 uses)

| Command | Result |
| --- | --- |
| `pnpm --filter @cloud-quezon/api run dev` | API on `API_PORT` (8787), with its own in-memory DynamoDB Local on `DYNAMODB_PORT` (8000), started with Java and seeded with the kickoff event, limit 120 |
| `pnpm --filter @cloud-quezon/web run dev` | Development site that passes `/api` and `/__local` to `API_PORT` |
| `pnpm --filter @cloud-quezon/web run dev:mock` | Development site with contract mocks and no API |
| `pnpm --filter @cloud-quezon/web run serve:local` | Production-like build with local sign-in on `WEB_PORT` (4399), passing `/api` and `/__local` to `API_PORT` |

The API's `dev` command reads `API_PORT`, `DYNAMODB_PORT`, `LOCAL_MAIL_DIR`, `SITE_ORIGIN` (default `http://127.0.0.1:4399`) and `TABLE_NAME` (default `cloud-quezon-local`) from the environment. It starts DynamoDB Local with `-sharedDb`, so any made-up credentials and region see the same table. Tests may read that table directly, but may rely only on the key patterns in section 5 of the brief, the settings above and the member and event fields the brief names. Other attribute names are T4's choice.

Each email is saved as one JSON file, `{ "to", "subject", "text", "template", "sentAt" }`, in `LOCAL_MAIL_DIR` (default `.local/mail` at the repository root). File names sort in sending order. `template` is the key in `@cloud-quezon/content/emails`.

The local API server also answers these. They live outside `src/handlers/` and must never be part of a Lambda bundle or a production site build.

| Request | Body | Result |
| --- | --- | --- |
| `POST /__local/reset` | `{ "limit"?: number, "status"?: "OPEN" or "CLOSED" }` | 204. Empties the table and saved emails, resets the clock and creates the event `kickoff-2027` again |
| `POST /__local/token` | `{ "groups": string[] }` | 200 `{ "accessToken" }` for a made-up organizer; empty groups means signed in without a role |
| `POST /__local/clock` | `{ "now": string or null }` | 204. Sets the API's current time; null returns to real time |
| `POST /__local/cleanup` | none | 204. Runs the `cleanup` function once |

The local server adds the correct `x-origin-verify` header itself, except when a request carries `x-local-direct: 1`, which imitates a caller who bypassed CloudFront. It answers 401 for a missing or invalid access token on admin routes, as API Gateway would.

In a `serve:local` or `dev` build, the organizer page's Sign in button gets its token from `/__local/token`, with groups from the address `/admin?as=lead` (default `organizer`).

## Ports while agents work at the same time

| Task | `API_PORT` | `DYNAMODB_PORT` | `WEB_PORT` and `E2E_PORT` |
| --- | --- | --- | --- |
| T4 | 8787 | 8000 | none |
| T5 | 8788 | 8001 | 4401 |
| T7 | 8789 | 8002 | 4402 |
