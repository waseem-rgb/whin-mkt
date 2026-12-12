# M27 · Experimentation 2 — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | Fresh reviewer (Claude), did not build M27 |
| Started | 2026-12-12 |
| Commit | 2504335 |
| Hand-test guide | [docs/testing/M27-experimentation-2.md](../../docs/testing/M27-experimentation-2.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M27-01 | Real A/B sends with auto-winner | Done |
| M27-02 | Multivariate, journey, page and offer tests | Done |
| M27-03 | Sequential and Bayesian statistics, sample-size calculator, guardrails | Done |
| M27-04 | Bandit mode | Done |
| M27-05 | Always-on holdout groups | Done |
| M27-06 | AI test ideas | Done |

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
| 1 | M27-05 | Major | Holdout applies only to category 'promotional' (compliance-guard.service.ts:158): WhatsApp 'marketing' and India SMS 'service-explicit' still reach held-out people (probe: 0 of 13 blocked). Use isMarketing() from governor-rules.ts | | Open |
| 2 | M27-04/01 | Major | Picking a winner while a bandit is running leaves waves 2–4 rows 'planned' for ever (banditWaves needs running; queueRest skips people in ab_messages): ~75% of the test group gets nothing (probe: 6 of 8 never sent) | | Open |
| 3 | M27-03 | Minor | Fixed test without a plan shows the enough_people guardrail failed, but decide() still auto-picks a winner on the z-test (e.g. 5 vs 5 people) | | Open |
| 4 | M27-01 | Minor | Links wrapped after merge fields are filled but clicks resolved against the raw variant (ab-delivery.service.ts:440/473/560): merge fields in URLs redirect to the literal text; filled https values shift link numbers | | Open |
| 5 | M27-02/03 | Minor | Page-test exposures counted per view before the per-IP limit (pages-public.service.ts:113/117); arm-page form answers count as conversions without exposures, so x > n, NaN lift, rates > 100% | | Open |
| 6 | M27-03 | Minor | Journey/page/offer fixed tests have no planned end/size so always 'Wait for the planned end'; seq_p not stored (single-look p shown, not WD-382's running minimum) | | Open |
| 7 | M27-05/02 | Minor | Holdout page scans all contacts with sha256 once per period (unbounded periods); summaries() runs 20,000-draw Bayesian sampling for up to 200 tests per request | | Open |
| 8 | M27-03 | Nit | mSPRT tau² is 0.001 in stats-rules.ts:29 but WD-382 says 0.0001 | | Open |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Fresh review, 12 Dec 2026 (reviewer who did not build M27)

Verdict: two major issues (holdout misses WhatsApp marketing and India service-explicit SMS; winner picked during a bandit strands the remaining waves), both confirmed with probes. Six smaller issues.

Tests run: experiments + campaigns A/B API tests (9 files, 69 tests) and web experiments/A-B tests (7 files, 37 tests), all pass. A Python simulation of the sequential stop rule with no real difference gave about 2% false winners (under 5%).

Checked and fine:
- Every A/B message goes through the sending gate or MessagingSendService, so Compliance guard + Send Governor decide per person; quiet hours requeue; provider failures release the Governor slot; 'sending' leftovers are failed, never resent; cancel stops queued/planned; winner only to people not yet sent; push refused for real tests.
- Statistics: fixed z/chi-square, mSPRT with Bonferroni, seeded Bayesian chance-to-be-best and expected loss, delta-method lift interval, sample-size formula, sample-ratio check (p < 0.001) and unsubscribe guardrail, multivariate gatekeeping, bandit probability matching with 10% floor, no p-value for bandits.
- Holdouts: SQL bucket_of matches JS bucketOf; raising the share keeps people in; share change starts a period; 100/10 thresholds; "proven" only when the interval is above zero.
- Signed links: HMAC-SHA256 (128 bits), timing-safe compare, targets only from the variant (no open redirect), first-only opens/clicks.
- AI test ideas send only figures, go through the gateway, suggestions only.
- Erasure unlinks ab_messages and exposures; RLS, tenant_id and minimal grants on new tables; permissions in the API; audit; EN/AR/HI complete.
- Shared-test changes (park-ab-tests, jobs.test, 2020 back-dating) only isolate fixtures.

Residual notes: an offer-test arm ignores the offer's own segment targeting; a person's offer-test exposure stays on the first arm after bandit share changes; the 30 s test cache is per process; journeys, in-app, RCS, voice and post meet only the company-wide holdout (WD-387).
