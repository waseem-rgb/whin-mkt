# M08 · Lead generation, capture and scoring — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-03 |
| Commit | 51a2e5e |
| Hand-test guide | [docs/testing/M08-lead-generation-capture-and-scoring.md](../../docs/testing/M08-lead-generation-capture-and-scoring.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M08-01 | Form builder | Done |
| M08-02 | Landing page builder | Done |
| M08-03 | Pop-ups | Done |
| M08-04 | Lead scoring model | Done |
| M08-05 | MQL → SQL hand-off (built-in pipeline, CRM when linked) | Done |
| M08-06 | Ad lead forms synced in real time (Meta, Google, LinkedIn) | Done |
| M08-07 | Leads from directory and property sites | Done |
| M08-08 | Click-to-WhatsApp and missed-call leads | Done |
| M08-09 | One lead inbox with instant auto-reply | Done |
| M08-10 | Cost per lead and ROI by lead source | Done |

Copied into `docs/reviews/<Mxx>-review.md` by `pnpm module review <Mxx>`. System test report: [M08-system-test/report.md](M08-system-test/report.md); fix round 1 on branch `m08/fix-round1`. Tick each line; write anything that fails in the Issues table.

## A. Requirements
- [ ] Every story's acceptance criteria met (check one by one against `tracker/stories.json`)
- [ ] Functional requirements for the module in `docs/REQUIREMENTS.md` §6 covered
- [ ] Nothing built that was not asked for (or it is recorded as a change)

## B. Flow and usability
- [ ] A new user can complete the module's main task without help, in Guided mode
- [ ] Autopilot and Expert modes behave as described
- [ ] Empty, loading and error states present (handbook §9)
- [ ] One primary action per page; steppers ≤ 4 steps; sentence case; no internal codes on screen

## C. Design handbook
- [ ] Tokens only (no raw colours, sizes, spacing)
- [ ] Light and dark correct
- [ ] English, Arabic (mirrored) and Hindi correct
- [ ] 1440, 834 and 390 widths correct; touch targets ≥ 40/44 px
- [ ] Amounts show currency; India uses lakh/crore grouping

## D. Compliance and data
- [ ] Country-pack rules used (IN and AE both tested)
- [ ] Consent respected wherever contacts are messaged or exported
- [ ] Permissions enforced in the API; approval limits work
- [ ] Audit log entries for create/update/delete/send, including agent actions

## E. AI
- [ ] Every AI suggestion uses the AI chip (confidence, reasons, accept/change/dismiss, undo)
- [ ] Agents act only through tools; limits enforced
- [ ] Output checked in EN/AR/HI

## F. Quality
- [ ] `pnpm test` passes; new logic has unit tests
- [ ] No errors in the browser console or server log during the hand test
- [ ] Accessibility: keyboard only works; focus visible; labels on fields
- [ ] Performance targets for the module met

## G. Hand test
- [ ] Hand-test guide complete for every story and run on localhost with `Result: Passed`

## Issues

| # | Story | Severity (Blocker/Major/Minor) | Issue | Fixed in | Status |
| --- | --- | --- | --- | --- | --- |
| MF-1 | M08-01/02/03 | Blocker | A public form / landing page / pop-up answer attached to an existing contact found by the typed phone or email (brand added, auto-reply to them, the attacker's confirmation recorded email + WhatsApp consent on the victim). Fixed (WD-89): a known person's answer is held on the submission until the emailed link is confirmed, then matched by the confirmed email only (brand added with audit); only email consent is recorded; no reply to an unconfirmed known address. Tests: `forms.test.ts` (MF-1 repro, known person, email-only, phone-only), `pages.test.ts` (landing page). | `b3c2c56` (branch `m08/fix-round1`) | Fixed |
| MF-2 | M08-09 | Blocker | An Agency CSV upload linked contacts of other brands and recorded consent on them. Fixed (WD-90): such a row is skipped ("matches a contact you cannot see"), counted, and audited as `refuse`; no brand, consent or lead. Non-Agency roles unchanged (decision in WD-90). Test: `lead-inbox.test.ts` (Agency CSV). | `b3c2c56` (branch `m08/fix-round1`) | Fixed |
| CW-1 | M08-01/02 | Minor | Per-IP limits on public forms, pages and webhooks are one shared ceiling behind the proxy. Recorded in KNOWN_GAPS (hosting phase, trusted proxy). | `b3c2c56` (branch `m08/fix-round1`) | Fixed |
| CW-2 | M08-01 | Minor | Concurrent first answers with the same new email gave a 500. Fixed: advisory lock on the email / phone in the intake, plus a retry on a unique violation. Test: `forms.test.ts` (CW-2). | `b3c2c56` (branch `m08/fix-round1`) | Fixed |
| CW-3 | M08-06/07 | Minor | A bad-signature POST set a connection's last error and health. Fixed (WD-92): counted separately (`signature_failures`), shown as "Unsigned posts refused"; health and log unchanged. Tests: `ad-leads.test.ts`, `site-leads.test.ts`. | `b3c2c56` (branch `m08/fix-round1`) | Fixed |
| CW-4 | M08-10 | Minor | ROI repeated won deals in every currency table. Fixed (WD-91): won and cost per won counted only in the deal's own currency; the screen says leads, MQL and SQL cover all currencies. Test: `lead-roi.test.ts`. | `b3c2c56` (branch `m08/fix-round1`) | Fixed |
| CW-5 | M08-01 | Minor | Hosted form `<html lang dir>` did not follow the form's language. Fixed: the root layout uses the form's language on `/f/<key>` and `?lang=` on `/f/confirm/…` (checked with curl). | `b3c2c56` (branch `m08/fix-round1`) | Fixed |
| CW-6 | M08-02 | Minor | Bad links in hero text were not refused at publish. Fixed: `checkTextLinks` on the hero text. Test: `page-blocks.test.ts`. | `b3c2c56` (branch `m08/fix-round1`) | Fixed |
| CW-7 | M08-02 | Minor | `/_next/static/<missing>` on a custom domain redirected to sign-in. Fixed: requests the proxy never sees get a plain 404 in the app layout (checked with curl on both hosts). | `b3c2c56` (branch `m08/fix-round1`) | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
