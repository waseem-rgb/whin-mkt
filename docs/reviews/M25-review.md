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
| 1 | M25-05/06/07 | Major | Reports, briefing and anomaly schedulers use bare setInterval (reports.service.ts:134, briefing.service.ts:58, anomalies.service.ts:81), not M19 registerLoop: ignore PROCESS_ROLE and leases, so api + worker both send every report and briefing twice | | Open |
| 2 | M25-03 | Major | sql-guard function allow-list bypassed by field-style calls: `select b.row_to_json from brands b` passes the checker and runs (database wall still holds) | | Open |
| 3 | M25-06/09 | Minor | Number check (briefing-text.ts numbersAreKnown, used by Why?) misses Arabic-Indic and Devanagari digits, so invented figures in AR/HI pass | | Open |
| 4 | M25-03 | Minor | Checker passes unqualified names (metric_words, questions, benchmark_runs), unknown schemas (jobs.queue) and CAST(... AS xml); only the database role refuses them | | Open |
| 5 | M25-01 | Minor | Ask answer shows the AI's reading of the question and its explanation without an AiChip or confidence | | Open |
| 6 | M25-05/07 | Minor | Inbox notices go to approvers (approvals:decide), not to report recipients or people allowed to see the alert | | Open |
| 7 | M25-03 | Minor | Migration 1772400000200 comment cites WD-237; should be WD-239 | | Open |
| 8 | M25-03 | Minor | No temp_file_limit/work_mem on whinmkt_insights and no byte cap on the response (string_agg can be large) | | Open |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Fresh review, 11 Dec 2026 (reviewer who did not build M25)

Verdict: no blockers. Both walls around AI-written SQL held in live tries on the test database: no reads of other companies' rows, base tables, catalogs or other schemas, no writes, and no way past the time-out. Two major issues: the schedulers bypass the M19 loop registry, which double-sends with a worker, and the checker's function allow-list can be bypassed.

Checked and fine:
- Checker: refuses comments, quotes, escapes, dollar quotes, multiple statements, DML/DDL/SET/COPY, pg_* and catalogs, set_config/current_setting/pg_sleep.
- whinmkt_insights is NOINHERIT NOBYPASSRLS, has SELECT on the 6 views only, read-only transaction, 5 s timeout, EXPLAIN cost limit.
- Views keep the tenant filter (FORCE RLS) and expose no personal data.
- Composed SQL always adds the brand filter with bound values; money needs budget:view; Agency never gets AI SQL.
- Reports, briefing, alerts and Why? use each reader's own rights; notices carry no figures.
- Audit entries complete; AI limits through ensureFeature.
- EN/AR/HI catalogues complete and translated; whin-ui tokens valid; back-nav has all /insights pages.
- benchmark_runs without RLS is acceptable (WD-244).
- Migration down steps sound.
