# Lead webhook, Zapier and Make (M08-09)

Each brand can have any number of lead sources (Settings → Lead pipeline → Webhook, Zapier and Make sources). A source has its own address, a **signing secret** and, for Zapier and Make, an **API key**. Both are shown once when the source is made (or after "New secret"); afterwards only their last 4 characters show. Working decision WD-69.

## Request

```
POST https://<api host>/v1/public/lead-sources/<source id>
Content-Type: application/json
Whinora-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
Idempotency-Key: <your own unique id for this lead, at most 200 characters>
X-Api-Key: <the source's API key>        (Zapier and Make sources only)
```

- The signature is checked over the **raw body** within 5 minutes of `t`. A wrong or old signature answers `401`.
- The same `Idempotency-Key` twice makes **one** lead; the second answer is `{"status":"repeat","duplicate":true,"leadId":"…"}`. Without the header the payload's `id` is used; without either the request is refused (`400`).
- A paused source answers `409`; a body that is not JSON answers `400`; another content type `415`.
- Only `.example` / test addresses are used on this computer; nothing calls out.

## Payload

```json
{
  "id": "zap-123",
  "name": "Anu Rao",
  "email": "anu.rao@example.in",
  "phone": "98765 43210",
  "whatsapp": "+91 98765 43210",
  "city": "Pune",
  "company": "Rao Interiors",
  "language": "en",
  "need": "Sofa set for a new flat",
  "budget": "₹40,000",
  "urgency": "This week",
  "message": "Please call after 6 pm",
  "platformId": "form-entry-998",
  "utm": { "utm_source": "google", "utm_medium": "cpc", "utm_campaign": "sofa-sale" },
  "consent": { "basis": "consent", "purposes": ["email", "whatsapp"], "wording": "Yes, send me offers by email and WhatsApp." }
}
```

- At least one of `email`, `phone`, `whatsapp` is needed. Numbers are stored in E.164 (the company's country is used for local numbers).
- Duplicates: the same person (email, then phone, then `platformId`) updates their open lead instead of making a new one.
- `utmSource`, `utmMedium`, `utmCampaign` may also be top-level fields.
- **Field mapping:** a source can map lead fields to other payload paths, e.g. `{ "phone": "mobile", "need": "answers.product" }` (dots go into nested objects).
- **Consent:** `consent.basis` is `consent`, `service_reply_only` or `none` (default: the source's default basis, `service_reply_only`). Consent is recorded in the ledger only when the `wording` and at least one purpose (`email`, `whatsapp`, `sms`, `calls`) are given; otherwise the lead can get service replies only.

## Answer

`200` with `{"status":"created" | "updated" | "repeat" | "held_erased","leadId":"…","duplicate":false}`.

The new lead gets its owner (owner rules / round robin), the SLA timer and, unless its basis is `none`, the instant auto-reply (WD-67).
