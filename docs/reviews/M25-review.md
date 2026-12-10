# M25 · Ask your data and insights — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-10 |
| Commit | 924fd14 |
| Hand-test guide | [docs/testing/M25-ask-your-data.md](../../docs/testing/M25-ask-your-data.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M25-01 | Ask your data in plain English, Hindi or Arabic | Done |
| M25-02 | Semantic layer: trusted metric definitions | Done |
| M25-03 | Safe text-to-SQL with show working | Done |
| M25-04 | Answers as text, chart and table; dashboards; follow-ups | Done |
| M25-05 | Scheduled AI reports to Inbox, email, Slack and WhatsApp | Done |
| M25-06 | Daily AI briefing (text and listen) | Done |
| M25-07 | Anomaly alerts | Done |
| M25-08 | Benchmark question set over 90% right | Done |
| M25-09 | "Why did this happen?" on any chart | Done |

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
| 1 | | | | | |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
