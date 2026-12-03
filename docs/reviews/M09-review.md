# M09 · Journeys and automation — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | Independent system test, copy C (`docs/reviews/M09-system-test/report.md`) |
| Started | 2026-12-03 |
| Commit | e7c368f |
| Hand-test guide | [docs/testing/M09-journeys-and-automation.md](../../docs/testing/M09-journeys-and-automation.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M09-01 | Journey canvas | Done |
| M09-02 | Triggers | Done |
| M09-03 | Actions | Done |
| M09-04 | Journey engine reliability | Done |
| M09-05 | Journey from a sentence (Journey agent) | Done |
| M09-06 | Starter journeys | Done |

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
| 1 (MF-1) | M09-03, M09-04 | Blocker | A WhatsApp or SMS message deferred for quiet hours was recorded as sent, counted by the cap and never sent. Now checked before the row is claimed; an edge deferral keeps the row "waiting"; sent once at the opening (WD-108). | 4485eac | Fixed |
| 2 (MF-2) | M09-02, M09-03 | Major | "Test with a contact" gave wrong answers (fake unsubscribe / template / DLT reasons, no window move, event branches always no). Now shares the engine's set-up and checks; facts since the real entry or "depends on what they do" (WD-113). | 4485eac | Fixed |
| 3 (CW-1) | M09-01 | Minor | Read-only canvas squeezed into the 200 px column. Now a 2-column board when read only. | 4485eac | Fixed |
| 4 (CW-2) | M09-04 | Minor | A frequency-cap hold was stored as skipped. Now blocked (`frequency_cap`), as WD-95 says. | 4485eac | Fixed |
| 5 (CW-3) | M09-03, M09-04 | Minor | Notify / task / webhook steps could repeat after a crash; an interrupted message row stayed "sending". Now once per step execution (`journeys.step_effects`); the row is closed as interrupted (WD-110). | 4485eac | Fixed |
| 6 (CW-4) | M09-02 | Minor | API enrolment: the Idempotency-Key was not signed. A used signature is now a repeat whatever the key (WD-107). | 4485eac | Fixed |
| 7 (CW-5) | M09-03 | Minor | The webhook allow-list accepted IP literals. Now refused (WD-112). | 4485eac | Fixed |
| 8 (CW-6) | M09-01 | Minor | A loop no path reaches could be saved. Now refused on save. | 4485eac | Fixed |
| 9 (CW-7) | M09-03 | Minor | Journey email greeted contacts without a first name with an empty name. Now the first word of the name, as WhatsApp / SMS. | 4485eac | Fixed |
| 10 (CW-8) | M09-04 | Minor | Branch and goal facts counted other brands' events. Events now carry their brand (WD-109). | 4485eac | Fixed |
| 11 (CW-9) | M09-03 | Minor | Ad audience phone hash had the "+"; withdrawn profiling consent did not remove the contact. Now digits only, and removal by a database trigger (WD-111). | 4485eac | Fixed |
| 12 (CW-10) | M09-04 | Minor | The seed used outcome codes the engine does not write. Now `branch_yes` / `branch_no` / `compliance:consent_missing`. | 4485eac | Fixed |

Fix round 1 (branch `m09/fix-round1`, commit 4485eac): every MUST-FIX and CAN-WAIT item of the system test is fixed, with API tests in `apps/api/src/modules/journeys/journeys-fix-round1.test.ts`. The guide step fixes from the report are applied to the hand-test guide.

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
