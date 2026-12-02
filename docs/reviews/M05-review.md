# M05 · Content and asset library — module review

Result: Passed

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-02 |
| Commit | fc68883 |
| Hand-test guide | [docs/testing/M05-content-and-asset-library.md](../../docs/testing/M05-content-and-asset-library.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M05-01 | Brand kit | Done |
| M05-02 | Asset library | Done |
| M05-03 | Templates | Done |
| M05-04 | Approval workflow for content | Done |
| M05-05 | Content agent drafts | Done |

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
| MF-1 | M05-02 | Major | SVG check bypassed by namespace prefixes, CSS escapes and image-set (WD-33). Namespace-aware XML check added; CSS escapes, image-set, @import and outside url() refused. | `m05/fix-round1` | Fixed |
| MF-2 | M05-04 | Major | Changing an approved template's category skipped approval. Category is locked once a version was approved (409); duplicate instead (WD-35). | `m05/fix-round1` | Fixed |
| MF-3 | M05-01 | Major | Agency could not save or restore a kit with a company-wide logo; Restore dropped it. Existing logo kept; Restore refuses with the slots if a logo is gone (WD-34). | `m05/fix-round1` | Fixed |
| MF-4 | M05-05 | Major | AI draft stored the unredacted brief (names, email, phone). Only the masked brief is stored (WD-36). | `m05/fix-round1` | Fixed |
| CW-1 | M05-04 | Minor | Re-enabling 'Only approved' did not flag scheduled items with unapproved content. Flag list on the setting card and activity rows. | `m05/fix-round1` | Fixed |
| CW-2 | M05-04 | Minor | Link gate ignored A/B tests needing a decision; winner pick not gated. Both gated. | `m05/fix-round1` | Fixed |
| CW-3 | M05-04 | Minor | Sent-back content request stayed open after resubmitting; Inbox wording was campaign wording. Fixed. | `m05/fix-round1` | Fixed |
| CW-4 | M05-05 | Minor | Run log button shown to people who cannot open the run. Hidden unless allowed. | `m05/fix-round1` | Fixed |
| CW-5 | M05-02 | Minor | Decompression bomb reported as unreadable. Size read from the header: 'too large'. | `m05/fix-round1` | Fixed |
| CW-6 | M00 | Minor | Oversized body 413 with a generic message. Proper EN/AR/HI text. | `m05/fix-round1` | Fixed |
| CW-7 | M05-03 | Minor | No wrong-language warning on templates. Warning on save (Hinglish only when the brand voice allows). | `m05/fix-round1` | Fixed |
| CW-8 | M05-01 | Minor | 'System font' untranslated in AR/HI. Translated. | `m05/fix-round1` | Fixed |
| CW-9 | M05-05 | Minor | Dismissed AI drafts could be linked. Refused. | `m05/fix-round1` | Fixed |

System test: [M05-system-test/report.md](M05-system-test/report.md). Guide step fixes applied.

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
