# M03 · Marketing plan, goals and budget — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-01 |
| Commit | b73db1f |
| Hand-test guide | [docs/testing/M03-marketing-plan-goals-and-budget.md](../../docs/testing/M03-marketing-plan-goals-and-budget.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M03-01 | Marketing plan and goals | Done |
| M03-02 | Budget split | Done |
| M03-03 | Budgets in WHIN-MKT, synced to WHIN-Finance when linked | Done |
| M03-04 | Spend actuals (entered, imported or from Finance) | Done |
| M03-05 | Strategist agent plan draft | Done |
| M03-06 | Pacing alerts | Done |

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
| MF-1 | M03-02/04 | Blocker | Spend tagged to a line removed by a change request vanished from the line/quarter/channel breakdowns and from Untagged; pacing ignored it. Now a "Spend on removed lines" row in byQuarter/byChannel (plus `removedLines`) reconciles every breakdown to the paisa; Untagged lists such entries and Finance items (`removedLine`) to re-tag; pacing reports `removedLines`; a change that removes a line with spend warns on the plan (`removedLinesWithSpend`) and in the approval request (`plan_removes_spent_line`). | `fix/M03-system-test` | Fixed |
| CW-1 | M03-03 | Minor | pushBudgets marked a line Synced by id only (a re-queue during a send was lost). Now `WHERE updated_at = <read>`; further passes (max 5) send lines queued meanwhile; a caller meeting a running send waits and then sends. | `fix/M03-system-test` | Fixed |
| CW-2 | M03-03 | Minor | Cost centre code collisions: a new slot whose code is taken gets another id (DB trigger); `codeMap` keeps the first and logs a clash. | `fix/M03-system-test` | Fixed |
| CW-3 | M03-04 | Minor | `GET /v1/spend/plans/:id` for an unknown or another company's plan → 404. | `fix/M03-system-test` | Fixed |
| CW-4 | M03-06 | Minor | Spend source switch churned pacing alerts. Same slot+level is recomputed in place; an alert resolved only by a switch (`resolved_reason = source_switch`) comes back acknowledged, no new notice, on switching back. | `fix/M03-system-test` | Fixed |
| CW-5 | M03-01/02 | Minor | Lock enforced in the database: triggers refuse UPDATE of approved/superseded plan_versions (only approved → superseded with nothing else changed is allowed) and of their budget_lines and goals, for every role. | `fix/M03-system-test` | Fixed |
| CW-6 | M03-05 | Minor | Benign Arabic/Hindi notes no longer flagged instruction_like (the loop's own `<data>` frame was matched); AR/HI attack patterns added; campaign names in the person's language (instruction + eval `campaignLanguage`); campaigns < 3 days refused by planning.draft with a hint. | `fix/M03-system-test` | Fixed |
| CW-7 | M03-01 | Minor | Discard of a change request after it was decided → 409 `plan_no_change_open`. | `fix/M03-system-test` | Fixed |
| CW-8 | M03-04 | Minor | One CSV cell rule (prefix `'` for = + - @ tab CR at cell start; plain numbers kept) for audit, contacts/privacy and DataGrid exports, with tests. | `fix/M03-system-test` | Fixed |
| CW-9 | M03-04 | Minor | Comment and guide wording: the spend source is switched by the Owner and the Marketing manager (integrations:manage). | `fix/M03-system-test` | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
