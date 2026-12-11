# M24 · Predictive 2 — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-11 |
| Commit | 3b64290 |
| Hand-test guide | [docs/testing/M24-predictive-2.md](../../docs/testing/M24-predictive-2.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M24-01 | Customer lifetime value (BG/NBD + Gamma-Gamma) | Done |
| M24-02 | Next purchase date, product affinity, discount sensitivity | Done |
| M24-03 | Lookalike audiences from top customers | Done |
| M24-04 | Revenue forecast for campaigns and quarters | Done |
| M24-05 | Best channel per person | Done |
| M24-06 | Plain-language explanations (SHAP-style) | Done |
| M24-07 | Predictions as segment filters and journey conditions; accuracy on holdout | Done |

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
| 1 | M24-06 | Major | Lifetime-value 'Why?' shares pass through money() = max(0, v): negative shares show as 0.00, so shares no longer add up to the difference (probe: shares sum 97.59, difference −1928.60). Hand-test 6.1 cannot pass. (explain.service.ts:58, numeric.ts:117, why-panel.tsx:82) | d8ce8f1 (fix round 1) | Fixed |
| 2 | M24-03 | Major | Lookalike members are never re-checked for profiling consent: after withdrawal and recompute the person stays at rank 1 and in the saved list. Breaks WD-270. (lookalikes.service.ts:149-153; predictive.service.ts runCompany) | 05ec736 (fix round 1) | Fixed |
| 3 | M24-07 | Major | Journey prediction conditions are not gated by scores:view (Agency and ai_agent have journeys:edit only); segments refuse the same; the journey editor does not disable the option. (journey-definition.ts:362-374, journeys.service.ts, journey-editor.tsx:265) | 41580f1 (fix round 1) | Fixed |
| 4 | M24-01 | Major | Math.min(...all purchases) overflows the call stack at about 300k purchases; runCompany runs all models in one transaction, so a mid-size store gets no predictions at all. (clv-rules.ts:200) | d16e7c7 (fix round 1) | Fixed |
| 5 | M24-02 | Major | Affinity saves every product pair in params; 300 products and 2,000 customers give 739k characters against a 200k CHECK, so the insert fails and every model rolls back. (affinity-rules.ts:31-43; migration 1772700000000) | aff0006 (fix round 1) | Fixed |
| 6 | M24-01/02/05 | Minor | companyData loads all purchases unbounded; per-person lists are copied on each row (quadratic); fitting runs inside the transaction holding the advisory lock. (predictive.service.ts:140-192) | 909cffc (fix round 1) | Fixed |
| 7 | M24-04 | Minor | The campaign forecast runs a LATERAL purchase lookup for every recipient of every send in 13 months on each GET, with no cache. (forecast.service.ts:116-138) | 3b16101 (fix round 1) | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Review summary (fresh reviewer, 11 Dec 2026, main 55102e2)

4 major, 3 minor. Issues 1–3 were reproduced through the API; issues 4 and 5 by probes on the model code.

Checked and passed:
- BG/NBD and Gamma-Gamma maths match Fader, Hardie & Lee, with no NaN or Infinity and huge amounts fitting.
- Holdouts fit only on data before the cut-off, with fair baselines.
- Next purchase, discount AUC, affinity, best channel and Holt/Holt-Winters are correct.
- Exact Shapley values add up exactly and are capped at 12 inputs.
- RLS, tenant_id and minimal grants are on all 4 new tables; erasure deletes the prediction rows.
- Profiling consent is applied everywhere except issues 2 and 3.
- Permissions, brand scope and audit are in place.
- EN/AR/HI text is complete.

Tests: API predictive, journey-definition and hub-commerce 69 passed; web 21 passed; type-check clean.

Residual: the screens were not hand-tested in a browser (RTL, 390/834 widths).
