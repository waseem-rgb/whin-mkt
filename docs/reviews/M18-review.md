# M18 · Lead engine — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-10 |
| Commit | f20c6ff |
| Hand-test guide | [docs/testing/M18-lead-engine.md](../../docs/testing/M18-lead-engine.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M18-01 | Business finder: Google Maps search | Done |
| M18-02 | Prospects: one-to-one outreach and conversion to a lead | Done |
| M18-03 | Source passport for every lead source | Done |
| M18-04 | Proof queue: no proof means no marketing | Done |
| M18-05 | Add a lead by hand | Done |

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
| 1 | | | | | |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

---

## Round 1: fresh hands-on review (10 Dec 2026)

**Verdict:** not ready to close. There are 2 Blockers and 3 Majors.
- **What held:**
  - Permissions, Agency brand scoping and cross-company isolation held in every API check.
  - The webhook and CSV paths hold consent claims as WD-233 says.
  - The proof queue's add-proof and dismiss work and are audited.
  - Prospects cannot reach segments, sends or journeys.
  - EN, AR (RTL) and HI screens were clean at 1440 and 390.
- **Blockers:** both are ways around what a person told us.
  - A hand-recorded consent is dated "now", so it overrides a later unsubscribe.
  - "Do not contact" on a prospect is lost when the prospect is removed and saved again.

| ID | Sev | Story | Issue | Fix |
|---|---|---|---|---|
| M18-R1 | Blocker | M18-05, M18-02 | A manual lead or prospect convert records the ledger entry at *now*, not at "when they agreed". So an older consent overrides a withdrawal made in between, and the ledger time is wrong. | Record at `consentAt`; refuse when the person withdrew after that date |
| M18-R2 | Blocker | M18-02 | Removing a Do-not-contact prospect and saving the place again makes it New again; the call log is deleted. | Do-not-contact prospects cannot be removed |
| M18-R3 | Major | M18-04 | Add proof accepts channels that were never claimed, and dates like 1990. | Channels limited to those claimed (any channel only when none were stated); date no older than 2 years |
| M18-R4 | Major | M18-04 | Add proof after the person withdrew says "proved" and sets the lead basis to consent, while the ledger says withdrawn. | Refuse when withdrawn after the claimed date |
| M18-R5 | Major | M18-02 | Converting a prospect sends the automatic reply, and assigns by the rules instead of the prospect's owner. | No automatic reply; the prospect's owner becomes the lead owner |
| M18-R6 | Minor | M18-02 | An invite answer held for email confirmation (WD-89) never converts the prospect after it is confirmed. | Deferred |
| M18-R7 | Minor | M18-02 | An invite link can be used many times and never expires. | Fixed: only the first use converts; later uses are ordinary form answers |
| M18-R8 | Minor | M18-02 | When Google details can't be read, a call is logged without the register tick. | Fixed: fails closed when the pack has a register |
| M18-R9 | Minor | M18-01 | An Agency user sees `savedId` for another brand's prospect. | Deferred |
| M18-R10 | Minor | M18-03 | Re-saving a passport unchanged writes no audit entry. | Fixed: who and when reviewed are in the audit entry |
| M18-R11 | Minor | M18-03 | A passport covers a source kind, not each source. | Screen says so; per-source passports deferred |
| M18-R12 | Minor | M18-04 | On mobile, Proof needed cards hide the channels, the reason and the date. | Fixed |
| M18-R13 | Minor | M18-02/05 | Staff-recorded consents have no `recorded_by` in the ledger. | Fixed for the ledger; the audit actor is deferred |
| M18-R14 | Minor | M18-02 | A consent date older than 30 days gets a generic error. | Fixed: a specific message |
| M18-R15 | Minor | M18-02 | A Do-not-contact prospect's phone is still a call link. | Fixed: plain text |

Reviewer's scripts and screenshots: scratchpad `review-m18/` (not kept in git). The test data uses `*.rev18@example.test` emails, in the local database only.
