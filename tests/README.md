# Tests

Tests of the whole product, written from `docs/BUILD_BRIEF.md`, `docs/INTERFACES.md`, `packages/contract` and `content/`, not from the implementation.

| Path                            | Contents                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `integration/rules.test.ts`     | "Rules that must hold". Each test name starts with its rule number                  |
| `integration/access.test.ts`    | Signed-out visitors, forged tokens, wrong roles and requests that bypass CloudFront |
| `integration/join.test.ts`      | Form validation, privacy, emails and links                                          |
| `integration/organizer.test.ts` | Member list, seat list, CSV export, deletion and audit log                          |
| `e2e/member-journey.spec.ts`    | Join, confirm, seat, cancel and promotion in a browser                              |
| `e2e/join-form.spec.ts`         | Mistakes, server failures and double taps on the form                               |
| `e2e/organizer.spec.ts`         | The organizer page                                                                  |
| `e2e/accessibility.spec.ts`     | Automated WCAG 2.1 AA checks and keyboard use, for every page                       |
| `e2e/pages.spec.ts`             | Titles, widths, page weight, links and event states                                 |
| `support/`                      | Helpers                                                                             |
| `stub/`                         | A stand-in API and website, used only to check the tests                            |

## Run

```bash
pnpm --filter @cloud-quezon/tests exec playwright install chromium webkit   # once

pnpm --filter @cloud-quezon/tests run test       # API, with DynamoDB Local
pnpm --filter @cloud-quezon/tests run test:e2e   # browser: phone Chrome, phone Safari, desktop Chrome
```

Both start the servers they need, on API port 8789, DynamoDB port 8002 and website port 4402. Change these with `API_PORT`, `DYNAMODB_PORT` and `E2E_PORT`. Do not run both at the same time on the same ports: they share one database. Emails and the API log are saved in `.local/tests-<API port>/`.

## Checking the tests themselves

```bash
pnpm --filter @cloud-quezon/tests run prove      # about 12 minutes
```

This runs everything against the stub, where all tests must pass. Then it switches on the defects in `stub/defects.ts` one at a time and checks that the test written for each one fails. To run the suite once against the stub, set `TEST_TARGET=stub`.

A pass against the stub says nothing about the real product.

## Limits

- Tests set the API's clock. DynamoDB Local deletes expired items by real time, so after about January 20, 2027 the tests that use kickoff seat links need a later event date.
- "Phone Safari" is Playwright's WebKit on a Mac, not a real iPhone.
- Automated accessibility checks find only part of all problems. A person still has to try a screen reader.
- The tests cannot see whether a seat and its counter change in one DynamoDB transaction. They check the result under concurrent requests.
- Response times are compared on one computer. This finds an obvious difference, not a subtle one.
- Nothing here makes an email fail, so the retry of unsent ticket emails and the `EMAIL_SEND_FAILED` log line are not tested.
- Real email delivery, Cognito, CloudFront, the firewall and API Gateway are not tested here.
