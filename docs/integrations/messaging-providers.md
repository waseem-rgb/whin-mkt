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
once. The text itself is not kept (the inbox, M07-04, will).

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

## Seams for later stories

- M07-01 (embedded sign-up) fills a Meta Cloud set-up's settings and keys.
- M07-02 (templates) uses `WhatsAppAdapter.buildTemplateList / buildTemplateCreate` and passes the
  template (status, DLT id, category, opt-out button) into the guard context.
- M07-03 (broadcasts) calls `ComplianceGuardService.checkAudience` at schedule and
  `MessagingSendService.send` per message (kind `campaign`, with the campaign id for costs).
- M07-04 (inbox) reads `messaging.provider_events` (inbound) and will keep the text.
