# Integrations

Every system WHIN-MKT talks to, with its contract and its local mock (REQUIREMENTS §9: every
integration has a local mock so every story can be built and hand-tested on localhost).

| System | Direction | Status | Contract | Local mock |
| --- | --- | --- | --- | --- |
| WHIN-Finance | ⇄ | Settings, test, sync status, signed webhooks inbox (M00-10). Live link: test only | [finance.md](finance.md) | Built in: mock mode on Settings → Integrations |
| WHIN-CRM | ⇄ | Same as Finance (M00-10). WHIN-CRM itself does not exist yet: the contract is our design | [crm.md](crm.md) | Built in: mock mode |
| WHINERP sign-in (SSO) | ← | Designed, not built (M00-04) | [whinerp-sso.md](whinerp-sso.md) | A small OIDC test provider (with that story) |
| Country packs | — | Built (M00-07): rules data, not an outside system | [country-packs.md](country-packs.md) | — |
| WHIN-HR | ← | Not started | — | — |
| Email providers (SES, SendGrid, Brevo, Mailgun, SMTP) | ⇄ | Built (M06-06, M06-01): per-brand set-up, sending domains and DNS checks, signed events → suppression list and consent, sending gate. Live calls: behind a flag | [email-providers.md](email-providers.md) | Mock provider (Mailpit), mock DNS for `.example` domains, Simulate an event |
| WhatsApp, SMS, push | → / ⇄ | Not started (M07). Ready for them: List-Unsubscribe headers and STOP/START keywords (M01-08) | [privacy.md](privacy.md) | STOP test form in Settings → Privacy requests |
| Google Ads, Meta, LinkedIn, social networks | ⇄ | Not started (Phase 2) | — | Required with each story |

## What every link to a WHIN app shares (M00-10)

- **One connection per company per system**, in `integrations.connections` (company isolation by
  row-level security). Mode `mock` or `live`, the address, the API key, status (Not connected,
  Connected, Failed with a reason code), last test, last sync and counts per data type.
- **Secrets are encrypted at rest** with AES-256-GCM, with a key derived from the `INTEGRATIONS_KEY`
  setting (production refuses the example value in `.env.example`). The API shows only the last 4
  characters of a key; the webhook secret is shown once, when the owner makes a new one.
- **Adapters, not HTTP calls, in feature code.** Later stories call
  `IntegrationsService.finance(tenantId)` / `.crm(tenantId)` and get a `FinanceLink` / `CrmLink`
  (`apps/api/src/modules/integrations/link-types.ts`). In mock mode that is the built-in sample
  service; in live mode the live adapter (today a stub that only tests the connection).
- **Webhooks in** at `POST /v1/integrations/{finance|crm}/webhooks?connection=<id>` on the API's
  public address (setting `API_PUBLIC_URL`; the Settings card shows the full address with a copy
  button; not through the web app's `/api` proxy), signed like WHIN-Finance signs its webhooks (below), stored once per event id in
  `integrations.inbox_events`.
- **Money** that a `FinanceLink` / `CrmLink` returns is always the normalised shape
  `{ "amount": "1180.00", "currency": "INR" }`: a decimal string with the currency's decimals,
  never a number. WHIN-Finance itself sends flat 4-decimal strings plus a `currency` field; the
  adapter converts them without rounding ([finance.md](finance.md), "Money"). **Times** are ISO 8601 in UTC (`2026-12-01T09:00:00.000Z`); dates `YYYY-MM-DD`.

## Who may see and change the links

`integrations:view` (Owner, Marketing manager, Marketer, Viewer) sees the cards and sync status, never
a key. `integrations:manage` (Owner, Marketing manager) saves, tests, syncs, makes a new webhook
secret and sends mock test events. See [docs/permissions.md](../permissions.md).

## Which addresses may be called (live mode)

The live adapters call only addresses that pass `apps/api/src/modules/integrations/url-policy.ts`
(the approach of WHIN-Finance's webhook URL policy):

- http or https (https only in production); no user name, password, query or fragment; redirects
  are not followed;
- the name is resolved and every answer must be a public address: loopback, private (10/8,
  172.16/12, 192.168/16), link-local (169.254/16, e.g. cloud metadata), CGNAT (100.64/10),
  multicast, unspecified, IPv4-mapped IPv6, IPv6 unique-local and link-local are refused, also when
  written as a number (`http://2130706433`, `http://0x7f000001`);
- the call then connects to the address that was checked (pinned, with the original Host and TLS
  name), so a name cannot switch to an internal address between check and call;
- checked when the address is saved and again before every call;
- local mode only: `INTEGRATIONS_ALLOW_PRIVATE_HOSTS` (e.g. `localhost:4000,127.0.0.1:4000`) names
  `host:port` addresses on this machine that may be called; production refuses that setting.

Every refusal is the one code `address_not_allowed`, and every failure to reach the system is
`not_reachable`, so the answers cannot be used to map a network; the detail is written to the
server log only.

A saved API key is never sent somewhere new: changing the mode or the address's origin needs the
key to be entered again (`422 credential_required`).

## Audit log

Every change is in the company's audit log (record type **Integration**), in the same transaction:
set up / changed (mode, address, `keyEnding` = the key's last 4 characters, status; never the key),
**Tested** (result code), **Synced** (counts per data type), **New secret made** (never the secret),
**Sent** (mock test event) and **Received** (a stored webhook event: actor = the system, the event's
id and type, never its payload; a replay logs nothing).

## Limits on the webhook endpoint

Per connection 120 calls a minute and per sending address 600 a minute (`429 too_many_requests` with
`Retry-After`); a body over 256 KB is `413 payload_too_large`.

## Signing (both directions)

The scheme of WHIN-Finance's public API (its Module 8), so one implementation serves all WHIN apps:

```
Whinora-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the secret>
Whinora-Event-Id: <the event id, the same on every retry>
Whinora-Event-Type: <the event type>
```

- The receiver checks the signature over the **raw body**, before parsing, in constant time.
- A timestamp more than **5 minutes** from now (either way) is refused (`webhook_signature_expired`).
- Within those 5 minutes the **event id** stops replays: an id already received is answered
  `200 {"received":true,"duplicate":true}` and not stored or processed again.
- While a secret is being rolled the header may carry two `v1=` values; either may match.

Answers to the sender: `200` received (or duplicate), `400 webhook_body_invalid`,
`401 webhook_signature_invalid` (also for an unknown connection, so ids cannot be probed),
`401 webhook_signature_expired`, `415` when the body is not JSON. Anything other than 2xx means
"try again".

## Retries and idempotency

- **In** (their webhooks): the sender retries (WHIN-Finance: after 1 min, 5 min, 30 min, 2 h, 6 h,
  24 h). We store by event id, so a retry is harmless.
- **Out** (our calls and our webhooks): every create sends an `Idempotency-Key` header (a UUID) and
  a `reference` (our own id: campaign, plan line, lead). Repeating it returns the first result.
  Our outbound webhooks (when a later story adds the outbox) retry on the same schedule as
  WHIN-Finance and carry the same event id on every try.
- **Lists** are pulled by cursor ("changes after X"), so a sync that stops halfway continues where
  it stopped and never counts a record twice.

## Trying it on this computer

Settings → Integrations, as an owner: **Set up** (mode Mock), **Test**, **Sync now**, **Send test
event**. A key containing the word `invalid` is refused by the mock, so the failure path can be
seen too. Hand-test steps: `docs/testing/M00-foundation-and-app-shell.md`, section M00-10.

- Lists and segments (M01-06): rule format v1, `SegmentsService.members()` / `count()` / `onJoin()` for campaigns, sends, journeys and ads — [segments.md](segments.md).
- Platform core (M19): background loops and the worker process, the job queue, the event log and the cache — [platform-core.md](platform-core.md).
