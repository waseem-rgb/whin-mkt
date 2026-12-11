# M20 · Real channels and Send Governor — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-11 |
| Commit | a7b4009 |
| Hand-test guide | [docs/testing/M20-real-channels.md](../../docs/testing/M20-real-channels.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M20-01 | Live email: Resend, SES and SendGrid behind the Owner's live-sending switch | Done |
| M20-02 | WhatsApp live: Meta Cloud API, Gupshup and MSG91, with template approval sync | Done |
| M20-03 | India SMS with DLT (MSG91, Gupshup) and UAE sender IDs | Done |
| M20-04 | App push: FCM and APNs beside web push, tokens from the M21 SDKs | Done |
| M20-05 | RCS business messages | Done |
| M20-06 | In-app messages through the SDKs | Done |
| M20-07 | Social publishing: live adapters for Meta, LinkedIn, TikTok and YouTube | Done |
| M20-08 | Paid ads: live adapters for Meta, Google Ads (with YouTube), LinkedIn and TikTok | Done |
| M20-09 | Voice calls and IVR (Exotel, Twilio) | Done |
| M20-10 | Direct mail through a print API | Done |
| M20-11 | Send Governor: one frequency cap across all channels, the customer's time zone, consent and dedup | Done |
| M20-12 | Channel fallback (WhatsApp → SMS and more) | Done |
| M20-13 | Throughput: 1 million messages an hour through the Governor | Done |
| M20-14 | Deliverability: dedicated IP, warm-up plan, reputation monitoring | Done |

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
