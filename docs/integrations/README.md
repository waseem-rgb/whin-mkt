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
| WhatsApp, SMS, email, push | → / ⇄ | Not started (M06, M07) | — | Required with each story |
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
  public address, signed like WHIN-Finance signs its webhooks (below), stored once per event id in
  `integrations.inbox_events`.
- **Money** is always `{ "amount": "1180.00", "currency": "INR" }`: a decimal string, never a
  number. **Times** are ISO 8601 in UTC (`2026-12-01T09:00:00.000Z`); dates `YYYY-MM-DD`.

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
