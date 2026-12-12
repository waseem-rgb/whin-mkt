# M26 · Personalisation engine — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-12 |
| Commit | 28cebf0 |
| Hand-test guide | [docs/testing/M26-personalisation.md](../../docs/testing/M26-personalisation.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M26-01 | Per-person content blocks at send and open time | Done |
| M26-02 | Next-best-offer with a contextual bandit | Done |
| M26-03 | Recommendations: collaborative filtering, item embeddings, margin and stock rules | Done |
| M26-04 | Website and app personalisation: banners, product sort, pop-ups | Done |
| M26-05 | Smallest discount that still converts (uplift and holdout) | Done |
| M26-06 | Live email content: countdown, stock and weather at open time | Done |
| M26-07 | Decisions under 100 ms; uplift against control shown | Done |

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
| 1 | M26-05/02 | Major | The ladder and the bandit count decisions, not people, and one purchase converts every decision in the 7-day window: one person refreshing a page or getting 3 emails inflates the 30-per-level minimum, the rates, the chosen level and the posteriors. (ladders.service.ts:193, offers.service.ts:235) | | Open |
| 2 | M26-06 | Major | The live-picture token is not per message (WD-356 and the AC): it signs only tenant, item, contact and language, has no expiry, and its body exposes the contact UUID in every email. (live-rules.ts:22, live.service.ts:225) | | Open |
| 3 | M26-04 | Minor | Erasure does not delete personal.popup_given rows; there is no erasure test for the M26 tables. (privacy/requests.service.ts:793) | | Open |
| 4 | M26-06 | Minor | GET /v1/public/live/:file has no rate limit; each hit is a transaction, a hot-row open counter and a PNG render. (personal.controller.ts:349, live.service.ts:236) | | Open |
| 5 | M26-01..07 | Minor | Every SDK call writes a decisions row (also anonymous); there is no retention, and the Results overview scans all decisions. (decisions.service.ts, blocks/page services, results.service.ts) | | Open |
| 6 | M26-03 | Minor | The recommendations params can pass the 600k CHECK with a realistic catalogue, so the fit throws instead of refusing. (migration 1773000000200:52, reco-rules.ts:71-96) | | Open |
| 7 | M26-05 | Nit | The ladder query pools holdout ('control') into the 0% cell, contrary to its comment and WD-355. (ladders.service.ts:188,194) | | Open |
| 8 | M26-02 | Nit | The bandit prior includes this context's own data, which is then added again (counted twice). (bandit-rules.ts:28-33) | | Open |
| 9 | M26-01 | Nit | Journey emails and lead auto-replies silently get fallbacks for personal variables; nothing tells the user. (journey-actions.ts:504, lead-auto-reply.service.ts:297) | | Open |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Review summary (fresh reviewer, 12 Dec 2026, main 7d0de46)

2 major, 4 minor, 3 nit.

Checked and passed:
- Public endpoints use brand write keys with per-IP and per-company limits; they resolve people only from hashed anonymous or device ids, return no bands or reasons, and require the source's brand.
- Profiling consent is checked on every decision path.
- Control groups use a stable hash and are excluded from the bandit history.
- Uplift uses the first measured decision per person, a Wald 95% interval and minimums, and says "proven" only when the lower bound is above 0.
- The ladder rule is correct.
- Recommendations exclude bought, out-of-stock and inactive items; practice values are refused in production.
- Pop-ups go through the guard and the Governor.
- Personal values are filled only for passed recipients and are escaped.
- Token MACs are compared on the written characters.
- RLS and minimal grants are on all 9 tables; permissions and audit are in place; EN/AR/HI text is complete.

Tests: personal API 33/33 (including speed), web 17, cdp-sdk 18.

Residual:
- The pop-up check-then-insert is not atomic.
- Model caches last 1 minute.
- Merged contacts' decisions are not re-pointed.
- The reco fit reads at most 500k rows.
- The load kit and RTL screens were not checked.
