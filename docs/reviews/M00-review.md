# M00 · Foundation and app shell — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | System test 1 Dec 2026: R1 security & isolation, R3 screens & guide (fresh reviewers); reports in the lead's scratchpad |
| Started | 2026-12-01 |
| Commit | 4aabb29 |
| Hand-test guide | [docs/testing/M00-foundation-and-app-shell.md](../../docs/testing/M00-foundation-and-app-shell.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M00-01 | Repository, local environment and build tracker | Done |
| M00-02 | Production stack decision and project skeleton | Done |
| M00-03 | WHIN app shell | Done |
| M00-04 | Company, brand and user sign-in | Done |
| M00-05 | Roles and permissions | Done |
| M00-06 | Languages: English, Arabic, Hindi | Done |
| M00-07 | Country-pack engine | Done |
| M00-08 | Inbox and approvals | Done |
| M00-09 | Audit log | Done |
| M00-10 | Links to WHIN-Finance and WHIN-CRM | Done |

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
| 1 | M00-04 | Major | CSRF guard skipped with /V1 (path case); approve/test/sync reachable by a form post (R1 MF-1) | fix/M00-04-system-test-csrf… | Fixed |
| 2 | M00-08 | Major | Opening an Inbox request you cannot see gives a 500 page (server page calls client-only buttonClass) (R3 1) | | Open |
| 3 | M00-04/06 | Major | Settings → Company in Hindi: hydration error (Intl currency names differ server vs browser) (R3 2) | | Open |
| 4 | M00-03 | Major | No app not-found / error / loading pages; Next's bare English pages show (R3 3) | | Open |
| 5 | M00-04/08/09/10 | Major | Dates in US style; integrations ignores company time zone — need one formatter (en-GB style, company zone) (R3 4) | | Open |
| 6 | M00-09 | Minor | Audit log phone cards tappable only on the title line (R3 5) | | Open |
| 7 | M00-08 | Minor | Inbox row checkbox 20×20 on phones (R3 6) | | Open |
| 8 | Guide | Blocker | Country-pack steps 7.1–7.16 fail (API needs sign-in) (R3 7) | | Open |
| 9 | Guide | Blocker | No fresh-data reset; step 1.15 re-opens the review; 2.10 stops everything mid-guide; section order wrong; ~25 out-of-date steps (R3 8) | | Open |
| 10 | M00-04 | Minor | Session's open company is shared by all tabs; guard falls back to first membership after removal (R1 CW-1) — before M01 | | Open |
| 11 | M00-02 | Minor | /v1 answers lack Cache-Control: no-store; no Content-Security-Policy (R1 CW-2, CW-3) | | Open |
| 12 | M00-10 | Minor | Webhook per-connection limit can be used up by bad signatures; unknown-type events shown with payload to viewers; live URL not normalised (R1 CW-4, CW-5, CW-7) | | Open |
| 13 | M00-04 | Minor | Seed has no production refusal (R1 CW-6) | | Open |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
