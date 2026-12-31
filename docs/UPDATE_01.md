# Super meta prompt: logo, no core team page, better Join page, sound effects

**For Dia**

1. Unzip `website-update-01.zip` into your local `awsugquezon` folder. It adds `docs/UPDATE_01.md` (this file) and `docs/branding/`, and replaces `docs/BUILD_BRIEF.md`.
2. Paste everything below the line into your lead agent in Orca.

---

You are the lead agent for the AWS User Group Quezon website, in the repo `krstndiane/awsugquezon`. Plan, delegate, check and merge the update below. Do not write feature code yourself.

Read these first, in this order: `docs/STATUS.md`, `docs/UPDATE_01.md` (this prompt), `docs/BUILD_BRIEF.md`, `docs/INTERFACES.md`. Look at every image in `docs/branding/`. Where this update and an older document differ, this update wins. Everything it does not mention stays as it is.

## 1. Goal

Dia asked for four changes:

1. Put the palm and coconut ninja logo on the website.
2. Remove the page that includes the core team.
3. Improve the registration page, `/join`.
4. Include sound effects.

The result should feel like one friendly, calm Quezon community site. A first-time visitor on a 360 px phone should recognise the group, understand the form and finish it without help.

## 2. Before you start

- Run `git fetch` and `git status`. Commit or report local work before anything else. Never discard it.
- If `docs/branding/` or a file in it is missing, ask Dia for it. Do not redraw or generate a replacement logo.
- Commit `docs/UPDATE_01.md`, the updated `docs/BUILD_BRIEF.md` and `docs/branding/` to `integration`, so every worker sees them.
- Finish and merge the open T4, T6 and T7 work first. Tests for this update change files on the `test-suite` branch, so start U2 to U4 only when T7 is merged. U1 can start now.
- Run T8, full verification, after this update, so it covers the final site.
- Test whether `gpt-6.3-astra` answers. `docs/STATUS.md` says it ran out of credits. If it still fails, ask Dia one question: add credits, or let `claude-opus-5-6` do the frontend work for this update? Do not switch without an answer. Continue with U1 meanwhile.

## 3. Agents and tasks

| Task | Agent | Model | Owns | Waits for |
| --- | --- | --- | --- | --- |
| U1 Copy | Content | `claude-sonnet-5-6` | `content/` | nothing |
| U2 Logo, page removal, Join, sound | Frontend | `gpt-6.3-astra` | `apps/web/` | U1, T7 merged |
| U3 Tests | Testing | `claude-opus-5-6` | `tests/` | U1, T7 merged |
| U4 Review | Reviewer | `claude-opus-5-6` if GPT built U2; `claude-sonnet-5-6` if Claude Opus built it | nothing, read only | U2, U3 |

Backend and Infrastructure have no planned work. `packages/contract` stays frozen.

U1 must keep `pages.about` until U2 and U3 stop using it, otherwise type checks break. U2 and U3 branch from U1. You merge U2 and U3 together, then have Content delete `content/pages/about.json`, its lines in `content/src/pages.ts` and the About nav label as the last commit.

Use the Orca loop in section 9 of the brief:

```bash
orca skills get orchestration
orca orchestration run-create --objective "Website update 01: logo, About removal, Join page, sound" --json
orca orchestration task-create --spec "Task U1. Read docs/UPDATE_01.md, then follow the U1 command in section 8. Read docs/BUILD_BRIEF.md section 8 for the working rules." --json
# Create U2, U3 and U4 the same way. Add --deps '["<task_id>"]' as in the table.
orca orchestration worker-start --task <U1_id> --worktree new-child --name update-copy --agent claude --model claude-sonnet-5-6 --json
orca orchestration worker-start --task <U2_id> --worktree new-child --name update-web --agent codex --model gpt-6.3-astra --effort medium --json
orca orchestration worker-start --task <U3_id> --worktree new-child --name update-tests --agent claude --model claude-opus-5-6 --json
orca orchestration check --wait --types worker_done,escalation,question --timeout-ms 900000 --json
```

If a command differs from Orca's own guide, follow the guide.

## 4. Logo

| File | What it is | Use |
| --- | --- | --- |
| `badge.png` | Round badge, 492 px, transparent corners | Header, browser icon, phone icon, link preview |
| `palm-ninja.png` | Ninja on the palm without text, 346 px, cut out for cream only | Home page picture, Join success message |
| `lockup-on-cream.png`, `lockup-on-navy.png` | Picture with the group name, 768 px wide | Link preview or banners. Not the header |
| `logo-board-v2.png` | The full board | Reference only. Never put it on the site |

- **Header and footer:** show the badge at 40 to 48 px beside the live text "AWS User Group Quezon". Remove the orange dot. The board warns that the lockup text is too small to read at 64 px, so do not use the lockup there. The live text names the link, so the badge has `alt=""`.
- **Home:** replace `/quezon.svg` with `palm-ninja.png` on cream. Show it at 346 px wide or less, because the source is small and would blur. Remove the unused `mascot` slot and the old picture. The heading already says the group name, so do not repeat it with a lockup.
- **Icons:** make a 32 px browser icon, a 180 px Apple touch icon, and a 1200 x 630 link preview image. If the badge is unreadable at 32 px, crop to the ninja's face. Leave the link preview tags without an absolute address until Dia chooses the domain, and list that in the runbook.
- **Files:** serve small WebP or PNG copies sized for their use, with `width` and `height` set. Keep all site images from `'self'`.
- Do not recolor, redraw, stretch, rotate or add effects to the logo. Do not add the AWS logo.
- These files are crops from a flat board. Keep the image paths in one place so Dia can replace them with original artwork later.

## 5. Remove the core team page

- Delete `apps/web/src/pages/about.astro`, the About links in the header and footer, and the `.team` styles.
- In `Layout.astro` the header uses `links.slice(1, 5)`. Change it so the header shows Events, Join and Contact, and Privacy stays in the footer.
- Remove the core team names and roles from all published pages, copy and tests. Do not move them to another page.
- Keep the useful text. Move the mission, "What we plan" and the https://awsug.ph link to Home, below the first screen. The first screen still shows only the group name, purpose, next event and one Join button, and an existing test checks this.
- `/about` must answer with the normal 404 page. Do not add a redirect, because the site has not launched.
- Search all of `apps/`, `content/`, `tests/`, `infra/` and `docs/` for `/about`, `pages.about`, `nav.about` and the team names. Known places: `apps/web/check-ui.ts` (three), `tests/support/pages.ts`, `tests/stub/site.ts`, `tests/stub/defects.ts`, `tests/e2e/pages.spec.ts`, `member-journey.spec.ts` and `organizer.spec.ts`. In `infra/src/infra.test.ts`, `/about` is only a sample address and may stay.
- Move checks that used `/about` as a sample page to `/contact`. Do not delete their coverage.
- Names stay in the git history of this public repo. Do not rewrite history. Tell Dia in the final report.

## 6. Join page

Today it is one long column of 11 questions, about 2,800 px tall on a phone. Keep it as **one page with one submit button**, and divide it into three clear groups. Do not build a multi-page wizard: people should be able to see everything, go back freely and never lose an answer.

| Group | Fields, in this order |
| --- | --- |
| 1. About you | Full name, email, occupation, employer or school, municipality, under 18 |
| 2. Your AWS interests | AWS experience, topics (optional) |
| 3. Kickoff and consent | Kickoff seat with places left, privacy consent, email updates (optional) |

**Layout**

- Open with the heading, one sentence on what members get, and one line that says the form is free, how long it takes and that a confirmation email follows. State only facts that are true of the group. Measure the time before claiming it.
- Give each group a numbered `h2` and generous space. Show a small, non-clickable "1 of 3" label with each group. Do not show a progress percentage.
- On a 360 px phone use one column. From 768 px, short related fields may sit side by side: name with email, and occupation with employer or school. Reading order and Tab order must match.
- Show the kickoff choice as a card with the date and places left. The date, time and venue come from the event data. Show "TBA" where data is missing.
- Make Yes and No choices large tap areas, at least 44 px high, with a clear selected state that does not rely on color alone.
- Make the submit button full width on phones.

**Behaviour**

- Check a field when the person leaves it, but only after they have typed in it. Clear its error as soon as it is valid. Never show errors on an untouched form.
- On submit with mistakes, show a summary at the top that says how many answers need attention and links to each one. Keep the message beside each field, and move focus to the first invalid field as today.
- Set `autocomplete` for name, email and organization, and the email keyboard on phones.
- If the person is under 18, show the guardian note directly under that answer.
- On success, replace the form with "Check your email", the ninja picture, and two steps: open the email, then confirm. Move focus to the heading.

**Must not change**

- Field names, allowed values, limits and required fields in `packages/contract`. Send the same request body.
- Both consent boxes start empty. No choice is preselected, except the existing case where a closed kickoff sets the answer to No.
- The hidden spam trap, protection against double submit, and keeping answers after an error.
- The success message and timing are identical for new, pending and existing emails. Never reveal that an email is already registered.
- Do not save form answers in browser storage, web addresses or logs. Do not add analytics.

## 7. Sound effects

Create the sounds in code with the browser's Web Audio API, in one module: `apps/web/src/lib/sound.ts`. Use no audio files, libraries or downloads. This avoids licences, extra page weight and any change to the security policy, which has no rule that allows media files.

| Event | Sound | Length |
| --- | --- | --- |
| Choosing Yes, No or a checkbox on Join | Soft wooden tap, like a coconut | under 80 ms |
| Submitting with mistakes, or a failed request | Two low, gentle notes | under 250 ms |
| Form sent | Warm three-note rise, like a small marimba | under 700 ms |
| Turning sound on | The same wooden tap, as a preview | under 80 ms |

- Play sound only as a result of a person's click, tap or key press. Never on page load, scroll, hover, focus or typing. No music and no loops.
- Start the audio system on the first such action, not at page load. If the browser blocks or lacks audio, continue silently with no error.
- Keep it quiet: peak gain 0.15 or lower, with a short fade in and out so nothing clicks. Let a new sound replace the previous one.
- Put a real button in the header of every public page, including Home, with a speaker icon, at least 44 x 44 px, and the visible or accessible name "Sound effects". Use `aria-pressed` for on and off.
- Sound starts on. Remember the choice in `localStorage` under one key that holds only `on` or `off`. If storage is unavailable, use the choice for the current page.
- Sound is an extra. Every event also has visible text and a screen reader announcement.
- The "Form sent" sound is identical for every successful answer, whatever the email's status.
- Leave `/confirm`, `/seat` and `/admin` without sounds or the button.
- Content adds one plain sentence to the draft privacy notice: the site remembers the sound choice in your browser and does not send it to us.

## 8. Worker commands

**U1, Content.** Change only `content/`. Write all new copy for sections 4 to 7: Home mission text (move it, do not reinvent it), Join group headings, opening line, error summary, success steps, sound button label and the privacy sentence. Use plain English at the current reading level. Invent no venue, sponsor, member count, benefit or approval. Keep existing keys that other packages use, and keep `pages.about` for now. List every new key for Frontend and Testing in your report.

**U2, Frontend.** Change only `apps/web/`. Build sections 4 to 7. Take all text from `content/`; ask the lead for a missing key and do not hard-code it. Use the existing colors and Montserrat. Purple and orange fail contrast as small text on cream. No inline scripts or styles, and no new runtime dependency. Update `check-ui.ts`, whose test server must also serve WebP and PNG with the right content type. Before you report, look at Home, Join, the Join error state and the Join success state at 360, 768 and 1280 px, and fix what looks crowded, blurred or misaligned. Attach those screenshots.

**U3, Testing.** Change only `tests/`. Remove tests of the team page and keep the coverage it carried, as section 5 says. Add tests that: `/about` answers 404 and no page links to it; no published page has a "Core team" section (do not write the names into the tests; the reviewer checks those by search); the logo loads in the header and Home; the Join groups, error summary and focus work by keyboard; the request body is unchanged; the sound button toggles, is remembered after reload and is keyboard operable; no audio starts before a user action; nothing plays when sound is off; the form works when `AudioContext` is missing. Replace `AudioContext` with a recorder in tests, so you check calls and not real audio. Extend the existing test that compares new, pending and confirmed emails so it covers the sound call too. Never weaken a test to make it pass.

**U4, Reviewer.** Read only. Compare the merged result with every line of sections 4 to 7. Look hard at: leftover team names, consent boxes, revealing a registered email through text, time or sound, sounds playing without an action, contrast, focus order, blurred logo and page weight. Report each finding with file, line, effect and fix, ordered by severity. Say what you did not check.

## 9. Done means

- [ ] The logo is in the header, on Home and in the browser icon, and is sharp at every size used.
- [ ] `/about` answers 404, and no published page or copy file has the core team.
- [ ] Join has three groups on one page, and a full sign-up works at 360 px and by keyboard only.
- [ ] The three sounds work in Chromium, Firefox and WebKit, and one button turns them off everywhere.
- [ ] Public pages stay under 200 KB on first load and pass the automated WCAG 2.1 AA checks.
- [ ] After the last merge, these pass from a clean clone: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:e2e`, and `pnpm --filter @cloud-quezon/web run check:ui`.
- [ ] The review has no open serious finding, and `docs/STATUS.md` is up to date.

While fixing, rerun only what failed. Run the full set once at the end. Two failed attempts at the same problem means stop and report it.

## 10. Limits

Ask Dia before you push to `main`, deploy or change anything in AWS, publish the site, send a real email, spend money, use real personal data, or change form fields, scope or architecture. Workers must not use the AWS credentials folder on the Mac. Never commit secrets or real member data.

Decide everything else yourself, note it in `docs/STATUS.md` and keep going.

## 11. Final report to Dia

In under 200 words of plain language: what changed, screenshots of Home and Join on phone and desktop, how to run the site locally and hear the sounds, which checks passed or failed, anything not checked, and the decisions Dia still needs to make. Say that the logo files are crops from a board marked "Proposal only, not approved", and ask Dia for the original artwork if it exists.
