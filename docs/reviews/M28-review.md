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
| 1 | M28-06 | Major | Offline conversions ignore profiling consent (offline.service.ts:140-153, 207-213): withdrawn-consent people get a purchase event; no 'no consent' count (probe: matched:1, event written) | | Open |
| 2 | M28-04 | Major | Opportunity contact names and lead titles shown without contacts:view (opportunities.service.ts:84-106, 131-147); Viewer saw 'Probe Secretname' | | Open |
| 3 | M28-05/07 | Minor | Payback depends on the date range length (costs.service.ts:107-110): same economics give 0.99 months for 90 days and 4.0 for 365; feeds the CFO headline | | Open |
| 4 | M28-05 | Minor | Costs tab narrower than AC: no per-platform/per-campaign rows, no source tag, no reason for '–', customers = won leads only on own channel, no brand filter | | Open |
| 5 | M28-07 | Minor | CFO fallback revenue is won deals only (cfo.service.ts:116-118); AC says won deals and purchases incl. offline | | Open |
| 6 | M28-07 | Minor | Finance invoices capped at 20×100 from the oldest (cfo.service.ts:58-69): >2,000 invoices silently understates revenue | | Open |
| 7 | M28-08 | Minor | Simulator gives no 90% interval for change vs current split and ROI (simulator.service.ts:120-138) | | Open |
| 8 | M28-02/03 | Minor | MMM weekly revenue and audience-lift revenue ignore purchase_refunded (mmm.service.ts:248-253, lift.service.ts:307-310) | | Open |
| 9 | M28-02 | Minor | MMM 'Run now' also needs plan:edit (mmm.service.ts:155-157); AC/WD-401 say analytics:view + budget:view | | Open |
| 10 | M28-06 | Minor | Erasure leaves attribution.offline_conversions email/phone hashes and contact_id | | Open |
| 11 | M28-02 | Nit | WD-401 vs code (1 vs 2 varying channels; RSS not marginal likelihood); draws clipped at 0 and fixed adstock/saturation narrow intervals | | Open |
| 12 | M28-01 | Nit | NO_CAMPAIGN sentinel counts towards the '2 campaigns' readiness rule (analytics.service.ts:263-268) | | Open |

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
