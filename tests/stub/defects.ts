/**
 * Defects the stub can imitate, each with the test that must notice it. `stub/prove.ts` switches
 * them on one at a time. A test that still passes proves nothing and has to be fixed.
 */
export const apiDefects = {
  'counts-pending': 'rule 1: an unconfirmed sign-up is listed but not counted',
  'limit-in-code': 'rule 2: an event with limit 1 fills at that number',
  'seat-race': 'rule 3: 200 simultaneous confirmations give 120 seats',
  'limit-off-by-one': 'rule 4: registration 121 goes to the waiting list',
  'promotes-last': 'rule 4: a cancellation promotes the earliest waiting member',
  'no-promotion': 'rule 4: a cancellation promotes the earliest waiting member',
  'short-tokens': 'rule 5: tokens have at least 128 bits',
  'raw-tokens': 'rule 5: only the hash of a token is stored',
  'token-any-purpose': 'rule 5: a token works only for its own purpose',
  'expiry-ignored': 'rule 6: an expired confirmation token is refused',
  'get-confirms': 'rule 7: GET requests with a token do not confirm',
  'no-cleanup': 'rule 8: cleanup deletes the member and the email lock',
  'email-case': 'rule 9: the same email in any spelling makes one member',
  'email-race': 'rule 9: ten simultaneous sign-ups with one email',
  'confirm-twice': 'rule 9: repeating a confirmation gives the same seat once',
  'cancel-twice': 'rule 9: cancelling ten times at once promotes one person',
  'spam-trap-ignored': 'a filled spam trap gets the normal answer',
  'reveals-members': 'new, unconfirmed and confirmed addresses get the same answer',
  'slow-for-new': 'the answer takes the same time for new, unconfirmed and confirmed',
  'logs-email': 'names, emails and tokens are not in the server log',
  'no-sign-in': 'listMembers refuses a signed-out visitor',
  'role-ignored': 'deleteMember checks the role organizer',
  'origin-open': 'joinMember refuses a request that did not come through CloudFront',
  'utc-days': 'filters by status and by sign-up day in Philippine time',
  'csv-formulas': 'is a UTF-8 file with every field, and dangerous cells',
  'no-audit': 'each export is written to the audit log',
  'delete-keeps-lock': 'removes the member, email lock, tokens and seat',
} as const;

export type ApiDefect = keyof typeof apiDefects;

export const siteDefects = {
  'confirms-on-open': 'rule 7: opening the confirmation link changes nothing',
  'cancels-at-once': 'rule 7: opening the seat link, or asking to cancel',
  'token-stays': 'the confirm page removes the token from the address bar',
  'double-submit': 'double tapping Join sends the form once',
  'double-confirm': 'double tapping the confirm and cancel buttons',
  'error-not-tied': 'an empty form shows an error at every required field',
  'loses-values': 'errors from the server appear at the right fields',
  'reveals-address': 'new, unconfirmed and confirmed addresses show the same screen',
  'updates-preticked': 'email updates and consent are not ticked in advance',
  'firewall-as-forbidden': 'after a firewall block (403 with HTML) the form explains it',
  'all-roles-delete': 'a role that may not export or delete does not see those buttons',
  'hides-closed': 'a closed kickoff says so',
  'fixed-places': 'places left are the real number',
  'inline-script': '/about has no inline script or style',
  'too-wide': '/about fits 360, 768 and 1280 px',
  'crowded-home': 'the first screen of the home page shows only the four things',
  'low-contrast': 'accessibility: /about passes the automated',
  'missing-label': 'accessibility: /join passes the automated',
  'no-focus-ring': 'keyboard: /about shows where the focus is',
  'silent-results': 'results are announced to screen readers',
  'ignores-reduced-motion': 'reduced motion: nothing moves',
} as const;

export type SiteDefect = keyof typeof siteDefects;
