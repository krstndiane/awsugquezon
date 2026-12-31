# Tests

Tests of the whole product, written from `docs/BUILD_BRIEF.md`, `docs/INTERFACES.md`, `packages/contract` and `content/`, not from the implementation.

| Path                              | Contents                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| `integration/rules.test.ts`       | "Rules that must hold". Each test name starts with its rule number                   |
| `integration/access.test.ts`      | Signed-out visitors, forged tokens, wrong roles and requests that bypass CloudFront  |
| `integration/join.test.ts`        | Form validation, privacy, emails and links                                           |
| `integration/answer-time.test.ts` | Sign-up answers take equally long, on a server of its own with the real minimum time |
| `integration/organizer.test.ts`   | Member list, seat list, CSV export, deletion and audit log                           |
| `e2e/member-journey.spec.ts`      | Join, confirm, seat, cancel and promotion in a browser                               |
| `e2e/join-form.spec.ts`           | Mistakes, server failures and double taps on the form                                |
| `e2e/organizer.spec.ts`           | The organizer page                                                                   |
| `e2e/accessibility.spec.ts`       | Automated WCAG 2.1 AA checks and keyboard use, for every page                        |
| `e2e/pages.spec.ts`               | Titles, widths, page weight, links and event states                                  |
| `support/`                        | Helpers                                                                              |
| `stub/`                           | A stand-in API and website, used only to check the tests                             |

## Run

```bash
pnpm --filter @cloud-quezon/tests exec playwright install chromium webkit   # once

pnpm --filter @cloud-quezon/tests run test       # API, with DynamoDB Local
pnpm --filter @cloud-quezon/tests run test:e2e   # browser: phone Chrome, phone Safari, desktop Chrome
```

Both start the servers they need, on API port 8789, DynamoDB port 8002 and website port 4402. The answer-time test adds 1000 to the first two for its own server. The other tests set `JOIN_MINIMUM_MS=0`, so that sign-ups do not wait 1.5 seconds each; to see the answer-time test fail, run it with that setting. Change these with `API_PORT`, `DYNAMODB_PORT` and `E2E_PORT`. Do not run both at the same time on the same ports: they share one database. Emails and the API log are saved in `.local/tests-<API port>/`.

To finish the browser tests sooner, run projects side by side, each with its own ports. Website builds take turns by themselves. On a Mac with 8 GB of memory, run at most two at once:

```bash
cd tests
API_PORT=8911 DYNAMODB_PORT=8912 E2E_PORT=8913 pnpm exec playwright test --project mobile-chrome --output test-results/a &
API_PORT=8921 DYNAMODB_PORT=8922 E2E_PORT=8923 pnpm exec playwright test --project mobile-safari --output test-results/b &
wait
```

If the Mac sleeps during a run, tests time out. Start long runs with `caffeinate -i`.

## Checking the tests themselves

```bash
pnpm --filter @cloud-quezon/tests run prove      # 5 to 12 minutes
```

This runs everything against the stub, where all tests must pass. Then it switches on the defects in `stub/defects.ts` one at a time and checks that the test written for each one fails. Jobs run side by side; `PROVE_JOBS` sets how many; use 2 on a Mac with 8 GB of memory. To run the suite once against the stub, set `TEST_TARGET=stub`.

A pass against the stub says nothing about the real product.

## Limits

- Tests set the API's clock to a few days before the kickoff once that has passed, so they also work after January 22, 2027. The browser keeps the real date; the site never reads it.
- "Phone Safari" is Playwright's WebKit on a Mac, not a real iPhone.
- Automated accessibility checks find only part of all problems. A person still has to try a screen reader.
- The tests cannot see whether a seat and its counter change in one DynamoDB transaction. They check the result under concurrent requests.
- Response times are compared on one computer. This finds an obvious difference, not a subtle one.
- Nothing here makes an email fail, so the retry of unsent ticket emails and the `EMAIL_SEND_FAILED` log line are not tested.
- Real email delivery, Cognito, CloudFront, the firewall and API Gateway are not tested here.
