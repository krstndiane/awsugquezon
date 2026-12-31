# API

Lambda functions for release 1. The rules come from `docs/BUILD_BRIEF.md`, the shared names from `docs/INTERFACES.md` and the requests and responses from `packages/contract`.

## Run it locally

```bash
pnpm --filter @cloud-quezon/api run dev
```

This needs Java 17 or newer and nothing from AWS. The first run downloads DynamoDB Local (43 MB) from its official address into `.local/` and checks it against the checksum AWS publishes. The API then answers on port 8787 with the kickoff event and 120 places. Data is kept in memory. Starting and `POST /__local/reset` both empty the table and delete the saved emails.

| Variable         | Default                      |
| ---------------- | ---------------------------- |
| `API_PORT`       | `8787`                       |
| `DYNAMODB_PORT`  | `8000`                       |
| `LOCAL_MAIL_DIR` | `.local/mail`, from the root |
| `SITE_ORIGIN`    | `http://127.0.0.1:4399`      |
| `TABLE_NAME`     | `cloud-quezon-local`         |
| `CONTACT_EMAIL`  | `TBA`                        |

The server ignores the AWS settings and credentials on your computer. Setting the clock moves the time and lets it run on from there. If a port is busy, the command stops with a message instead of using somebody else's table.

`pnpm --filter @cloud-quezon/api test` starts its own DynamoDB Local on a free port, so it can run next to the dev server.

## Folders

| Path             | Contents                                                                  |
| ---------------- | ------------------------------------------------------------------------- |
| `src/handlers/`  | Lambda entry points: they read the settings and connect the real services |
| `src/functions/` | Routes of each function, without AWS settings, so they also run locally   |
| `src/domain/`    | The rules: membership, seats, tokens, member list, CSV, audit             |
| `src/data/`      | Keys, queries and retries                                                 |
| `src/email/`     | Text from `content/`, and sending through SES                             |
| `src/http/`      | Origin header, roles, validation and errors                               |
| `local/`         | Local server. Never part of a Lambda bundle                               |

## Settings and permissions of each function

`test/permissions.test.ts` and `src/handlers/handlers.test.ts` check these tables. Transactions need the permission of each action inside them, not one of their own.

| Function       | DynamoDB actions on the table                             | On `GSI1` | SES         |
| -------------- | --------------------------------------------------------- | --------- | ----------- |
| `join`         | `GetItem`, `PutItem`, `DeleteItem`, `ConditionCheckItem`  | none      | `SendEmail` |
| `confirm`      | `GetItem`, `PutItem`, `UpdateItem`                        | none      | `SendEmail` |
| `events`       | none                                                      | `Query`   | none        |
| `seat`         | `GetItem`, `Query`, `PutItem`, `UpdateItem`               | none      | `SendEmail` |
| `admin-read`   | `GetItem`, `BatchGetItem`                                 | `Query`   | none        |
| `admin-export` | `PutItem`, only keys starting with `AUDIT#`               | `Query`   | none        |
| `admin-delete` | `GetItem`, `Query`, `PutItem`, `UpdateItem`, `DeleteItem` | none      | `SendEmail` |
| `cleanup`      | `GetItem`, `PutItem`, `DeleteItem`                        | `Query`   | none        |

`SendEmail` needs the sender identity and the configuration set as resources.

| Setting                                                              | Functions                                 |
| -------------------------------------------------------------------- | ----------------------------------------- |
| `TABLE_NAME`                                                         | all                                       |
| `ORIGIN_VERIFY_SECRET`                                               | all except `cleanup`                      |
| `SITE_ORIGIN`, `MAIL_FROM`, `CONTACT_EMAIL`, `SES_CONFIGURATION_SET` | `join`, `confirm`, `seat`, `admin-delete` |

A function with a missing setting does not start. Lambda sets `AWS_REGION` itself.

Give `join`, `confirm`, `seat` and `admin-delete` a 29-second timeout, because they retry for up to 20 seconds when many people compete for the same seats. A timeout for `cleanup` of a few minutes is plenty.

Logs contain codes only. Alarm on the words `EMAIL_SEND_FAILED`, `INTERNAL_ERROR` and `SERVICE_UNAVAILABLE`. Match them as plain words: in the text log format, Lambda puts other text before the JSON.

## Event record

Create it once per environment. An existing event is never changed.

```bash
pnpm --filter @cloud-quezon/api run seed:event --table NAME --title "AWS User Group Quezon Kickoff" --date 2027-01-22 --limit 120 --region ap-southeast-1
```

`--region` uses the AWS sign-in of the person who runs it. For DynamoDB Local, use `--endpoint http://127.0.0.1:8000` instead. Optional: `--start-time 13:00`, `--venue TEXT`, `--status CLOSED`. Keep the default id `kickoff-2027`, because the kickoff option on the form registers people for that id.

The limit, status, start time and venue can be edited on the record later. Raising the limit does not move people off the waiting list at once: new requests keep joining the end of the list, and the next cancellation or deletion fills every free place.

## Choices worth knowing

- `waitingCount` on the event changes in the same transactions as the waiting list. While it is above zero, new requests queue, so nobody can take a free place ahead of the people waiting.
- A cancellation or deletion first frees the place, then a second transaction gives every free place to the people who waited longest. When many people cancel together, one request promotes them all. If a function stops between the two steps, repeating the request, or the next cancellation or deletion, finishes the job.
- The next person to promote is read from the table, not from `GSI1`, because an index can be a moment behind. The organizer's lists use `GSI1`.
- A name in an email greeting loses line breaks, `/`, `:` and `@`, and gets a space after each full stop. Otherwise anyone could send links to strangers through the sign-up form.
- Cleanup keeps the expired confirmation token, which holds no personal data, until DynamoDB removes it. The person then sees "expired" instead of "doesn't work".
- Cleanup deletions are in the audit log as `system:cleanup`.
- After the event day nobody gets a seat or is promoted.
