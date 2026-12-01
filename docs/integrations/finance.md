# WHIN-Finance ⇄ WHIN-MKT contract (M00-10)

Status: **mock built, live adapter tests the connection only.** Each story that uses Finance data
writes its live calls against this contract (M03-03/04 budgets and actuals, M10-03 ROI on paid
invoices, M14/M15 payment links and credit notes). Shared rules (signing, retries, money, time):
[README.md](README.md).

Why: REQUIREMENTS §3 principle 5, "real money": budgets, spend and revenue come from WHIN-Finance;
ROI is never an estimate when Finance is linked. §9: cost centres/budgets **out**; POs, bills,
card spend, invoices, payments **in**; payment links and credit notes for events and loyalty.

WHIN-Finance's own public API is the reference (in `~/Projects/whinora-finance`:
`apps/api/src/modules/public-api`, `docs/api/openapi.json`, getting-started guide). Everything
below that says **exists** is in that API today; **requested** means WHIN-Finance needs to add it
(listed at the end for the Finance team).

## Connection

| Item | Value |
| --- | --- |
| Base URL | The company's WHIN-Finance API address, e.g. `https://finance.example.com` (locally WHIN-Finance runs on `http://localhost:4000`) |
| Auth | `Authorization: Bearer whk_live_…` (an API key an owner makes in WHIN-Finance: Settings, API and webhooks, API keys). The key decides the company. Test keys `whk_test_…` work only on a practice company |
| Scopes the key needs | `invoices:read`, `payments:read`, `bills:read`, `expenses:read`, `invoices:write` (credit notes); requested: `purchase_orders:read`, `payment_links:write`, `budgets:write` |
| Language | `Accept-Language: en` (we only read codes, never messages) |
| Idempotency | `Idempotency-Key: <uuid>` on every POST (WHIN-Finance keeps keys 24 h) |
| Rate limits | Respect `429` + `Retry-After`; `X-RateLimit-*` headers |

**Test button (live):** `GET /health` (no key; must answer JSON), then `GET /v1/invoices?limit=1`
with the key. 401 → `credential_rejected`, 403 → `permission_missing`, other errors →
`unexpected_answer`, no answer in 5 s → `timeout`, refused/DNS → `unreachable`, no address or
key → `not_configured`.

## What WHIN-MKT calls (adapter `FinanceLink`)

| Adapter method | WHIN-Finance call | Today |
| --- | --- | --- |
| `listInvoices(since)` | `GET /v1/invoices?limit=200&cursor=…&sort=updatedAt` | exists (sort/filter on `updatedAt`: requested) |
| `listPayments(since)` | `GET /v1/customer-payments?…` | exists |
| `listBills(since)` | `GET /v1/bills?…` | exists |
| `listCardSpend(since)` | `GET /v1/expenses?filter[paidThrough]=card&…` | list exists; the card filter is requested |
| `listPurchaseOrders(since)` | `GET /v1/purchase-orders?…` | route exists, **not yet open to API keys** (requested) |
| `createCostCentreBudget(input)` | `POST /v1/budgets` (cost centre = a WHIN-Finance dimension value, `GET /v1/dimensions`) | **requested** |
| `createPaymentLink(input)` | `POST /v1/payment-links` | route exists, not yet open to API keys (requested) |
| `createCreditNote(input)` | `POST /v1/credit-notes` | exists |

`since` is our cursor: the newest `updatedAt` we have seen plus WHIN-Finance's own page cursor.
A list answers `{ "data": [...], "page": { "nextCursor": "…", "limit": 200 } }`; we follow
`nextCursor` until it is `null`, then keep the newest `updatedAt` for next time. Webhooks (below)
tell us when to pull; a nightly pull catches anything a webhook missed.

Marketing reference: we ask WHIN-Finance to carry our reference on its documents (a
`marketingReference` field, or the cost-centre dimension `MKT-…`), so spend and revenue can be tied
to a campaign. Requested.

### Example: a cost centre budget (out)

```http
POST /v1/budgets
Authorization: Bearer whk_live_ab12cd34_…
Idempotency-Key: 6f1c3c9e-2f8a-4d55-9d9e-1b7a2f6c0e11
Content-Type: application/json

{ "reference": "mkt:plan-line:7d0e…", "costCentreCode": "MKT-01", "name": "Diwali 2026",
  "periodStart": "2026-10-01", "periodEnd": "2026-11-30",
  "amount": { "amount": "500000.00", "currency": "INR" } }
```

Answer `201`: the same fields plus `"id": "bud_…"`, `"status": "active"`, `"createdAt": "2026-12-01T09:00:00.000Z"`.
The same `reference` again returns the same budget.

### Example: an invoice as we read it (in)

```json
{ "id": "inv_8c1…", "number": "INV-IN-0041", "status": "paid", "date": "2026-11-02",
  "total": { "amount": "354000.00", "currency": "INR" },
  "amountDue": { "amount": "0.00", "currency": "INR" },
  "customerId": "cus_51a…", "contactEmail": "ananya.iyer@example.in",
  "costCentreCode": null, "marketingReference": "campaign:diwali-2026",
  "updatedAt": "2026-11-20T06:30:00.000Z" }
```

WHIN-Finance writes money as decimal strings with 4 decimals (`"354000.0000"`); we keep the
string as is and never convert it to a floating-point number.

## Events WHIN-Finance sends us (webhooks in)

WHIN-Finance's webhook endpoint for WHIN-MKT: the address shown on the Settings card,
`https://<WHIN-MKT API>/v1/integrations/finance/webhooks?connection=<id>`, with the secret from
**New webhook secret**. Every body is WHIN-Finance's thin envelope (ids, numbers, amounts, never
names or tax ids); we fetch details with the key.

```json
{ "id": "evt_01JE6…", "type": "invoice.posted", "apiVersion": "v1",
  "createdAt": "2026-12-01T09:00:00.000Z",
  "data": { "object": "invoice", "id": "inv_8c1…", "number": "INV-IN-0041", "status": "posted",
            "total": "354000.0000", "currency": "INR", "contactId": "cus_51a…",
            "links": { "self": "/v1/invoices/inv_8c1…" } } }
```

| Event | Exists | We use it for |
| --- | --- | --- |
| `invoice.posted`, `invoice.written_off` | yes | revenue, ROI (M10-03) |
| `payment.posted`, `payment.voided` | yes | paid revenue, ROI on paid invoices (M10-03) |
| `credit_note.posted` | yes | refunds for events and loyalty |
| `bill.posted`, `vendor_payment.posted` | yes | actual spend (M03-04) |
| `contact.created`, `contact.updated` | yes | link customers to contacts (M01-01) |
| `ping` | yes | the "send test" in WHIN-Finance's settings; stored as processed |
| `purchase_order.issued` | requested | committed spend (M03-04) |
| `expense.posted` | requested | card spend (M03-04) |
| `payment_link.paid` | requested | event tickets, loyalty purchases |

Any other type is stored with status `ignored`. Each event is stored once in
`integrations.inbox_events` (status `received`); the story that uses it processes it and marks it
`processed` or `failed`.

## Events WHIN-MKT sends (webhooks out, from the outbox story)

Same envelope and signing as above, signed with the secret WHIN-Finance gives us for its endpoint
`POST /v1/integrations/marketing/webhooks` (requested). Thin: ids, codes, amounts.

| Event | When | `data` |
| --- | --- | --- |
| `mkt.campaign.created` | a campaign with a budget is created | `{ "object": "campaign", "id": "cmp_…", "reference": "campaign:diwali-2026", "costCentreCode": "MKT-01", "budget": "500000.00", "currency": "INR", "startDate": "2026-10-01", "endDate": "2026-11-30" }` |
| `mkt.campaign.budget_changed` | its budget changes | `{ "object": "campaign", "id": "cmp_…", "reference": "…", "budget": "550000.00", "currency": "INR", "previousBudget": "500000.00" }` |
| `mkt.campaign.closed` | a campaign ends (for accruals) | `{ "object": "campaign", "id": "cmp_…", "reference": "…", "closedAt": "2026-12-01T00:00:00.000Z" }` |

Example:

```json
{ "id": "evt_mkt_4b2…", "type": "mkt.campaign.budget_changed", "apiVersion": "v1",
  "createdAt": "2026-12-01T09:15:00.000Z",
  "data": { "object": "campaign", "id": "cmp_9f1…", "reference": "campaign:diwali-2026",
            "budget": "550000.00", "currency": "INR", "previousBudget": "500000.00" } }
```

## The mock (local mode)

Mock mode answers every `FinanceLink` call from `integrations.mock_records`, per company: 3
purchase orders, 4 bills, 5 card spends, 6 invoices and 4 payments, in INR with Indian names for an
Indian company and AED with Gulf names for a UAE company. Writes (budgets, payment links, credit
notes) are kept there too and are idempotent by reference. **Send test event** makes the mock send a
signed `invoice.posted` through the real webhook checks. A key containing `invalid` is refused.

## Requested from WHIN-Finance

1. Open to API keys: `GET /v1/purchase-orders` (scope `purchase_orders:read`), `POST /v1/payment-links` (`payment_links:write`), `GET /v1/dimensions` (read).
2. Budgets per cost centre and period: `POST /v1/budgets`, `GET /v1/budgets` (`budgets:write`, `budgets:read`), idempotent by `reference`.
3. `sort=updatedAt` / `filter[updatedSince]` on invoices, payments, bills, expenses, purchase orders.
4. A filter for card-paid expenses.
5. Events `purchase_order.issued`, `expense.posted`, `payment_link.paid`.
6. A `marketingReference` field (or a standard `MKT-` dimension) on POs, bills, expenses and invoices.
7. An inbound endpoint for WHIN-MKT's own events.
