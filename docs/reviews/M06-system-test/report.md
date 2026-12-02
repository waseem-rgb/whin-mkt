# M06 system test — Email marketing

Independent reviewer, copy C on main d73d4b0 (branch m06/system-test), 3 Dec 2026. Fresh seed (`pnpm db:reset` on `whinmkt_c`); guide steps run over HTTP with real sessions (password + Mailpit code) as Priya, Kavya, Arjun, Rohan, Sam (switched to Lotus Retail) and Layla; delivered mails and headers read through Mailpit's API; hand-signed provider webhooks (generic `Whinora-Signature`) for forgery/replay; DB checks as `whinmkt_app`; 67 Playwright screens (EN/AR/HI at 1440/390, EN/AR 834 dark, Viewer at 1440) in `screens/m06-review/`. No real provider, DNS or AI calls (mock provider, `.example` names, AI_PROVIDER=fake).

## MUST-FIX
1. **A soft-bounce retry ignores the campaign's state and the email's age: a paused campaign's email is sent again, weeks later.** `events.service.ts:247-256` requeues any `sent` message on a soft bounce (and flips a finished send back to `sending`) with no limit on how old the message is, and `send-dispatcher.ts:141-170` (`sendForBrand`) never re-checks `campaignReady` — it is checked only in `start()` (`:96-100`). Repro: Priya pauses **Diwali offer** (`POST /v1/campaigns/ca40…0001/status {action:"pause"}` → paused); a signed soft-bounce event for `rahul.chatterjee@example.in` with `messageId: seed-diwali-8@mock-esp.whin-mkt.example` (sent 8 Nov) → the row goes back to `queued`, the send to **Sending**; when due, the dispatcher sends it (attempts 2, `sent_at` 3 Dec) while the campaign is still **Paused** — a second copy lands in Mailpit 25 days after the send. Breaks WD-39 ("a send in a campaign needs the campaign Scheduled or Running") and the retry rule's intent (15 then 60 minutes). The same gap lets a paused or re-submitted campaign keep sending its queued send-time-optimised recipients for up to 24 h. Fix: in `sendForBrand` call `campaignReady` per send and skip (hold, do not fail) sends whose campaign is not Scheduled/Running; in `applyEvent` only requeue a soft bounce when the message was sent recently (e.g. within 24 h of the first `sent_at`), otherwise just record `soft_bounced`; add both cases to `sends.test.ts`.

## CAN-WAIT
1. **Provider throttling (429) loses recipients.** `sends.service.ts:577` maps 429 to `provider_throttled`, and the dispatcher marks the row `failed` for good (`send-dispatcher.ts:227-230`) and keeps sending the rest of the batch and the next batches at full rate. A 429 means the email was not sent, so it is safe to retry. Before the first live provider: requeue the row with a back-off (attempts unchanged) and stop the brand's run for this tick.
2. A message that went out, soft-bounced and was suppressed before its retry ends as `skipped / email_suppressed`; the report's **Sent** then drops (Hand test: 8 → 7) while the bounce still counts against it. Keep `status = 'sent'` (only the retry is cancelled) when the row has a `sent_at`.
3. `pnpm test` (one full run): web/whin-ui/workflow green; API **5 failed / 718 passed**. `roles-permissions.test.ts` sees the temporary brand "No Kit …" made by `email/sends.test.ts:200-246` while it runs, and `content-draft.test.ts` (4 failures) redacts the word "back" because `privacy.test.ts:508` creates a contact named "Back". Both files pass alone. Make the sends test use a fixed archived brand (or not create one) and the privacy test a non-word name.
4. The plain-text part of block emails repeats the label: "…offers. Unsubscribe: Unsubscribe: http://…" (`email-blocks.ts` `renderPlain`, footer case, adds `words.unsubscribe:` even when the kit's line already ends with "Unsubscribe:"). Use the same "words before the placeholder" rule as `footerLine`.
5. Agency members learn that an address is suppressed for another brand: Sam adding `hand.test@example.in` (a company-wide row he cannot see) gets 409 `suppression_exists`. Answer as added for his brand (no-op) or with a neutral message.
6. The suppression export's audit entry keeps the raw filters including the search text (`filters: {"q":"…"}`, `suppressions.service.ts:181`); a search by full address puts the address in the audit log. Store only whether a search was used.
7. SMTP set-ups "verify" any domain that already publishes SPF/DKIM/DMARC (checks are `txt_starts v=spf1 / v=DKIM1 / v=DMARC1`), and a company may add another company's domain (uniqueness is per company). Harmless locally (mock DNS zone per company). Before live SMTP, require an ownership token (TXT `whin-verify=<random>`) as Brevo's set-up does.
8. A send whose campaign is not ready stays **Scheduled** forever with no notice (`start()` returns silently). Show "Waiting for the campaign" on the send page or in the Inbox.
9. Sent emails carry `X-Whin-Whin_message_id` / `X-Whin-Whin_send_id` (double prefix: `smtp.ts:19` adds `X-Whin-` to keys that already start with `whin_`).
10. The builder's **Name** box in Arabic shows the start of an English name cut off ("estive gift guide…"); give the input `dir="auto"`.

## Guide step fixes
- Before you start: for copy C the app is http://localhost:3230 (API :4230); Mailpit 8026 is shared by every copy, so other copies' sign-in codes and test emails appear there too (search by recipient).
- M06-06 #11: after the spam complaint in #9 Aarav is **Objected**; the unsubscribe event adds no **Withdrawn** entry (objected is kept as the stronger state, by design). Say "his consent stays Objected", or use another address for #11.
- M06-05 #12: with the store link typed in M06-03 #4 the click lands on `https://lotus-home.example/winter?wmc=…`, not `https://lotusretail.example/winter…`; the button points at `http://localhost:<web port>/r/…` (3200 main, 3230 copy C).
- M06-04 #12: say that after the 3rd soft bounce the recipient shows **Bounced** (not Waiting), and "Not sent – On the suppression list" once its retry time comes (see CAN-WAIT 2).
- M06-03 #6: the [TEST] email's plain-text part shows "Unsubscribe: Unsubscribe:" (CAN-WAIT 4); the step can pass, but note it.

## Verified working
**Webhooks:** a valid signed event → 200; the same event id again → `duplicates:1`, no change; signature 10 min old or 10 min in the future → 401 `webhook_signature_expired`; wrong `v1`, no header, a signature over another body, the Lotus secret on Desert Bloom's config, an unknown config id → 401; non-UUID path → 403. Mock hard bounce/complaint/unsubscribe → suppression (first reason kept, then `already_suppressed`); complaint → consent **objected** (`email_provider`); unsubscribe → withdrawn; 3 soft bounces in 30 days → `soft_bounce_repeated`; first soft bounce → queued +15 min. SendGrid/Mailgun/SES/Brevo verification reviewed in code (timing-safe compare, time tolerance, SNS certificate URL pinned to `sns.<region>.amazonaws.com`, topic ARN checked).

**One-click unsubscribe:** every real email has `List-Unsubscribe <…/eu/<token>>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. GET only shows the confirm page (masked `a***@example.in`, brand name); POST on the web address → 200, address suppressed (`one_click`), consent **withdrawn** (`list_unsubscribe`), recipient outcome `unsubscribed`. Changed MAC, Desert Bloom tenant swapped into a Lotus token, junk token → 404.

**Click redirect:** `/r/<token>` → 302 to the recorded https link plus `wmc=` only; extra `?url=` / `next=` parameters ignored; tampered token and `//evil` path → "link not valid". Token is an HMAC over tenant, message and link, and the link must belong to the message's send; `trackableLinks` skips WHIN-MKT's own links and escaped text.

**Builder:** preview and save refuse `javascript:`, `data:`, quote-breaking and `user:pw@` URLs in text links, buttons, image href/URL, product URL and social URL; unknown block types, unknown networks, columns inside columns and a footer inside columns refused; colour `red;background:url(…)` refused; prices `1e3` and `-5.00` and currency `BTC` refused. `<script>` and `<img onerror>` in text, alt text, product name, button label, subject and preheader come out escaped. A document without a footer gets the brand footer (address + Unsubscribe) back.

**Sending gate:** unverified domain with sandbox off → schedule 409 `email_send_blocked`, test send refused; sandbox → only team members (Layla, another company's owner, is not "team"); suppressed address skipped at send time with the reason; contact without consent left out (audience 10 → will send 8: 1 no consent, 1 suppressed). Draft, awaiting-approval, missing-version and other-company templates refused on create and patch. `http://` store link refused; past time, more than 90 days ahead, bad time zone refused. Schedule → cancel → Draft. Send now → 8 sent, 1 skipped, Sent = Will receive. Approval and footer address re-checked at every dispatch.

**Dispatcher** (code reviewed; one run per process): claim is `FOR UPDATE SKIP LOCKED` in a materialised CTE; start is `FOR UPDATE` + `ON CONFLICT (send, email)`; interrupted rows are failed and never resent.

**Isolation:** 24 by-id calls from Desert Bloom → 404 (channel, domains, simulate, check-send, test-send, events; send get/patch/messages/test/schedule/cancel/report/export/simulate; suppression lift; template-test). Layla's send with a Lotus template or segment → invalid_choice; her suppression list and reports are empty.

**Agency** (Sam in Lotus Retail): only Lotus Home's channel, sends and suppressions; Lotus Kids channel and check-send → 404; adding a suppression needs one of his brands; no lift, no export, no keys.

**Viewer:** every write → 403; addresses masked in recipients, events, suppressions and the team list; no search.

**Lift:** Marketer 403; reason under 5 characters → 400; complaint needs `confirmComplaint`; lifted row kept with who and why, audited, consent unchanged.

**CSV:** suppression and report exports neutralise `=`, `+`, `-`, `@`; the Marketer's recipients CSV is masked; exports audited without addresses.

**Reports:** Diwali figures match the guide (8 · 80.0 %, 5 · 62.5 %, 3 · 37.5 %, click-to-open 60.0 %, 7 · 87.5 % with machine opens, links 2/3, 1/1, 1/1, INR 7,148.50, 893.56 per delivered, 3 orders). Revenue kept per currency in BigInt ten-thousandths; `sales.orders.amount >= 0`, ISO currency checks. Simulate engagement idempotent; Marketer 403.

**Database:** RLS enabled and forced on all 9 `email.*` tables and `sales.orders`; app role has no DELETE; `provider_events`, `link_clicks`, `send_links`, `suppressions` append-only except `send_message_id` and the four lift columns.

**Audit:** domain create/check/update; provider rotate/send/receive; send create/schedule/send/cancel/export; suppression create/lift/export.

**Domains:** invalid name and duplicate refused; Lotus Kids: Check now → Add to mock DNS → Verified, warm-up day 1.

**UI:** no sideways scroll on Channels, Suppressions, Builder, Sends, Send, New send, Reports, Report and the unsubscribe page in EN/AR/HI at 1440/390 and 834 dark; Arabic pages `dir=rtl`; report chart runs from the right; amounts keep `INR` and Latin digits; Viewer screens read-only with masked addresses; in AR/HI only data names stay English.

WD-37…WD-40 are sensible and conservative; MUST-FIX 1 breaks WD-39 as written. The KNOWN_GAPS M06 rows match what was seen.
