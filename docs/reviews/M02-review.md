# M02 · AI core — module review

Result: Passed

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-01 |
| Commit | c513802 |
| Hand-test guide | [docs/testing/M02-ai-core.md](../../docs/testing/M02-ai-core.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M02-01 | AI gateway | Done |
| M02-02 | WHIN AI copilot panel | Done |
| M02-03 | AI suggestion chip | Done |
| M02-04 | Agent runtime and tools | Done |
| M02-05 | Guardrails and autonomy settings | Done |
| M02-06 | Brand voice and knowledge | Done |
| M02-07 | AI evaluation suite | Done |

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
| 1 | M02-02/04 | Blocker | MF-1 Run log showed others' copilot runs and other brands' runs; answers stored unmasked | fix/M02-system-test | Fixed |
| 2 | M02-03/05 | Blocker | MF-2 Tag chip ignored Audience agent off; every AI feature now goes through AgentsService.ensureFeature (on/off + per-person limit) | fix/M02-system-test | Fixed |
| 3 | M02-04 | Minor | CW-1 Instruction-like flag never stored (now ai.run_steps.flags) | fix/M02-system-test | Fixed |
| 4 | M02-04 | Major | CW-2 Daily caps overrun by parallel runs (agent row locked, step reserved in the same transaction) | fix/M02-system-test | Fixed |
| 5 | M02-01 | Major | CW-3 Budget overshoot (reservation), no limits on preview/draft/chip, failed attempts metered at 0 | fix/M02-system-test | Fixed |
| 6 | M02-01 | Major | CW-4 Redaction gaps (Arabic-Indic/Devanagari digits, 971/00971/0091, brackets, dots, (0), IDN emails, typed names, staff name) | fix/M02-system-test | Fixed |
| 7 | M02-06 | Minor | CW-5 Brand voice/catalogue outside the data frame and unredacted | fix/M02-system-test | Fixed |
| 8 | M02-04 | Major | CW-6 Approval did not re-check agent on/off and caps (now re-checked; audit + step + decision in one transaction; tool write documented in KNOWN_GAPS) | fix/M02-system-test | Fixed |
| 9 | M02-03 | Major | CW-7 GET /ai/suggestions ignored the contact's brand scope | fix/M02-system-test | Fixed |
| 10 | M02-07 | Minor | CW-8 eval:live spends the sample company's budget (documented; runs tagged eval, left out of the usage card) | fix/M02-system-test | Fixed |
| 11 | M01-07 | Minor | CW-9 lastCheckedDraft rebuilt from the masked log copy | fix/M02-system-test | Fixed |
| 12 | M02-02 | Minor | CW-10 Copilot rate-limit map never pruned (moved to identity.rate_limits) | fix/M02-system-test | Fixed |
| 13 | M02-06 | Major | Eval rw-ar-sms: rewrite dropped the 7726 opt-out (pack line re-added deterministically, confidence ≤ 0.60) | fix/M02-system-test | Fixed |
| 14 | M02-02 | Major | Eval cop-en-count: count question hit the step limit (contacts.count tool, answer-after-one-result instruction, last-turn nudge) | fix/M02-system-test | Fixed |
| 15 | M02-02 | Major | Eval cop-en-sms-night / cop-ar-sms: no Country packs button (added by the server) | fix/M02-system-test | Fixed |
| 16 | M01-07 | Minor | Eval aud-en-hindi-wa: explanation in Hindi on an English screen (instruction + script check, falls back to our own words) | fix/M02-system-test | Fixed |
| 17 | M02-06 | Major | Live eval: UAE AI rewrites could lack a usable opt-out (no 7726) and keep unproven claims | fix/M02-opt-out-* (3 rounds) | Fixed — live eval 100 % (docs/reviews/ai-eval-2026-12-01-cerebras.md) |
| 18 | M01-03 | Major | Consent time used the app server clock; the DB refused it when clocks differed (Docker 15 min behind) | fix/clock-skew | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
