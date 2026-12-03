# M07 · WhatsApp, SMS and push — module review

Result: Passed

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-03 |
| Commit | b5a7d4e |
| Hand-test guide | [docs/testing/M07-whatsapp-sms-and-push.md](../../docs/testing/M07-whatsapp-sms-and-push.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M07-01 | WhatsApp Business connection | Done |
| M07-02 | WhatsApp templates | Done |
| M07-03 | WhatsApp broadcast and cost estimate | Done |
| M07-04 | Shared inbox for replies | Done |
| M07-05 | SMS India (DLT) | Done |
| M07-06 | SMS UAE (TDRA) | Done |
| M07-07 | Push notifications | Done |
| M07-08 | Compliance guard on every send | Done |
| M07-09 | Third-party WhatsApp and SMS providers (bring your own) | Done |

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
| MF-1 | M07-05/06/08 | Major | A broadcast's SMS category was the caller's choice, so a promotional template could go as "transactional" and skip DND/NCPR/DNCR, the promotional window, the UAE AD- sender, the opt-out line and the local-entity rule. The category now comes from the template (new `compliance/template-category.ts`): promotional → promotional / marketing, transactional and service only their own kinds; another category is refused (`invalid_choice`). The guard gets the template's category (`GuardTemplate.category`, filled by broadcasts, WhatsApp `forSend` and SMS DLT replies) and blocks a mismatch (`template_category_mismatch`), so test sends, replies and later journeys are covered. WD-60 new, WD-41/53 updated; India and UAE repros, a tampered broadcast row, a conversation reply and `/compliance/check` tested. | `m07/fix-round1` | Fixed |
| MF-2 | M07-07 | Major | The public push sign-up linked any typed email to an existing contact, added a brand, recorded push consent and wrote no audit entry. Now double opt-in by email (WD-61): the subscription waits in `push.signups` (migration `1767573400000`), a single-use 24-hour link (keyed hash only) goes to the address (Mailpit), and only **Confirm** on `/push-subscribe/confirm/<token>` links or creates the contact, adds the brand with an audit entry (before/after brands), records push consent (source `push_double_opt_in`) and makes the subscription. Tests: the Kavya repro (no brand change, no consent, Agency 404), confirm once, tampered/expired (injected clock)/replaced links refused, brand-add audit, unknown address not created until confirmed. WD-58 updated. | `m07/fix-round1` | Fixed |
| MF-3 | M07-03 | Major | Two broadcasts scheduled at the same moment both passed the campaign budget; Sending broadcasts stopped counting. `schedule` now locks the campaign row (`FOR UPDATE`) and re-checks the budget in the transaction that sets Scheduled (`budgetIn`); the budget counts scheduled **and** sending broadcasts at estimate minus cost already posted. Tested with two concurrent schedules (`Promise.all`: exactly one 200, one `messaging_broadcast_over_budget`) and a Sending broadcast. WD-51 updated. | `m07/fix-round1` | Fixed |
| MF-4 | M07-04/09 | Major | "Send test" sent free-text WhatsApp with a caller-chosen "service" category, skipping consent, quiet hours and the 24-hour window. The window is now enforced in the shared send path (`MessagingSendService`): WhatsApp without a template goes only when the number's last message to the brand is under 24 h old at the injected clock, else blocked `whatsapp_window_closed` (no provider tried); a free-form WhatsApp test may not pick `service` (`invalid_choice`). Tested inside/outside the window and over HTTP. WD-54/41 updated. | `m07/fix-round1` | Fixed |
| CW-1 | M07-08/09 | Minor | Free-typed SMS test sends and pushes keep a sender-chosen category (no template to take it from); no content check for promotional words in non-promotional messages. Not built; KNOWN_GAPS row (WD-60). | `m07/fix-round1` | Known gap |
| CW-2 | M07-07 | Minor | Queued pushes were tried for subscriptions that had stopped. The dispatcher skips them (`subscription_not_active`) and claims only active subscriptions; tested. | `m07/fix-round1` | Fixed |
| CW-3 | M07-04 | Minor | A Viewer saw a known contact as "Unknown number". The API returns `contactHidden`; the page says "Contact (hidden for your role)" (EN/AR/HI); tested. | `m07/fix-round1` | Fixed |
| CW-4 | M07-04 | Minor | Template replies went out with empty offer values. A template reply whose variables the conversation cannot fill is refused (`conversation_template_values_missing`, EN/AR/HI); tested. | `m07/fix-round1` | Fixed |
| CW-5 | M07-03 | Minor | A sent broadcast's "left" figure ignored its own spend. The budget counts every spend entry of the campaign, its own included; tested on the seeded broadcast. | `m07/fix-round1` | Fixed |
| CW-6 | M07-09 | Minor | Single sends charged SMS parts uncapped. `smsParts` caps at 10 parts for broadcasts and single sends (`MAX_SMS_PARTS`); unit-tested. | `m07/fix-round1` | Fixed |
| CW-7 | M07-01/04 | Minor | Meta webhooks are not matched to the set-up's own `phone_number_id` / WABA. Not built; KNOWN_GAPS row (before live Meta calls). | `m07/fix-round1` | Known gap |
| CW-8 | M07-09 | Minor | Changing a provider deleted its rates without warning. Rates are now kept (the audit entry says `ratesKept`); guide steps 5–7 keep their prices; tested. WD-62. | `m07/fix-round1` | Fixed |
| CW-9 | M07-02/08 | Minor | A template Meta re-files as marketing could go without an opt-out button. The guard blocks a marketing template known to have no button (`whatsapp_opt_out_button_required`) in broadcasts, test sends and replies; tested. WD-43 updated. | `m07/fix-round1` | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
