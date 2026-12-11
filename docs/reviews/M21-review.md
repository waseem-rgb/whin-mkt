# M21 · Customer data platform — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-11 |
| Commit | a242f88 |
| Hand-test guide | [docs/testing/M21-customer-data-platform.md](../../docs/testing/M21-customer-data-platform.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M21-01 | Events API with write keys | Done |
| M21-02 | SDKs: JavaScript, iOS, Android, Flutter, React Native | Done |
| M21-03 | Identity graph with explainable probabilistic matching | Done |
| M21-04 | Merge and unmerge, reversible and audited | Done |
| M21-05 | B2B accounts: companies, buying committee, account score | Done |
| M21-06 | Real-time segments | Done |
| M21-07 | AI profile summary | Done |
| M21-08 | Speed tests: lookup, real-time refresh, batch | Done |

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
| 1 | M21-01/03 | Major | Public key + known userId reaches an existing person (ingest.service.ts:160-199): events land on the victim's timeline, the attacker's anonymous id is linked to them, and the caller's own consent flags count; real-time segments and journeys can fire | 97bd371 (fix round 1) | Fixed |
| 2 | M21-04 | Major | Erasure leaves both people's personal data in contacts.merges (survivor_before, merged_before, survivor_after); breaks DPDP/PDPL erasure | a381ed8 (fix round 1) | Fixed |
| 3 | M21-01 | Major | Public key can exhaust the company's Events API quota: limits count requests not events (100 per batch), no per-IP limit, no limit before key lookup; the server key gets 429 too | 97bd371 (fix round 1) | Fixed |
| 4 | M21-07 | Minor | Profile summary number check has its own asciiDigits; misses Persian digits and the Arabic separators; reuse westernDigits | dc47436 (fix round 1) | Fixed |
| 5 | M21-06 | Minor | Real-time join handlers fire on setImmediate before commit, also on rollback, and twice on retry | d87689f (fix round 1) | Fixed |
| 6 | M21-06 | Minor | Real-time segment joins lost after a delivery backlog over 10 minutes (REALTIME_REPLAY_MS) | d87689f (fix round 1) | Fixed |
| 7 | M21-03 | Minor | Merge from Possible matches runs in 3 transactions; a failure leaves the contacts merged, the suggestion open and no audit entry | e1bd602 (fix round 1) | Fixed |
| 8 | M21-07 | Minor | Profile summary can be cached stale: a change between reading the facts and the upsert is overwritten | dc47436 (fix round 1) | Fixed |
| 9 | M21-01 | Minor | Erasure leaves waiting cdp.events keyed by the person's user_id, and anonymous identifiers with that user_hint | 97bd371 (fix round 1) | Fixed |
| 10 | M21-01 | Minor | Data source brand not checked against a brand-limited user's brands | 97bd371 (fix round 1) | Fixed |
| 11 | M21-01 | Nit | onKept is unused; allowed_origins is browser-only (say so in WD-246) | 97bd371 (fix round 1) | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Fresh review, 11 Dec 2026 (reviewer who did not build M21)

Verdict: changes needed. M21 is well built, and the targeted tests pass (cdp, unmerge, realtime: 13 of 13). There are 3 major issues: a public key with a known user id reaches an existing person; erasure leaves personal data in merge records; and a public key can use up the whole company's quota.

Checked and found fine:
- Write keys: 32 random bytes, SHA-256 only, looked up through a SECURITY DEFINER function. One tenant per key; revoking takes effect at once; key changes are audited.
- Public identify by email or phone never matches or creates a contact.
- Body, batch and event size limits. Strict patterns, prototype keys refused, personal-data masking, page path only, all queries parameterised.
- The same-origin exemption covers only the two public CDP routes; signed-in app routes are unchanged.
- Consent rule: withdrawn or objected always wins; Global Privacy Control and Do-Not-Track are respected.
- RLS and minimal grants on every new table. SECURITY DEFINER functions are pinned and revoked from PUBLIC.
- eventlog.from_contact_event is unchanged apart from the two segment events; the down migration restores it.
- Subscribers and loops use the registry and leases.
- Merge and unmerge: rows recorded and moved back, locked, refused after a later merge or erasure; consent never more permissive; audited.
- Profile summary: permissions, brand scope, masking, profiling consent, gateway (region and budget), cache cleared by triggers.
- EN/AR/HI complete; tokens valid; back-nav entries added; every migration has a down step.
