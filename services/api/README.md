# API

Lambda functions for release 1. The rules come from `docs/BUILD_BRIEF.md`, the shared names from `docs/INTERFACES.md` and the requests and responses from `packages/contract`.

## Run it locally

```bash
pnpm --filter @cloud-quezon/api run dev
```

This needs Java 17 or newer and nothing from AWS. The first run downloads DynamoDB Local (43 MB) from its official address into `.local/` and checks it against the checksum AWS publishes. The API then answers on port 8787 with the kickoff event and 120 places. Data is kept in memory. Starting and `POST /__local/reset` both empty the table and delete the saved emails.

| Variable          | Default                           |
| ----------------- | --------------------------------- |
| `API_PORT`        | `8787`                            |
| `DYNAMODB_PORT`   | `8000`                            |
| `LOCAL_MAIL_DIR`  | `.local/mail`, from the root      |
| `SITE_ORIGIN`     | `http://127.0.0.1:4399`           |
| `TABLE_NAME`      | `cloud-quezon-local`              |
| `CONTACT_EMAIL`   | `TBA`                             |
| `JOIN_MINIMUM_MS` | `1500`, the same as in production |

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
| `join`         | `GetItem`, `PutItem`, `DeleteItem`                        | none      | `SendEmail` |
| `confirm`      | `GetItem`, `PutItem`, `UpdateItem`                        | none      | `SendEmail` |
| `events`       | none                                                      | `Query`   | none        |
| `seat`         | `GetItem`, `Query`, `PutItem`, `UpdateItem`               | none      | `SendEmail` |
| `admin-read`   | `GetItem`, `BatchGetItem`                                 | `Query`   | none        |
| `admin-export` | `PutItem`, only keys starting with `AUDIT#`               | `Query`   | none        |
| `admin-delete` | `GetItem`, `Query`, `PutItem`, `UpdateItem`, `DeleteItem` | none      | `SendEmail` |
| `cleanup`      | `GetItem`, `Query`, `PutItem`, `UpdateItem`, `DeleteItem` | `Query`   | `SendEmail` |

`SendEmail` needs the sender identity and the configuration set as resources.

| Setting                                                              | Functions                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------- |
| `TABLE_NAME`                                                         | all                                                  |
| `ORIGIN_VERIFY_SECRET`                                               | all except `cleanup`                                 |
| `SITE_ORIGIN`, `MAIL_FROM`, `CONTACT_EMAIL`, `SES_CONFIGURATION_SET` | `join`, `confirm`, `seat`, `admin-delete`, `cleanup` |

A function with a missing setting does not start. Lambda sets `AWS_REGION` itself.

No function needs `ConditionCheckItem` or `Scan`.

Timeouts: 29 seconds for the functions that send email, because a request may retry for 18 seconds and then check and send email, and 5 minutes for `cleanup`, which stops starting work after 4. A sign-up always takes at least 1.5 to 1.7 seconds, so allow about 2 concurrent `join` runs for each sign-up per second. When DynamoDB or SES is slow it can take up to 8 seconds, so allow more then.

Logs contain fixed codes only. Match them as plain words: in the text log format, Lambda puts other text before the JSON.

| Code                     | Meaning                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `EMAIL_SEND_FAILED`      | An email could not be sent. `AttemptsUsedUp` means a ticket email was given up after 4 tries             |
| `INTERNAL_ERROR`         | A request failed with 500                                                                                |
| `SERVICE_UNAVAILABLE`    | A request failed with 503: DynamoDB was busy, too many people competed, or a sign-up took over 8 seconds |
| `PROMOTION_INCOMPLETE`   | A free place was not given out yet. `cleanup` does it                                                    |
| `EMAIL_STILL_MARKED_DUE` | An email was sent, but this was not saved, so the person may get it twice                                |
| `CLEANUP_PART_FAILED`    | Part of a cleanup failed. The run ends as an error, and the next run tries again                         |

## Scripts for organizers

Each script needs `--table NAME` and either `--region ap-southeast-1` or `--endpoint http://127.0.0.1:8000`. `--region` uses the AWS sign-in of the person who runs it. `--endpoint` is for DynamoDB Local and uses made-up credentials. Without `--yes`, a script only shows what it would do.

Every script first prints the table and the region or endpoint it uses. Read these lines before you add `--yes`. An option that is given twice is refused, and so is an id, table name or region with the wrong form. The refusal never repeats what was typed. For any other failure a script prints only a code, such as `ResourceNotFoundException`, and exits with 1.

### Create the event: `seed:event`

Create it once per environment. An existing event is never changed. If the table has registrations for the id but no event record, the script refuses, because new counters would start at zero and give the same seats away again.

```bash
pnpm --filter @cloud-quezon/api run seed:event --table NAME --title "AWS User Group Quezon Kickoff" --date 2027-01-22 --limit 120 --region ap-southeast-1 --yes
```

Optional: `--start-time 13:00`, `--venue TEXT`, `--status CLOSED`. Keep the default id `kickoff-2027`, because the kickoff option on the form registers people for that id.

#### If the event record is lost

Never create it again with `seed:event`, and do not delete registrations to make that possible.

1. Stop the API and the cleanup schedule.
2. Restore a copy of the table from a time when the record still existed (point-in-time recovery makes a new table).
3. Copy only the item with `PK` `EVENT#<id>` and `SK` `META` from the copy to the live table, on the condition that it does not exist there. No script does this step yet.
4. Run `check:table --fix-counters`, read the corrected counters, and run it again with `--yes`. The counters in the copy are older than the registrations.
5. Run `check:table`. Compare the limit, date, time, venue and status with what they should be, because later changes are missing from the copy.
6. Start the API and the schedule again when no unexplained problem is left.

### Change the event: `update:event`

```bash
pnpm --filter @cloud-quezon/api run update:event --table NAME --start-time 13:00 --venue "Sample Hall" --region ap-southeast-1
```

It changes the start time, venue, status or limit, and shows the old and new values. `TBA` empties the start time or venue. It refuses a limit below the places already taken and never touches the counters. Before it lowers the limit, it compares both counters with the registrations, refuses if they differ, and saves only if they are still the same. In that case run `check:table --fix-counters` first. After a higher limit, `cleanup` gives the new places to people waiting within about 10 minutes.

### Check the data: `check:table`

```bash
pnpm --filter @cloud-quezon/api run check:table --table NAME --region ap-southeast-1
```

It only reads, and lists records that do not fit together: wrong counters, more seats than the limit, missing or orphaned email locks, registrations without a member or of a member who is not confirmed, and people waiting while places are free. It checks every token against its member, registration and profile, and every link in a profile against its token. Damaged records are reported as `malformed` without their contents. Expired tokens that DynamoDB already removed are normal, and so is the expired confirmation token of a deleted sign-up. It prints ids, never names or emails, and exits with 1 when it finds a problem. This script is the only code that uses `Scan`. The person running it needs that permission. Free places with people waiting are normal for up to 10 minutes after a failure or a higher limit.

With `--fix-counters` it also shows `placesTaken` and `waitingCount` as they are and as the registrations say, and corrects them with `--yes`. Stop the API first.

### Restore one member: `restore:member`

```bash
pnpm --filter @cloud-quezon/api run restore:member --from COPY_TABLE --table LIVE_TABLE --member ID --region ap-southeast-1
```

Stop the API and the cleanup schedule first. The script copies what is missing of the profile, the email lock and the kickoff registration, in one transaction with the counters, and records it in the audit log. It never overwrites a record, and running it again changes nothing.

- A former seat is reserved again if a place is free and nobody is waiting. Otherwise the person joins the waiting list with the original time, which usually makes them the first in line.
- The counters are set to match the registrations, so a lost registration that was still counted is not counted twice.
- Tokens are not restored. `cleanup` sends a ticket email with a new link once it runs again. An unconfirmed person can sign up again for a new link.
- It refuses if the email belongs to another member now, if the person did not confirm within 7 days, or if the audit log cannot be read completely or lacks entries that the copy has.
- It refuses a member whose deletion is in the audit log. Only if that deletion was a mistake, add `--deletion-was-a-mistake`. This is recorded too.

## Choices worth knowing

- `waitingCount` on the event changes in the same transactions as the waiting list. While it is above zero, new requests queue, so nobody can take a free place ahead of the people waiting.
- A cancellation or deletion first frees the place. A second transaction then gives every free place to the people who waited longest. One request at a time does this (`promotingUntil` on the event), so many cancellations together do not compete. `cleanup` finishes what a stopped function left.
- A registration keeps `emailDue` from the moment its ticket email is needed until it is sent. After 2 minutes `cleanup` sends it with a new token, because the first token is never stored. In rare cases a person gets a ticket email twice.
- Right before sending, each email is checked against the member and registration, and is skipped if it is no longer true, for example after a deletion or cancellation. An email that SES already accepted cannot be stopped.
- A sign-up answers after 1.5 seconds plus a random part of up to 0.2 seconds at the earliest, whether or not the email is known. New, unconfirmed and confirmed addresses all take the same number of reads and one transaction with the same number of changes and conditions. For a confirmed member that transaction writes back what was read, so nothing changes. The whole sign-up, with retries and the email, has 8 seconds, and then every address gets the same 503. What was saved by then stays, and the person can sign up again. If a sign-up only loses to another sign-up for the same email, it gives the normal answer, and the winner's email is the one that arrives.
- The index has one partition for all members and one for each event, both by time. A status is never part of a key, so nobody appears twice or disappears while a list is being read.
- The next person to promote is read from the table, not from `GSI1`, because an index can be a moment behind. The organizer's lists use `GSI1`.
- A name in an email greeting loses line breaks, `/`, `:` and `@`, and gets a space after each full stop. Otherwise anyone could send links to strangers through the sign-up form.
- Cleanup keeps the expired confirmation token, which holds no personal data, until DynamoDB removes it. The person then sees "expired" instead of "doesn't work".
- Cleanup deletions are in the audit log as `system:cleanup`.
- After the event day nobody gets a seat or is promoted.
