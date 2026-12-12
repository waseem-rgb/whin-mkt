# M28 · Attribution 2 — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | Fresh reviewer (Claude), did not build M28 |
| Started | 2026-12-12 |
| Commit | 0054c98 |
| Hand-test guide | [docs/testing/M28-attribution-2.md](../../docs/testing/M28-attribution-2.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M28-01 | Data-driven attribution from real journey paths | Done |
| M28-02 | Marketing mix modelling (weekly, Bayesian-style) | Done |
| M28-03 | Incrementality: geo and audience holdouts | Done |
| M28-04 | Full funnel including B2B opportunities | Done |
| M28-05 | Ad platform cost: ROAS, CAC and payback | Done |
| M28-06 | Offline conversions matched back | Done |
| M28-07 | One-click CFO report | Done |
| M28-08 | Budget simulator from the mix model | Done |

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
| 1 | M28-06 | Major | Offline conversions ignore profiling consent (offline.service.ts:140-153, 207-213): withdrawn-consent people get a purchase event; no 'no consent' count (probe: matched:1, event written) | a8b8b4b (fix round 1) | Fixed |
| 2 | M28-04 | Major | Opportunity contact names and lead titles shown without contacts:view (opportunities.service.ts:84-106, 131-147); Viewer saw 'Probe Secretname' | 309e5b1 (fix round 1) | Fixed |
| 3 | M28-05/07 | Minor | Payback depends on the date range length (costs.service.ts:107-110): same economics give 0.99 months for 90 days and 4.0 for 365; feeds the CFO headline | 0a9d566 (fix round 1) | Fixed |
| 4 | M28-05 | Minor | Costs tab narrower than AC: no per-platform/per-campaign rows, no source tag, no reason for '–', customers = won leads only on own channel, no brand filter | 0a9d566 (fix round 1) | Fixed |
| 5 | M28-07 | Minor | CFO fallback revenue is won deals only (cfo.service.ts:116-118); AC says won deals and purchases incl. offline | c9fdd3b (fix round 1) | Fixed |
| 6 | M28-07 | Minor | Finance invoices capped at 20×100 from the oldest (cfo.service.ts:58-69): >2,000 invoices silently understates revenue | c9fdd3b (fix round 1) | Fixed |
| 7 | M28-08 | Minor | Simulator gives no 90% interval for change vs current split and ROI (simulator.service.ts:120-138) | 6e937eb (fix round 1) | Fixed |
| 8 | M28-02/03 | Minor | MMM weekly revenue and audience-lift revenue ignore purchase_refunded (mmm.service.ts:248-253, lift.service.ts:307-310) | 28db720, eea93c3 (fix round 1) | Fixed |
| 9 | M28-02 | Minor | MMM 'Run now' also needs plan:edit (mmm.service.ts:155-157); AC/WD-401 say analytics:view + budget:view | 28db720 (fix round 1) | Fixed |
| 10 | M28-06 | Minor | Erasure leaves attribution.offline_conversions email/phone hashes and contact_id | a8b8b4b (fix round 1) | Fixed |
| 11 | M28-02 | Nit | WD-401 vs code (1 vs 2 varying channels; RSS not marginal likelihood); draws clipped at 0 and fixed adstock/saturation narrow intervals | 28db720 (fix round 1) | Fixed |
| 12 | M28-01 | Nit | NO_CAMPAIGN sentinel counts towards the '2 campaigns' readiness rule (analytics.service.ts:263-268) | 8c4125a (fix round 1) | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Fresh review, 12 Dec 2026 (reviewer who did not build M28)

Verdict: two major issues confirmed with a probe: offline conversions ignore profiling consent, and opportunity names are shown to users without contacts:view. Eight minor and two nits.

Tests run: attribution + analytics API tests (14 files, 79 tests) and web attribution tests (14), all pass. Probe confirmed email normalisation (trim + lower-case) before hashing and that a CSV formula cell is rejected.

Checked and fine:
- Markov removal-effect attribution (states, value iteration, normalisation, thresholds, fallback).
- MMM: geometric adstock, Hill saturation, seeded posterior draws, 90% quantiles, R² and holdout MAPE, ad-synced spend not double counted, M19 job queue and weekly loop.
- Lift tests: Wald 95% intervals, "proven" only when the low bound is above 0, geo bootstrap, erased/merged people excluded.
- Offline: E.164 and lower/trim before SHA-256, raw values never stored or logged, order id unique per company, erased/merged/archived never matched, ads queue only for consented accounts, 3 MB limit only on the upload route.
- CFO report: frozen copies (no UPDATE grant), formula-safe CSV, audits.
- RLS, tenant_id and minimal grants on every new table; EN/AR/HI complete.

Residual notes: offline matching hashes every contact per upload (full scan); the CFO report loads every lead email when Finance is linked; relative-lift interval ignores holdout-rate uncertainty.

## Fix round 1 (12 Dec 2026, branch fix/M28-review)

All 12 issues fixed, each with a test (working decisions WD-400 to WD-407 updated):
1. Offline sales check the person's latest profiling consent (PROFILING_GIVEN); without it the row is kept as `no_consent` (counted in the upload's totals only, no timeline event, not queued for ads, not tried again by Match again); `no_consent` count on offline_uploads, the API (`noConsent`) and the Offline sales table (EN/AR/HI); migration 1773150000700 (offline.test: a person who gave then withdrew consent → noConsent 1, no purchase event).
2. Opportunities return `contactName` and `leadTitle` (and the add-from-lead options' names) only with contacts:view (opportunities.test: the Viewer sees null, never "Meera"; the Owner sees both).
3. Payback no longer depends on the range: CAC ÷ (margin × won amount per new customer ÷ 12); without a margin it is on revenue and labelled (costs.test: 90 vs 365-day economics give the same 5.0 months; the same sales through a 10-day and a 40-day range give the same 4.0 months).
4. Costs tab: rows by channel, by ad platform and by ad campaign; the spend source of each row (ad sync / entered); "–" with its reason (no spend / leads / customers / revenue); a brand filter (API, CSV, UI). First purchases as customers and revenue on the default attribution model are recorded as narrowed in WD-405 and the story AC (costs.test, measure.test).
5. CFO revenue without WHIN-Finance = won deals + purchases less refunds (offline uploads included) in the company currency; a purchase of the same amount by the deal's person within 30 days of the close is the same sale, counted once (WD-407); shown in parts in the UI and CSV (cfo.test).
6. Finance invoices: pages come in change order (not by date), so paging cannot stop early; after 20 pages with more left the CFO report (and the lead ROI report) says `finance_partial` (shown, EN/AR/HI) (cfo.test with a stubbed endless Finance link: 20 pages read, note set).
7. The simulator returns and shows, for the typed plan and the best split, the change vs the current split and the return per 1 spent, each with a 90% interval from paired posterior draws (mmm-rules compare(); mmm-rules.test, simulator.test, measure.test).
8. MMM weekly revenue and audience-lift revenue are net of purchase_refunded (mmm.test: 5,000 bought − 1,200 refunded = 3,800 in the week; lift.test: revenue per person net of a 400 refund, converters unchanged).
9. MMM Run now needs analytics:view + budget:view only (route and service); 409 when busy kept (mmm.test: the Viewer gets mmm_run_busy, not 403; canRun true).
10. Erasure sets the person's offline_conversions rows to status `erased` with no contact and no email/phone hash, and clears waiting rows with the hash of their email, phone or WhatsApp; the order still counts once (offline.test: erasure through the privacy request).
11. WD-401 corrected (1 varying channel; grid chosen by in-sample fit; intervals cover effect sizes only) and the Mix model page says the ranges leave out carry-over and saturation uncertainty (EN/AR/HI; measure.test).
12. Data-driven readiness does not count the no-campaign / no-touchpoint placeholders (markov-rules.test; data-driven.test: one real campaign + leads with none → keys 1 of 2).

Hand-test guide updated (2.8, 4.8, 5.1–5.5, 6.x consent and erasure, 7.1, 8.2).

Tests (database whinmkt_a on 127.0.0.1:5434): pnpm test all passed — API 2127/2127 (230 files), web 842/842, whin-ui 221, cdp-sdk 18, connector-sdk 8; API tsc -p tsconfig.check.json, api build and web tsc --noEmit clean.

Residual: payback takes a won amount as 12 months of revenue (one-off deals; repeat purchases are not added); a lead can count for more than one ad campaign mapped to the same campaign; the same-sale rule (same person, same amount, within 30 days) is a heuristic; finance_partial on the lead ROI report has no test of its own (shares the CFO approach); no_consent rows are not re-tried when consent is given later; the new UI parts were not hand-tested in a browser.
