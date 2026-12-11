# WhatsApp and SMS providers (M07-09) and the Compliance guard (M07-08)

Each brand has, per channel (WhatsApp, SMS), a **sender** (`messaging.channel_settings`), a
**primary** provider set-up and optionally a **failover** (`messaging.provider_configs`), and decimal
**rates** per set-up by country and category (`messaging.provider_rates`). Settings → Channels →
WhatsApp / SMS shows and changes them. Code: `apps/api/src/modules/messaging/` and
`apps/api/src/modules/compliance/`. Rules: WD-41 (guard) and WD-42 (providers, failover).

## Adapters

`providers/types.ts` defines `SmsAdapter` and `WhatsAppAdapter` (which adds template list / create,
media upload and the webhook handshake). An adapter only **builds** requests (`buildSend`,
`buildTest`, …) and **reads** answers and webhooks (`messageIdFrom`, `failureOf`, `verifyWebhook`, `parseWebhook`); it
never calls the network itself. `providers/registry.ts` picks the adapter (`adapterFor(channel, provider)`).

| Channel | Provider | Send | Events in | Signature checked |
| --- | --- | --- | --- | --- |
| WhatsApp | Mock (this computer) | answered in-process | Generic JSON | `Whinora-Signature` HMAC-SHA256 of `t.body` |
| WhatsApp | Meta WhatsApp Cloud API (default) | Graph API `v21.0/<phone number id>/messages` | Meta webhook (`statuses`, `messages`) | `X-Hub-Signature-256` HMAC-SHA256 of the raw body with the app secret; GET handshake with the verify token |
| SMS | Mock (this computer) | answered in-process | Generic JSON | `Whinora-Signature` |
| SMS | Twilio-style | `2010-04-01/Accounts/<sid>/Messages.json` (form body, Basic auth) | Status callback and inbound (form body) | `X-Twilio-Signature` HMAC-SHA1 of URL + sorted parameters with the auth token |
| WhatsApp | Gupshup (M20-02) | `api.gupshup.io/wa/api/v1/template/msg` (template by Gupshup id) and `/wa/api/v1/msg` (form body, `apikey` header) | v2 `message-event`, `message`, `template-event` (JSON) | No provider signature: our per-connection token in the callback address (`?token=`, or `x-whin-token`), WD-304 |
| WhatsApp | MSG91 (M20-02) | `control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/` (JSON, `authkey` header) | Report / inbound JSON (one object or a list), `template_status` | Our token in the callback address (WD-304) |
| SMS | MSG91 (M20-03) | `control.msg91.com/api/v5/flow/` with `DLT_TE_ID`, `PE_ID`, `HEADER_ID`, sender | Delivery report JSON | Our token in the callback address (WD-304) |
| SMS | Gupshup Enterprise (M20-03) | `enterprise.smsgupshup.com/GatewayAPI/rest` (form: `principalEntityId`, `dltTemplateId`, `mask`) | Delivery report and replies (form) | Our token in the callback address (WD-304) |

Every adapter passes the same contract suite (`providers/contract.ts`, run in
`providers/providers.test.ts` with fixtures in `providers/fixtures/`): request shape, error mapping
(`provider_error`, `provider_unreachable`, `provider_throttled`, `credential_rejected`,
`recipient_rejected`, `message_rejected`), signatures accepted / refused, status and inbound parsing,
STOP. A new provider is added by writing an adapter, its fixtures, one `adapterContract(...)` line
and a registry entry.

## The mock providers

Mode **mock** answers on this computer: a valid number gets a provider message id; a number that is
not E.164 is refused (`recipient_rejected`); the set-up option **simulateFailure** answers every
message with a provider error (503) so the failover can be tried. **Simulate** (Settings → Channels,
local only) sends a signed event through the real webhook path: delivered, read, failed for a
message; a reply or **STOP** from a number. Generic event format:

```
Whinora-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
{ "id", "type": "sent|delivered|read|failed|inbound", "createdAt",
  "data": { "phone", "messageId", "error", "text", "mediaId" } }
```

## Credentials and live calls

Keys are sealed with AES-256-GCM (`SecretBox`, bound to company, set-up and purpose); the API returns
only the last 4 characters. Changing provider or mode drops the saved keys. **Live calls** (the
connection test and messages in mode live) go out only when `MESSAGING_PROVIDER_LIVE=on` and never
under tests; otherwise the test says "Live test is off" and a message fails with `live_calls_off`
(which counts as a provider failure, so a mock failover can still send it).

## Events in

`POST /v1/messaging/webhooks/<set-up id>` (and `GET` for Meta's handshake) on the API's public
address: no session, raw body kept for the signature, limits per address and per set-up, each event
stored once (`messaging.provider_events`), a status never goes backwards. An inbound message goes to
the STOP / START check (`InboundKeywordsService`, M01-08): STOP withdraws the channel's consent at
once. Since M07-01 WhatsApp replies (text, button reply, media placeholder) are kept in
`messaging.inbound_messages` for the inbox (WD-48); an opt-out button reply (`WHIN_OPT_OUT` or stop
words) withdraws WhatsApp consent like STOP. Meta's account updates (template status, quality rating,
display name review) are stored as `account` events and applied once: `WhatsAppTemplatesService.applyWebhook`
and `WhatsAppNumbersService.applyAccountUpdate`. The mock signs the same updates in its generic format
(`signedAccountUpdate`).

## WhatsApp numbers and templates (M07-01, M07-02)

- `messaging.whatsapp_numbers`: several per brand, one sending number (WD-46); WABA id, phone number
  id, display name and its review, quality rating, messaging tier, the access key (SecretBox, last 4
  only) and health (`healthOf`, WD-47). Routes under `/v1/messaging/whatsapp/numbers` (channels:view to
  read, integrations:manage to change). The signup is a mock (`/signup`, `/signup/:id/verify`) unless
  live calls are on and `META_APP_ID` / `META_APP_SECRET` are set (`/signup/live`: token exchange and
  the account's numbers, from Meta's documents, fixture-tested).
- `messaging.whatsapp_template_submissions`: one row per template, Meta account, Meta name and
  language, with Meta's id, status (pending, approved, rejected with reason, paused, disabled, failed),
  components sent (fixture-tested shape) and the variable mapping. `GET/POST /v1/templates/:id/whatsapp`
  (`/submit`, `/sync`, `/category-suggestion`); sends read Meta's stored status (`forSend`), never
  what the caller says.

## The Compliance guard

`ComplianceGuardService.check(tenant, context, recipient)` → `{ decision: allow|warn|block, reasons[] }`
(each reason has a code and EN/AR/HI text). `checkMany` and `checkAudience` run it over many people
at once (consent read in bulk, one DND lookup per registry). `POST /v1/compliance/check` and
`POST /v1/compliance/check-audience` (sends:send) expose it. Email's sending gate, the email
scheduler (summary kept in `email.sends.compliance_summary`), the email dispatcher (result kept in
`email.send_messages.compliance`) and every WhatsApp / SMS message (`messaging.messages.compliance`)
use it.

DND / NCPR / DNCR lookups go through `DndRegistry` (`dnd-registry.ts`). On this computer the mock
list answers: NCPR has `+919820174218` registered and `+919820126704` never checked; DNCR has
`+971501079190` registered and `+971501126704` never checked; a number ending in `0098` answers with
a 3-day-old check (stale, so "not checked"). Every other number is "not registered".

## Broadcasts (M07-03, M07-05, M07-06)

A WhatsApp broadcast or SMS campaign (`messaging.broadcasts`, `BroadcastsService`) is a template,
a WhatsApp number or SMS sender name, a list or segment and offer values, for a campaign's
WhatsApp / SMS activity or on its own. Its page shows the audience after the consent filter and the
Compliance guard (`checkAudience` at the requested time; exclusions by first blocking reason), the
cost estimate and the campaign budget; scheduling stores the estimate, the summary and the start.

- **Prices.** WhatsApp: the company's Meta **rate card** (`messaging.rate_card`, by country and
  category, with source and sync time; `POST /v1/messaging/rate-card/sync` reads the sample card in
  `providers/mock-rate-card.ts`, and is refused while live calls are on until the Meta fetch is
  built), else the provider's own rate. SMS: the provider's rate per part × the parts of each text
  (GSM-7 160/153, UCS-2 70/67). Decimal text summed per currency, never converted (WD-50).
- **Budget.** Estimate (company currency) vs the campaign budget less its spend entries and the
  estimates of its other scheduled broadcasts; over → refused (WD-51).
- **Window.** A person outside the pack's promotional window is moved to its next opening
  (`nextAllowedAt`), in their own time zone where known, else the country's; the page says when.
- **Dispatcher** (`BroadcastDispatcher`, every 5 s): lists recipients once, holds while the campaign
  is not Scheduled / Running, sends through `MessagingSendService.send` (guard re-check stored per
  message, primary then failover WD-42) at 20/s (WhatsApp, also capped by the number's daily tier)
  or 10/s (SMS); a 429 puts the rest back for 60 s; a message whose window closed waits again.
  Each sent message keeps its parts and cost; one spend entry per broadcast (`spend.entries.broadcast_id`)
  carries the actual cost to the campaign, kept in step on every run.
- **Stats.** Delivered / read / failed from provider events, clicks through `/r/<token>` (the email
  click address, `broadcast_links` / `broadcast_clicks`), replies and opt-outs from stored replies
  (WD-52). `GET …/broadcasts/:id/report` and `report.csv` (formula-safe, numbers masked without
  `contacts:view`, audited).
- **India (M07-05).** Sender names (`sender.headers`) each with type and DLT header id; SMS
  templates keep `dlt_template_id` and the registered wording (`PUT /v1/messaging/dlt-templates/:id`);
  the guard blocks a text that does not match the wording with `{#var#}` filled (`dlt-match.ts`,
  `dlt_text_mismatch`). Promotional needs a promotional header (WD-53).
- **UAE (M07-06).** Promotional names start AD- (≤ 11), checked on save and at send; the pack's
  opt-out line is added when the text lacks it; the local entity (name + trade licence) is checked
  against a sample register (`POST …/sms/local-entity/verify`) and an unverified one blocks
  promotional SMS (WD-53). India's DLT fields are refused for a UAE set-up.

## Seams for later stories

- M07-04 (inbox) reads `messaging.inbound_messages` (`MessagingEventsService.recentReplies` is the
  current reader).
