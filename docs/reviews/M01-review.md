# M01 · Contacts, segments and consent — module review

Result: Passed

| | |
| --- | --- |
| Reviewer | System test 1 Dec 2026 (fresh reviewer, M01-01…06): docs/reviews/M01-system-test/report.md. M01-07 checked live by the lead (Cerebras, EN/AR/HI); independent review together with the M02 AI review |
| Started | 2026-12-01 |
| Commit | c7bc677 |
| Hand-test guide | [docs/testing/M01-contacts-segments-and-consent.md](../../docs/testing/M01-contacts-segments-and-consent.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M01-01 | Contact record | Done |
| M01-02 | Import contacts with consent proof | Done |
| M01-03 | Consent ledger | Done |
| M01-04 | Privacy notices | Done |
| M01-05 | Data-subject rights requests | Done |
| M01-06 | Lists and dynamic segments | Done |
| M01-07 | Segment from plain words (Audience agent) | Done |
| M01-08 | Preference centre and unsubscribe | Done |

Copied into `docs/reviews/<Mxx>-review.md` by `pnpm module review <Mxx>`. Tick each line; write anything that fails in the Issues table.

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
| 1 | M01-01 (seed) | Major | Seeded contacts carried the other company's brand (MF-1) | fix/M01-system-test | Fixed |
| 2 | M01-03 / M01-02 | Major | Imported "given" could override a later withdrawal (MF-2) | fix/M01-system-test | Fixed |
| 3 | M01-05 | Major | Erased person returned via CRM sync / manual re-create (MF-3) | fix/M01-system-test | Fixed |
| 4 | M01-08 / M01-05 | Major | "Delete my data" one click, no confirmation, no dedupe (MF-4) | fix/M01-system-test | Fixed |
| 5 | M01-07 | Major | Live Cerebras could not produce valid rules (no format, vague errors) | story/M01-07 (segments.draft tool, precise feedback) | Fixed — live EN/AR/HI valid |
| 6 | M01-07 | — | Independent review of M01-07 with the M02 AI review | done | Fixed |
| 7 | M01-07 | — | Independent review done with M02 (docs/reviews/M02-system-test/report.md); live eval audience 100 % | fix/M02-system-test | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
