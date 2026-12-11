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
| 1 | M20-12/11 | Major | Fallback gets round the cap: every fallback is sent as the same touch (not counted) even when the first message failed at once (its place released) or was never admitted. Probe: at a cap of 1, a WhatsApp failed and the SMS fallback went out, so the person got 2 marketing messages. (fallback.service.ts:154) | 2bf179d (fix round 1) | Fixed |
| 2 | M20-12/03 | Major | An SMS fallback keeps the WhatsApp category (marketing/utility), so India's NCPR DND scrub and the 10:00–21:00 promotional window never match. Probe: dnd null. (fallback.service.ts:143) | 2bf179d (fix round 1) | Fixed |
| 3 | M20-11 | Major | Journey 'Test with a contact' asks the guard at stage send for push and email, so the Governor counts a message that is never sent (WD-303 says check). (journey-actions.ts:599-645, sending-gate.service.ts:147) | b5392a8 (fix round 1) | Fixed |
| 4 | M20-11 | Minor | Senders admitted without a ref never release the place on failure, live_sending_off or a stop; journey push retries are counted twice. (journey-actions.ts sendPush/sendEmail; lead auto-reply, loyalty, survey, event mail) | b5392a8 (fix round 1) | Fixed |
| 5 | M20-05/09 | Major | Erasure misses RCS and voice rows in channels.messages (reply text, content, script, key presses) and the new contacts.time_zone. (privacy/requests.service.ts:723-724) | f1b1951 (fix round 1) | Fixed |
| 6 | M20-01 | Minor | Live email has no server-wide switch, unlike the other channels; this breaks the 'all four conditions' rule. (email/sends.service.ts:600-608) | bf1f065 (fix round 1) | Fixed |
| 7 | M20-01 | Nit | The pilot start-up check does not refuse CHANNELS_/SOCIAL_/ADS_PROVIDER_LIVE (defence in depth). (config.ts:148) | bf1f065 (fix round 1) | Fixed |
| 8 | M20-12 | Minor | RCS → SMS fallback is always blocked for India: no DLT template, because RCS rows have no template_name. (fallback.service.ts:135-141) | 2bf179d (fix round 1) | Fixed |
| 9 | M20-04 | Nit | Push dedup can drop a device when one person's devices land in two claimed batches (governor_duplicate). (push-dispatcher.ts:126-130) | 6247ddb (fix round 1) | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Review summary (fresh reviewer, 12 Dec 2026, main 3321122)

4 major, 3 minor, 2 nit. No path to real people was found: every channel's live call checks LiveSendingService.allowed(), which is always false in pilot mode.

Checked and passed:
- channels:live is Owner-only, needs the company name typed to turn on, and is audited.
- The ads live path is not wired.
- Governor: locking, the ledger, dedup and marketing-only caps work; quiet hours use the contact's zone, then the country pack's, then the company's; the 35-day purge exists.
- Webhook signatures are checked in constant time with replay protection for RBM, Twilio, Exotel, PostGrid, Gupshup, MSG91, Lob and the practice partners.
- Credentials are sealed; OAuth states are single-use.
- RLS and grants are on the new tables.
- SDK user_id is trusted only for server sources.
- EN/AR/HI text is complete; there are no hard-coded colours or text.

Tests: channels, messaging, push and compliance 235/235 pass; the others pass alone (load flakes only).

Residual: the UI was not hand-tested in a browser; the load test was not rerun.
