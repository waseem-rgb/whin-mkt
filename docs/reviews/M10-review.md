# M10 · Analytics, attribution and ROI — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-03 |
| Commit | 5ba5975 |
| Hand-test guide | [docs/testing/M10-analytics-attribution-and-roi.md](../../docs/testing/M10-analytics-attribution-and-roi.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M10-01 | Home figures and dashboards | Done |
| M10-02 | Funnel report | Done |
| M10-03 | Campaign ROI (built-in records, Finance when linked) | Done |
| M10-04 | Attribution models | Done |
| M10-05 | Analyst agent weekly report | Done |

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
| 1 (MF-1) | M10-03, M10-04, M08-10 | Major | Agency (no budget:view) saw spend, revenue, ROI and ROAS on Campaign ROI, Attribution, Cost per lead & ROI and their CSVs. The API now leaves every amount out without budget:view (counts and won credits stay); the screens show the Home line. Tests as Agency and with the permission removed (WD-125). | 213342a | Fixed |
| 2 (CW-1) | M10-05 | Minor | Run now with the agent off left no Skipped row; a monthly-budget stop was stored as failed. Both are now Skipped with the reason. | 213342a | Fixed |
| 3 (CW-2) | M10-05 | Minor | Campaign names with prompt-injection text reached the report and emails. Names are quoted and clipped (60 chars); an instruction-like run is Held, not emailed, until a person releases it (WD-130). | 213342a | Fixed |
| 4 (CW-3) | M08-10, M10-03 | Minor | For Agency, an every-brand campaign got revenue credit but no spend. Its spend is now shared pro rata by its leads in the brands shown (WD-126). | 213342a | Fixed |
| 5 (CW-4) | M10-03 | Minor | The total budget changed with the model. Campaigns that ran in the range or spent in it always have a row and budget (WD-127). | 213342a | Fixed |
| 6 (CW-5) | M10-03, M08-10 | Minor | CSV lead_created was the UTC date. Now the company's local date. | 213342a | Fixed |
| 7 (CW-6) | M10-03 | Minor | Long campaign names shifted chart labels. The M10 chart wrapper clips labels with "…" (Finance files untouched). | 213342a | Fixed |
| 8 (CW-7) | M10-05 | Minor | "Won deals this week" counted the cohort. Now "Won from this week's leads" plus "Deals closed this week". | 213342a | Fixed |
| 9 (CW-8) | M10-02 | Minor | Negative stage gaps and SQL → won over 100 %. Gaps clamp to 0; rates count only leads that reached the stage before, the rest show as skipped (WD-128); seed future and out-of-order dates fixed. | 213342a | Fixed |
| 10 (CW-9) | M10-01 | Minor | Home cost per lead divided each currency's spend by every lead. Now shown only in the company currency (WD-129). | 213342a | Fixed |
| 11 (CW-10) | M10-01, M08-10 | Minor | Home ROI truncated; change points had two decimals. ROI rounds half up everywhere; changes use the value's decimals. | 213342a | Fixed |

Fix round 1 (branch `m10/fix-round1`, commit 213342a): MF-1 and CW-1 to CW-10 of the system test (`docs/reviews/M10-system-test/report.md`) are fixed, with API tests in `analytics.test.ts`, `dashboards-reports.test.ts` and `lead-roi.test.ts`, and web tests in `analytics.test.tsx`. New working decisions WD-125 to WD-130. The guide step fixes are applied to the hand-test guide.

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
