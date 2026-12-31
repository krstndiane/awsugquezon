# API contract

Zod schemas, types, routes, `openapi.yaml` and mock responses for release 1. Frozen after task T2: changes need the lead's approval.

```ts
import { joinRequestSchema, routes, toApiError, type Member } from '@cloud-quezon/contract';
import { mockResponses } from '@cloud-quezon/contract/mocks'; // development and tests only
```

The Zod schemas are the source. After an approved change, run `pnpm --filter @cloud-quezon/contract generate` to rebuild `openapi.yaml`, then `pnpm test`.

## Interpretations of the brief

Where section 5 leaves a choice open, the contract decides as follows.

### Membership form

1. The spam-trap field is `website`. If it has text, the API answers the normal 202 and saves nothing.
2. Names, organization and topic get composed letters (ñ is one character) and single spaces, and are trimmed before their length is checked. The email is trimmed and keeps its capitals; use `normalizeEmail` for comparison and the email lock.
3. `organization` needs at least 1 character. An empty `topicInterest` means no answer.
4. The browser does not send the privacy notice version. The API saves `privacyNoticeVersion` from `@cloud-quezon/content` and the time.
5. `POST /api/members` answers 400 for invalid input. "Always 202" applies to every valid request.

### Errors

6. `fields` maps a field name to `required`, `invalid`, `tooShort` or `tooLong`, the same keys as `content/shared/form.json`. `message` is general text. `toFieldErrors` gives the same codes in the browser and the API.
7. Codes are `VALIDATION_FAILED` 400, `TOKEN_INVALID` 400, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `TOKEN_EXPIRED` 410, `RATE_LIMITED` 429, `INTERNAL_ERROR` 500 and `SERVICE_UNAVAILABLE` 503.
8. API Gateway answers some requests itself (401, 429, 500, 503) with `{ "message": "..." }`, and the firewall may answer with HTML. Our error shape cannot cover those, so the website reads every failure through `toApiError(status, body)`.

### Emailed links

9. Links are `/confirm#token=...` and `/seat#token=...`. The part after `#` never reaches a server log. Use `buildTokenLink` and `readTokenFromHash`.
10. Tokens are lower-case hex, 32 to 128 characters (128 to 512 bits).
11. A missing, damaged, unknown or deleted token gives `TOKEN_INVALID`, not `VALIDATION_FAILED`. An expired token gives `TOKEN_EXPIRED`, or `TOKEN_INVALID` once DynamoDB has removed it. `VALIDATION_FAILED` on these routes means the body is not a JSON object.
12. One seat token both views and cancels. The brief sets no expiry for it.
13. Repeating a confirmation returns 200 with the current seat and `alreadyConfirmed: true`. Repeating a cancellation returns 200 with `CANCELLED`.
14. `seat` is null when no seat was requested, and also when the event has closed since.
15. Cancelling also works for a person on the waiting list. Responses with a token contain no name or email.

### Events

16. Responses have both `eventId` and `slug`; they may be equal. Both allow lower-case letters, digits and hyphens.
17. Event status is `OPEN` or `CLOSED`. A full event stays `OPEN` with `placesLeft: 0`, and new requests join the waiting list.
18. `startTime` (`HH:MM`, Philippine time) and `venue` are null until decided. The program stays in `content/`.

### Organizer requests

19. "Organizer" access means any of the three groups. "Lead, technical" means either of those two. The bearer token is the Cognito access token.
20. Member filters are `status`, `from` and `to` (sign-up days in Philippine time, both included). There is no search by name or email, because query strings appear in logs.
21. Pages hold 50 members by default and 100 at most, newest first, with an opaque `cursor`. A page can be short or empty while `nextCursor` is set. Do not put personal data in the cursor.
22. `confirmedTotal` counts all confirmed members whatever the filters, for the 150-member target.
23. The export takes the same filters. It is UTF-8 with a byte order mark so Excel shows ñ, has CRLF line ends, uses field names as headers and puts an apostrophe before `=`, `+`, `-` and `@`.
24. The seat list is not paged and leaves out cancelled registrations. `registeredAt` is when the registration was created, which is at confirmation, and it sets the waiting order.
25. Deleting a member returns 204, also when the member no longer exists. Freeing the seat promotes the first person waiting.

`ATTENDED` is a valid status because section 5 lists it, but nothing in release 1 sets it.
