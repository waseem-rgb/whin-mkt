# M06 · Email marketing — module review

Result: Passed

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-02 |
| Commit | a632c40 |
| Hand-test guide | [docs/testing/M06-email-marketing.md](../../docs/testing/M06-email-marketing.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M06-01 | Sending domain and deliverability setup | Done |
| M06-02 | Drag-and-drop email builder | Done |
| M06-03 | Send and schedule email | Done |
| M06-04 | Bounces, complaints and unsubscribes | Done |
| M06-05 | Email reports | Done |
| M06-06 | Third-party email providers (bring your own) | Done |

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
| MF-1 | M06-03/04 | Major | Soft-bounce retry ignored the campaign's state and the email's age (a paused campaign's email went out again weeks later). The dispatcher re-checks the campaign for every send at every run and holds (never fails) people of a campaign that is not Scheduled/Running; a soft bounce is retried only while the first send is under 24 h old (`SOFT_BOUNCE_RETRY_WINDOW_HOURS`, new `first_sent_at` column), later it is only recorded. WD-39 updated; both cases in `sends.test.ts`. | `m06/fix-round1` | Fixed |
| CW-1 | M06-03 | Minor | Provider 429 failed the recipient for good. Now requeued after a 60 s back-off (`THROTTLE_BACKOFF_SECONDS`, the try not counted) and the brand's run stops for that tick; tested. | `m06/fix-round1` | Fixed |
| CW-2 | M06-04 | Minor | A sent email whose retry was cancelled by a suppression became Not sent, so the report's Sent dropped. The row stays **sent** (reason "retry cancelled" + the gate's reason); tested with the report. | `m06/fix-round1` | Fixed |
| CW-3 | M06-03 | Minor | Test isolation: `sends.test.ts` left a "No Kit" brand that `roles-permissions.test.ts` saw; `privacy.test.ts` used the name "Back", redacted in content drafts. The temporary brand and its rows are removed after the test; privacy test uses non-word names. Full API suite run twice. | `m06/fix-round1` | Fixed |
| CW-4 | M06-02/03 | Minor | Plain-text footer said "Unsubscribe: Unsubscribe:". Plain text uses the same "words before the placeholder" rule as the HTML footer; tested. | `m06/fix-round1` | Fixed |
| CW-5 | M06-04 | Minor | Agency adding an address suppressed company-wide or for another brand got 409, revealing it. Now a neutral "added" for his brand (nothing changes); his own brand's rows still answer 409; tested. | `m06/fix-round1` | Fixed |
| CW-6 | M06-04 | Minor | Suppression export audit kept the search text (could hold an address). Only `search: true/false` and the reason/brand/state choices are kept; tested. | `m06/fix-round1` | Fixed |
| CW-7 | M06-01 | Minor | SMTP domains "verify" on any existing SPF/DKIM/DMARC; no ownership token. Not built (harmless with the mock DNS); KNOWN_GAPS row targets before live SMTP. | `m06/fix-round1` | Known gap |
| CW-8 | M06-03 | Minor | A send waiting for its campaign showed no notice. The send page shows "Waiting for the campaign" (EN/AR/HI) from the API's `waitingForCampaign`. | `m06/fix-round1` | Fixed |
| CW-9 | M06-06 | Minor | Headers `X-Whin-Whin_message_id` (double prefix). Now `X-Whin-Message-Id` / `X-Whin-Send-Id` (SMTP, mock and Brevo); tested. | `m06/fix-round1` | Fixed |
| CW-10 | M06-02 | Minor | Builder Name box cut an English name in Arabic. Input has `dir="auto"`. | `m06/fix-round1` | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.
