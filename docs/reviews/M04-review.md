# M04 · Campaigns and calendar — module review

Result: Passed

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-02 |
| Commit | ad11290 |
| Hand-test guide | [docs/testing/M04-campaigns-and-calendar.md](../../docs/testing/M04-campaigns-and-calendar.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M04-01 | Campaign record | Done |
| M04-02 | Campaign activities | Done |
| M04-03 | Marketing calendar | Done |
| M04-04 | Campaign approval | Done |
| M04-05 | A/B tests | Done |
| M04-06 | Campaign list and saved views | Done |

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
| MF-1 | M04-01 | Major | Campaign budget accepted more decimals than the currency allows; Inbox reasons and summary disagreed. Same check as activity costs; one money format. | `m04/fix-round1` | Fixed |
| MF-2 | M04-04 | Major | Moving an approved campaign to another budget line or plan skipped re-approval. planId/slotId material; over-line rule on the new line; over-committed line no longer 500. | `m04/fix-round1` | Fixed |
| MF-3 | M04-01/02/05 | Major | Channel/date changes left activities and A/B tests inconsistent (WD-31). Channel in use refused; dates must hold unfinished tests; calendar moves shift Draft/Scheduled tests with quiet-hours and past checks, else refused. | `m04/fix-round1` | Fixed |
| MF-4 | M04-05 | Major | A/B winner and rest-send recorded whatever the campaign status (WD-32). Manual pick only when Running; scheduler waits while Paused/awaiting/Draft, cancels on Completed/Archived. | `m04/fix-round1` | Fixed |
| CW-1 | M04-04 | Minor | Inbox Resubmit left the campaign Draft and the item stuck. Resubmit refused for campaigns; submitting again withdraws the old request. | `m04/fix-round1` | Fixed |
| CW-2 | M04-01/02/05 | Minor | Names accepted new lines and control characters; shared refusal. | `m04/fix-round1` | Fixed |
| CW-3 | M04-02 | Minor | Activities changeable while the campaign awaits approval; now only results may be entered. | `m04/fix-round1` | Fixed |
| CW-4 | M04-01 | Minor | No lost-update guard on campaign edits. | — | Open (KNOWN_GAPS) |
| CW-5 | M04-06 | Minor | Viewer could create company-shared saved views; sharing needs campaigns:edit. | `m04/fix-round1` | Fixed |
| CW-6 | M04-02 | Minor | Cancelled activities counted in cost totals and the budget check. | `m04/fix-round1` | Fixed |
| CW-7 | M04-03 | Minor | ICS without SEQUENCE/LAST-MODIFIED; DB-trigger counter added. | `m04/fix-round1` | Fixed |
| CW-8 | — | Minor | KNOWN_GAPS ROI row wrong. | `m04/fix-round1` | Fixed |
| CW-9 | M04-01 | Minor | Arabic Objective and Goal had the same label. | `m04/fix-round1` | Fixed |

System test: [M04-system-test/report.md](M04-system-test/report.md). Guide step fixes applied.

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
