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

**Test button (live):** the address is checked first (see "Which addresses may be called" in
[README.md](README.md)), then `GET /health` (no key; must answer JSON), then
`GET /v1/invoices?limit=1` with the key, both to the checked address only. 401 →
`credential_rejected`, 403 → `permission_missing`, a refused address → `address_not_allowed`, any
other answer, no answer within 5 s or a connection error → `not_reachable` (one code on purpose:
the detail goes to the server log only), no address or key → `not_configured`.

## What WHIN-MKT calls (adapter `FinanceLink`)

| Adapter method | WHIN-Finance call | Today |
| --- | --- | --- |
| `listInvoices(since)` | `GET /v1/invoices?limit=200&cursor=…&sort=updatedAt` | exists (sort/filter on `updatedAt`: requested) |
| `listPayments(since)` | `GET /v1/customer-payments?…` | exists |
| `listBills(since)` | `GET /v1/bills?…` | exists |
| `listCardSpend(since)` | `GET /v1/expenses?filter[paidThrough]=card&…` | list exists; the card filter is requested |
| `listPurchaseOrders(since)` | `GET /v1/purchase-orders?…` | route exists, **not yet open to API keys** (requested) |
| `createCostCentreBudget(input)` | `POST /v1/budgets` (cost centre = a WHIN-Finance dimension value, `GET /v1/dimensions`) | **requested** |
| `updateCostCentreBudget(id, input)` (M03-03) | `PATCH /v1/budgets/{id}` with `Idempotency-Key` = our line slot id + amount | **requested** |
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

### M03-03 / M03-04: how WHIN-MKT uses budgets and spend

- **Budgets out.** When a plan (or a change request) is approved and the Finance link is
  Connected, each budget line in force becomes one Finance budget: `reference` = the line's
  **slot id** (stable across plan versions), `costCentreCode` = `mkt-<last 8 of plan id>-<last 8 of
  slot id>`, period = the line's quarter, amount = the line amount with the currency's decimals.
  WHIN-MKT stores Finance's `id` per line (`spend.finance_budgets`); a later change calls
  `updateCostCentreBudget(id, …)`; a line removed by a change request is updated to `0.00`. Because
  `reference` is ours, switching the link off and on never makes a second budget. Failures are kept
  per line (Failed + reason, **Retry** on the Budget & spend page); nothing is sent while the link
  is not Connected (lines simply stay in WHIN-MKT).
- **Spend in.** Purchase orders (committed: the PO total less its non-void bills), bills and card
  spend (actual) are pulled by cursor every 15 minutes and on "Refresh now", into a local mirror
  (`spend.finance_items`, upsert by document id: idempotent). A document is matched to a budget line
  by `costCentreCode` (or `marketingReference`) equal to the line's code; the rest is **Untagged**,
  where a person can tag it — that tag is kept in WHIN-MKT only (writing tags back to Finance is for
  later, when its API allows it). An amount with a non-zero digit beyond the currency's decimals
  stops the refresh (`amount_not_exact`): figures always equal Finance's to the paisa/fils.
- **Decisions (M03-03/04, autopilot 2 Dec 2026).** The spend source is switched explicitly
  (Budget & spend → "Use WHIN-Finance for spend"), by people with `integrations:manage` (Owner,
  Marketing manager), only while the link is Connected; it is audited. If the link drops later,
  Finance stays the source and the page shows the last refresh with a "not connected" note.
  Budget lines keep a stable **slot id** across plan versions (`planning.budget_lines.slot_id`),
  which spend tags and Finance budgets use. A plan line carries spend from any date (the plan's
  period is not enforced on tags). Receipts are stored in the database (`spend.receipts`, bytea).
- **Mock.** `updateCostCentreBudget` keeps id and reference. A budget whose name contains
  `FAIL-TEST` is refused (`finance_refused`) so "Failed → Retry" can be tried by hand. The seed tags
  some of Lotus Retail's sample documents with its plan's line codes (PO-IN-0101, BILL-IN-0201/0202,
  EXP-IN-0301/0302).

### Money: WHIN-Finance's raw shape and our normalised shape

**What WHIN-Finance sends (raw).** Its public API writes money as **flat decimal strings with 4
decimals** next to one `currency` field per document, e.g. a row of `GET /v1/invoices`
(`InvoiceSummary` in its `docs/api/openapi.json`):

```json
{ "data": [
    { "id": "inv_8c1…", "number": "INV-IN-0041", "status": "posted", "date": "2026-11-02",
      "dueDate": "2026-12-02", "customerId": "cus_51a…", "customerName": "Ananya Iyer",
      "reference": "campaign:diwali-2026", "currency": "INR",
      "total": "354000.0000", "baseTotal": "354000.0000", "amountDue": "0.0000",
      "paymentStatus": "paid", "branchId": null, "createdAt": "2026-11-02T06:30:00.000Z" } ],
  "page": { "nextCursor": "eyJpZCI6Imludl84YzEi…", "limit": 50 } }
```

(The summary row has `createdAt` but no `updatedAt`, which is why `sort`/`filter` on `updatedAt`
is requested below.)

**What a `FinanceLink` returns (normalised).** The live adapter turns every amount into
`{ "amount", "currency" }` with **the currency's own decimals** (2 for INR and AED, 3 for KWD, BHD,
OMR, JOD): `"354000.0000"` + `INR` → `{ "amount": "354000.00", "currency": "INR" }`. It only drops
zeros. If a digit beyond the currency's decimals is not zero (`"10.0050"` INR), the amount is
**refused, never rounded**: the record is skipped, logged and the sync reports it (the same rule as
the web's `apps/web/src/i18n/format.ts`; helper `normaliseAmount()` in
`apps/api/src/modules/integrations/money.ts`). Money is never a floating-point number. The mock
returns this normalised shape directly:

```json
{ "id": "inv-1", "number": "INV-IN-0041", "status": "paid", "date": "2026-11-02",
  "subtotal": { "amount": "300000.00", "currency": "INR" },
  "tax": { "label": "GST", "rate": "18.00", "amount": { "amount": "54000.00", "currency": "INR" } },
  "total": { "amount": "354000.00", "currency": "INR" },
  "amountDue": { "amount": "0.00", "currency": "INR" },
  "customerId": "c-in-1", "contactEmail": "ananya.iyer@example.in",
  "costCentreCode": null, "marketingReference": "campaign:diwali-2026",
  "updatedAt": "2026-11-20T06:30:00.000Z" }
```

`subtotal + tax.amount = total` always. The tax label comes from the company's country pack (GST
in India, VAT in the UAE); the rate and amount are what WHIN-Finance charged. WHIN-MKT never
calculates tax.

Webhook payloads stay raw (thin envelope, `"total": "354000.0000"`, `"currency": "INR"`): they are
stored as received and normalised when a story processes them.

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
| `journal.posted`, `journal.reversed`, `export.ready` | yes | not used: received and stored as `ignored` |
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
