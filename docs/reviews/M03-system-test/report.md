# M03 system test — Marketing plan, goals and budget

Independent reviewer, main b73db1f, 2 Dec 2026. ~40 guide steps run for real; 6 live AI calls.

## MUST-FIX
1. **Spend on a removed line vanishes from the breakdowns (M03-02 × M03-04).** `spend.service.ts:239-262` `planTotals`: `byLine` covers only lines of the version in force while plan committed/actual sum every record with the plan id; `untagged()` (531+) lists only `plan_id IS NULL`. Repro: tag 4 entries (1,38,601.60) to a line, remove the line by an approved change request → plan Actual 1,38,601.60 but line/quarter/channel rows sum to 0; entries not in Untagged; pacing ignores them. Fix: a "Spend on removed lines" row counted in byQuarter/byChannel (or count as untagged); `untagged()` also lists entries and Finance items tagged to a slot not in force; warn in `PlansService.update` when removing a line with tagged spend.

## CAN-WAIT
1. Lost update in `pushBudgets` (`finance-spend.service.ts`): row set `synced` by id only — a re-queue during a send is marked Synced but never sent. Fix `WHERE id=$1 AND updated_at=<read>`; "Send budget" (`once()`) reusing a running send leaves newly queued lines for 15 min.
2. Cost-centre code collisions: `spend-rules.ts:31` uses the last 8 hex of plan and line ids; `codeMap` (`spend.service.ts:150`) silently overwrites duplicates. Check uniqueness per company at slot creation (or use full ids).
3. `GET /v1/spend/plans/:id` returns 200 with zeros for another company's or unknown plan id → 404.
4. Switching the spend source churns pacing alerts (resolve/raise, acknowledgements lost).
5. Lock enforced in the app only: the DB role can UPDATE plan_versions/budget_lines/goals of approved or superseded versions → trigger refusing updates.
6. Strategist: benign Arabic notes flagged `instruction_like` on every step (false positive); Arabic draft campaign names in English and a 1-day "New Year Blast".
7. Discard after approval answers 404 — 409 clearer.
8. Spend import stores vendors starting with = + @ as is — ensure every CSV export neutralises them.
9. Comment says the spend source switch is Owner only; managers (integrations:manage) can — fix the comment and guide wording.

## Guide step fixes
- M03-04 #2/#4: Committed INR 1,80,020.00, Actual INR 3,11,730.50, Remaining INR 7,08,249.50, 8 sample entries (Mumbai Print House committed 85,020; Meta WhatsApp 1,15,000).
- M03-04 #1, M03-03 #2: Budget & spend preselects the newest plan — add "choose FY 2026-27 marketing plan".
- M03-03 #1/#6: after changing the key do not click Test (mock accepts any key).
- M03-06 intro: needs spend source "entered in WHIN-MKT".
- Section order: M03-04 before M03-03 — say so or reorder.
- M03-05 #13: run log shows model steps + 3 tool steps + a refused planning.draft step.

## Verified working
Exact numeric(18,4) money and BigInt maths; refusals of bad amounts; lines = total to the paisa; own approval and over-limit refused; every locked-plan PATCH refused; concurrent change requests 200/409; history append-only; notices acknowledge-only; no double counting both directions; Finance tags survive refresh; mirror idempotent; receipts magic bytes, traversal-safe, isolated; import all-or-nothing; budget sync idempotent across link off/on; pacing forecasts and alerts; suggestion → change request only; isolation Lotus/Desert Bloom on every endpoint; roles per matrix; Arabic Strategist draft valid (AED 60,000 exact, approximate seasons); injection in notes refused safely.
