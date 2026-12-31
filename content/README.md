# Content

All words shown on the website and in emails. Edit the text here, not in the code.

## Files

| Path                 | Contents                                                             |
| -------------------- | -------------------------------------------------------------------- |
| `pages/*.json`       | One file per page. `event.json` is `/events/{slug}` for the kickoff. |
| `pages/privacy.md`   | The long privacy notice (draft for legal review)                     |
| `emails/*.json`      | `subject`, `text` (plain text) and `action` (`label`, `url`)         |
| `shared/labels.json` | Site name, navigation, footer, common buttons and event labels       |
| `shared/form.json`   | Form labels, help, options and field errors                          |
| `shared/errors.json` | Errors that apply to more than one page                              |

## Use

```ts
import { errors, fill, form, labels, privacyNoticeVersion } from '@cloud-quezon/content';
import { pages } from '@cloud-quezon/content/pages';
import { emails } from '@cloud-quezon/content/emails';
```

`fill(text, values)` replaces placeholders and throws if a value is missing.

The privacy notice is exported as `@cloud-quezon/content/privacy.md`. It contains placeholders, so replace them before showing it (in Astro, run `fill` on the result of `compiledContent()`). `privacy.json` holds its title, status and version. Change the version in both files whenever the notice changes.

## Keys

- Every page has `meta.title` and `meta.description`.
- State keys are named for the state: `loading`, `empty`, `error`, `expired`, `invalid`, `full`, `closed`, `waiting`, `success`.
- `confirm.json` and `seat.json` have one object per outcome, usually with `heading` and `text`.
- Keys under `form.fields` match the field names in the brief. Option keys match the stored values.
- Field error keys are `required`, `invalid`, `tooShort` and `tooLong`.
- `errors.json` keys are names chosen here, not API error codes. The website maps each contract code to one of them.

## Placeholders

Fill configuration values from settings. Use `TBA` when a value is not decided.

| Placeholder                                       | Value                          | Source                              |
| ------------------------------------------------- | ------------------------------ | ----------------------------------- |
| `{{contactEmail}}`                                | Group email                    | `CONTACT_EMAIL` setting             |
| `{{venue}}`                                       | Event venue                    | Kickoff venue setting or event data |
| `{{kickoffTime}}`                                 | Kickoff time on the event page | Kickoff time setting                |
| `{{dpoName}}`                                     | Data protection officer        | Setting                             |
| `{{placesLeft}}`                                  | Seats still open               | `GET /api/events`                   |
| `{{placesTaken}}`, `{{limit}}`                    | Seat count and limit           | Event data                          |
| `{{minutes}}`                                     | Minutes to fill in the form    | Measured; leave the line out if not |
| `{{step}}`, `{{total}}`                           | Join group number and count    | Website                             |
| `{{name}}`                                        | Sponsor's name                 | Website                             |
| `{{count}}`                                       | Answers that need attention    | Website, 2 or more                  |
| `{{fullName}}`                                    | Member's stored name           | Member record                       |
| `{{eventName}}`, `{{eventDate}}`, `{{eventTime}}` | Event details in emails        | Event data                          |
| `{{confirmUrl}}`                                  | `/confirm` link with its token | API                                 |
| `{{seatUrl}}`                                     | `/seat` link with its token    | API                                 |
| `{{eventsUrl}}`                                   | `/events` page                 | Site address                        |
| `{{privacyUrl}}`                                  | `/privacy` page                | Site address                        |

In `already-registered`, use the name already stored, never the name just typed into the form.
