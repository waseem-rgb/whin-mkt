# Email providers and sending domains (M06-06, M06-01)

Each brand sends email through **one provider set-up** (`email.provider_configs`, one per brand) and
one or more **sending domains** (`email.sending_domains`). Settings → Channels shows and changes them.
Code: `apps/api/src/modules/email/`.

## Adapters

`providers/types.ts` defines `EmailProviderAdapter`: `buildSend`, `buildBatch`, `buildTest` (request
specs, never sent by the adapter itself), `messageIdFrom`, `dnsRecords(domain, settings)`,
`verifyWebhook`, `parseWebhook` (normalised events: delivered, bounced hard/soft, complained,
opened, clicked, unsubscribed, deferred).

| Provider | Send | Events in | Signature checked | Dedicated IP |
| --- | --- | --- | --- | --- |
| Mock (this computer) | SMTP to Mailpit | Generic JSON | `Whinora-Signature` HMAC-SHA256 (like M00-10) | Informational |
| Amazon SES | SES v2 `SendEmail`, AWS SigV4 | SNS notifications | SNS signature v1/v2, AWS certificate address, topic ARN | Yes |
| SendGrid | v3 `mail/send` | Event webhook | ECDSA P-256 (Signed Event Webhook) | Yes |
| Brevo | `/v3/smtp/email` | Transactional webhook | Bearer token = the event secret | No |
| Mailgun | `/v3/<domain>/messages` (US/EU) | Webhooks | HMAC-SHA256 of timestamp + token | Yes |
| SMTP (generic) | SMTP | Generic JSON (from a relay or bounce processor) | `Whinora-Signature` | No |
| Resend (M20-01) | `POST /emails`, `/emails/batch` (100) | Svix webhook | HMAC-SHA256 of `id.timestamp.body` with the `whsec_` signing secret, 5-minute window | Yes (paid add-on) |

Request building and webhook parsing/verification are unit-tested with fixtures
(`providers/providers.test.ts`, `providers/fixtures/`); the SigV4 signer is checked against AWS's
published test vectors.

Default limits per provider: mock 10/s and 10,000/day; SES 1/s and 200/day (a new SES account's
sandbox); SendGrid, Brevo, Mailgun 10/s and 100,000/day; SMTP 2/s and 2,000/day; Resend 2/s and 3,000/day. The owner changes them.

**Live sending (M20-01, WD-300).** A provider set to Live is called only when the company's Live sending
switch (Settings › Sending, Owners only, off by default) is on; otherwise the message fails with
`live_sending_off` and the credential test answers the same. Pilot sites refuse the switch.

## Credentials

Keys are sealed with AES-256-GCM (`SecretBox`, key from `INTEGRATIONS_KEY`, bound to company, set-up
and purpose). The API returns only the last 4 characters of the main key. Changing provider or mode
drops the saved keys. **Test** in live mode calls the provider only when `EMAIL_PROVIDER_LIVE_TESTS=on`
and never under tests; otherwise the status is "Not tested" with reason `live_test_off`.
Sending through a live set-up needs the company's **Live sending** switch and `EMAIL_PROVIDER_LIVE=on`
on the server (M20 fix round 1, WD-300); otherwise the message fails with `live_sending_off` or
`email_live_calls_off`. The sign-in email (`IDENTITY_EMAIL_PROVIDER`) does not use either switch.

## Events in

`POST /v1/email/webhooks/<set-up id>` on the API's public address (no session; raw body kept for the
signature). Mock-mode set-ups of any provider take the generic format:

```
Whinora-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
{ "id": "evt-1", "type": "bounced", "createdAt": "2026-12-03T08:00:00Z",
  "data": { "email": "a@example.in", "bounce": "hard", "messageId": "…" } }
```

One event or `{ "events": [ … ] }`. Wrong or old signatures → 401 (rate-limited per address).
Each event is stored once per provider event id (`email.provider_events`, unique), so replays change
nothing; the answer counts `received`, `stored`, `duplicates`, `suppressed`.

Effects (WD-37): hard bounce → suppression list; 3 soft bounces in 30 days → suppression; complaint →
suppression and email consent **objected**; unsubscribe → suppression and email consent **withdrawn**
(consent source `email_provider`). The first suppression reason is kept. The dev-only **Simulate an
event** button signs a generic event and posts it through the same path.

## Sending domains and DNS

`dnsRecords` gives each provider's SPF, DKIM, return path / MX, DMARC (Brevo also an ownership code, Mailgun a
tracking CNAME) records. **Check now** asks a `DnsResolver` (`dns.ts`): the system resolver, except for reserved names
(`.example`, `.test`, `.invalid`, `.localhost`), which the local **mock DNS** (`email.mock_dns_records`)
answers; tests use a fake resolver and never touch the network. A domain is **Verified** when every
required record is found (DMARC included); a verified domain that loses a record becomes **Failed**.
The API re-checks every domain every 6 hours (not under tests).

## Sending gate (`SendingGateService.check`)

Every email (M06-03 onwards) asks the gate first. In order: a provider is set (and a live one passed its
test) → the From domain belongs to the brand → sandbox on: team members only; sandbox off: the domain is
verified → per recipient: not suppressed; team members pass; anyone else must be a contact and pass the
country pack's Compliance guard. Limits: per second, and per day = the lower of the set limit and the
warm-up step for today (`warmup.ts`: 50, 100, 200, 400, 800, 1,500, 3,000, 5,000, 8,000, 12,000,
18,000, 25,000, 35,000, 50,000).
