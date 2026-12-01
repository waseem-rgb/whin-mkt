# WHIN-CRM ⇄ WHIN-MKT contract (M00-10)

Status: **designed here; WHIN-CRM does not exist yet.** WHIN-MKT has a built-in mock that follows
this contract, and a live adapter that can only test the connection. When WHIN-CRM is built, it
implements this contract (or this file is updated with what it really offers). Shared rules
(signing, retries, money, time): [README.md](README.md). The design follows WHIN-Finance's public
API so all WHIN apps feel the same: Bearer API keys, `/v1`, cursors, `Idempotency-Key`, thin signed
webhooks.

REQUIREMENTS §9: contacts and companies **both ways**; leads/SQLs **out**; deal stages and
outcomes **in**; tasks **out**. Used by M01-01 (contact sync), M08-05 (MQL → SQL hand-off), M10
(attribution and ROI from deal outcomes).

## Connection

| Item | Value |
| --- | --- |
| Base URL | The company's WHIN-CRM API address, e.g. `https://crm.example.com` |
| Auth | `Authorization: Bearer wck_live_…` (an API key made in WHIN-CRM; the key decides the company) |
| Scopes | `contacts:read`, `contacts:write`, `companies:read`, `companies:write`, `leads:write`, `deals:read`, `tasks:write` |
| Idempotency | `Idempotency-Key: <uuid>` on every POST/PUT; kept 24 h |
| Errors | `{ "error": { "code", "message", "fields", "requestId" } }`, as in WHIN-Finance |

**Test button (live):** the address check (README, "Which addresses may be called"), `GET /health`
(JSON), then `GET /v1/contacts?limit=1` with the key. Reason codes as for Finance:
`credential_rejected` (401), `permission_missing` (403), `address_not_allowed`, `not_reachable`,
`not_configured`.

## Endpoints WHIN-MKT calls (adapter `CrmLink`)

| Adapter method | WHIN-CRM call | Notes |
| --- | --- | --- |
| `upsertContact(input)` | `PUT /v1/contacts/by-marketing-id/{marketingContactId}` | create or update; our id is the key, so repeating is safe |
| `listContacts(since)` | `GET /v1/contacts?updatedSince=…&cursor=…&limit=200` | changes after the cursor, oldest first |
| `upsertCompany(input)` | `PUT /v1/companies/by-marketing-id/{marketingCompanyId}` | |
| `listCompanies(since)` | `GET /v1/companies?updatedSince=…&cursor=…` | |
| `handOffLead(input)` | `POST /v1/leads` | an SQL handed to sales; answers with the deal it opened; idempotent by `marketingLeadId` |
| `listDealStageChanges(since)` | `GET /v1/deal-stage-changes?cursor=…` | every stage move, won and lost, with value |
| `createTask(input)` | `POST /v1/tasks` | e.g. "call this lead back"; idempotent by `reference` |

Lists answer `{ "data": [...], "page": { "nextCursor": "…" | null, "limit": 200 } }`. Contacts are
personal data: only the fields below are exchanged, and consent stays in WHIN-MKT (the Compliance
guard), never inferred from CRM.

### Contact (both ways)

```json
{ "id": "crm_c_51a…", "marketingContactId": "ct_7d0e…",
  "firstName": "Fatima", "lastName": "Al Mansoori",
  "email": "fatima.almansoori@example.ae", "phone": "+971501112233",
  "companyId": "crm_co_19b…", "country": "AE", "ownerName": "Hassan Ali",
  "updatedAt": "2026-11-20T06:30:00.000Z" }
```

Phones in E.164; `country` ISO 3166-1 alpha-2. On a conflict (both sides changed) the newer
`updatedAt` wins; ties keep the CRM value for owner and stage fields and the WHIN-MKT value for
marketing fields.

### Lead hand-off (out)

```http
POST /v1/leads
Authorization: Bearer wck_live_…
Idempotency-Key: 0c5d2a9e-8b1f-4f63-9a52-3b1e9d7a4c20

{ "marketingLeadId": "ld_3e9…", "contactId": "crm_c_51a…", "score": 82,
  "campaignId": "cmp_9f1…", "source": "form", "note": "Asked for a demo of the loyalty plan" }
```

Answer `201`: `{ "id": "crm_l_…", "dealId": "crm_d_…", "status": "accepted", "createdAt": "…", …the input }`.

### Deal stage change (in)

```json
{ "id": "dsc_2b7…", "dealId": "crm_d_88c…", "marketingLeadId": "ld_3e9…",
  "contactId": "crm_c_51a…", "fromStage": "proposal", "toStage": "won", "outcome": "won",
  "value": { "amount": "6200.00", "currency": "AED" },
  "changedAt": "2026-11-12T08:00:00.000Z" }
```

`outcome` is `open`, `won` or `lost`. Money is a decimal string with its currency.

## What WHIN-MKT does with it today (M01-01)

Standalone first (ADR-0002): contacts live in WHIN-MKT and everything works with no CRM. When the
company's CRM link is **connected** (Settings → Integrations, mock mode today):

| Direction | When | What |
| --- | --- | --- |
| Push (out) | After every contact create, change or merge is **committed** | `upsertContact` with our contact id, first/last name, email, phone (E.164) and country. The contact's "CRM sync" status becomes Synced (with the CRM id) or Sync failed. A failure is logged without personal data and **never blocks the save**; the contact page's CRM tab has **Retry**. Archived contacts are not pushed again. |
| Pull (in) | "Sync now" on the CRM card | `listContacts` since the saved cursor. Each CRM contact is matched by our id, then email, then phone: a match gets the CRM id and its empty first/last name filled; no match creates a WHIN-MKT contact (source `crm`, the company's first active brand, language English). |
| Consent | Never | No consent is taken from the CRM (WD-19). A CRM consent record would be stored only if the CRM sends one explicitly (source `crm`); the mock sends none. |

Timeline: each push or pull adds a `crm_synced` event to the contact. Not yet: CRM webhooks
(`contact.updated`) are stored in the webhook inbox but not applied, and pushes are not retried
automatically (no outbox yet; see KNOWN_GAPS).

## Events WHIN-CRM sends us (webhooks in)

Address: `https://<WHIN-MKT API>/v1/integrations/crm/webhooks?connection=<id>` (shown on the
Settings card); secret from **New webhook secret**; signing as in [README.md](README.md). Thin
envelope:

```json
{ "id": "evt_crm_6a1…", "type": "deal.stage_changed", "apiVersion": "v1",
  "createdAt": "2026-12-01T09:00:00.000Z",
  "data": { "object": "deal", "id": "crm_d_88c…", "stage": "won", "outcome": "won",
            "value": "6200.00", "currency": "AED", "contactId": "crm_c_51a…" } }
```

| Event | `data` | We use it for |
| --- | --- | --- |
| `contact.created`, `contact.updated` | `{ object: "contact", id, marketingContactId }` | pull the contact (M01-01) |
| `company.created`, `company.updated` | `{ object: "company", id, marketingCompanyId }` | pull the company |
| `lead.accepted`, `lead.rejected` | `{ object: "lead", id, marketingLeadId, dealId?, reason? }` | MQL → SQL status (M08-05) |
| `deal.stage_changed` | as above | pipeline, attribution, ROI (M10) |
| `task.completed` | `{ object: "task", id, reference }` | close the loop on follow-ups |
| `ping` | `{}` | connection test from WHIN-CRM; stored as processed |

Events are stored once per id in `integrations.inbox_events`; unknown types are stored `ignored`.

## Events WHIN-MKT sends (webhooks out, from the outbox story)

Sent to WHIN-CRM's endpoint for WHIN-MKT (its address and secret are set in WHIN-CRM), same
envelope and signing.

| Event | When | `data` |
| --- | --- | --- |
| `mkt.contact.updated` | a contact's marketing fields change | `{ "object": "contact", "id": "ct_…", "crmContactId": "crm_c_…" }` |
| `mkt.contact.consent_changed` | consent given or withdrawn (so CRM does not call or email against it) | `{ "object": "contact", "id": "ct_…", "crmContactId": "crm_c_…", "channel": "email", "purpose": "marketing", "status": "withdrawn", "at": "2026-12-01T09:00:00.000Z" }` |
| `mkt.lead.qualified` | a lead becomes an MQL | `{ "object": "lead", "id": "ld_…", "contactId": "ct_…", "score": 64, "campaignId": "cmp_…" }` |
| `mkt.lead.handed_off` | an SQL is handed to sales (after `POST /v1/leads`) | `{ "object": "lead", "id": "ld_…", "crmLeadId": "crm_l_…", "dealId": "crm_d_…" }` |
| `mkt.campaign.response` | a contact responded to a campaign | `{ "object": "response", "contactId": "ct_…", "campaignId": "cmp_…", "kind": "form_submitted" }` |

## The mock (local mode)

Mock mode answers every `CrmLink` call from `integrations.mock_records`, per company: 3 companies,
5 contacts and 5 deal stage changes (two deals: one won, one lost), INR for an Indian company and AED
for a UAE company. Upserts, hand-offs and tasks are kept there too (idempotent). **Send test event**
makes the mock send a signed `deal.stage_changed`. A key containing `invalid` is refused.
