# Lists and segments (M01-06) — rule format v1 and the contract for later modules

Code: `apps/api/src/modules/segments` (`SegmentsModule` exports `SegmentsService`). Tables in the
`segments` schema (migration `1765324800000_segments-lists-segments.sql`).

- **Static list** (`kind: "list"`): people added and removed by hand (`POST /v1/lists/:id/members`
  with `{ contactIds }` up to 1,000, or `{ importId }` for everyone an import added or updated;
  `POST /v1/lists/:id/members/remove`).
- **Dynamic segment** (`kind: "segment"`): a rule document; membership is kept in
  `segments.memberships` and refreshed automatically.
- Both belong to the company and optionally to one brand (`brandId`): a brand's segment only ever
  contains that brand's contacts. Agency members see, create and use only their brands' lists and
  segments (a brand is required for them).

## The rule document (version 1)

JSON Schema: `GET /v1/segments/schema` (`RULES_SCHEMA` in `segment-rules.ts`). The schema checks
the shape; the API also checks operator-per-field, values, depth and size, custom fields and
references, and answers `400 validation_failed` with the path of the first wrong part
(e.g. `rules.root.rules.1.value`).

```json
{ "version": 1, "root": { "op": "and", "rules": [ /* conditions or groups */ ] } }
```

- A **group** is `{ "op": "and" | "or", "rules": [...] }`. Groups nest at most **3 levels**
  (the root is level 1); at most **50 conditions** in all.
- Every **condition** has a `type`:

| type | Shape | Operators / meaning |
| --- | --- | --- |
| `field` | `{ field, operator, value? }` | Text fields `name`, `email_domain`, `city`, `company`, `source`: `equals`, `not_equals`, `contains`, `not_contains`, `starts_with`, `in`, `not_in` (value: array), `is_empty`, `is_not_empty`. Case-insensitive. `country`, `phone_country` (ISO codes, phone by calling code, e.g. `AE` → `+971…`), `owner` (user ids): `in`, `not_in`, `is_empty`, `is_not_empty`. `language` (`en`/`ar`/`hi`) and `brand` (brand ids): `in`, `not_in`. `tags`: `has_any`, `has_all`, `has_none`. `created_at`, `updated_at`: `before` / `after` (`"YYYY-MM-DD"`), `between` (`{ "from", "to" }`, both days included), `within_last_days` / `more_than_days_ago` (a whole number). |
| `custom` | `{ key, operator, value? }` | By the field's type. text: `equals`, `not_equals`, `contains`, `not_contains`, `is_empty`, `is_not_empty`. number: `eq`, `neq`, `gt`, `gte`, `lt`, `lte` (number or decimal string), `is_empty`, `is_not_empty`. date: the date operators above plus `is_empty`, `is_not_empty`. select: `in`, `not_in` (allowed options), `is_empty`, `is_not_empty`. |
| `event` | `{ event, channel?, did, atLeast?, lastDays? \| from?/to?, amountAtLeast? }` | Timeline events of that type (`purchase`, `message_opened`, `page_visit`…), optionally on one channel. `did: true`: at least `atLeast` (default 1) such events in the window; `did: false`: not that. Window: `lastDays` **or** `from`/`to` days (none: ever). `amountAtLeast` (decimal string, never a float): the sum of the events' amounts **in the company's currency** must reach it. M21-06: `lastMinutes` (1–1,440) instead of a day window makes the segment **real-time**; `pathStartsWith` (page views: `page_view`, `page_visit`), `name` (`site_event`) and `property: {key, value}` narrow the events (see docs/integrations/cdp.md). |
| `consent` | `{ purpose, status }` | The current (latest) status for `email`, `whatsapp`, `sms`, `calls`, `profiling`: `given`, `withdrawn`, `objected`, `none` (never asked). |
| `member` | `{ of, member }` | In (`true`) or not in (`false`) another list or segment (by id). A segment can never include itself, also not through others (`segment_cycle`); a list or segment used by another active segment cannot be archived (`segment_in_use`). |

**Dates** are days in the company's time zone: "before 2026-05-01" means before midnight at the
start of 1 May in that zone; "within the last 30 days" means since midnight 30 days ago there.

### Examples

Dubai repeat buyers not in the last 90 days:

```json
{ "version": 1, "root": { "op": "and", "rules": [
  { "type": "field", "field": "city", "operator": "equals", "value": "Dubai" },
  { "type": "event", "event": "purchase", "did": true, "atLeast": 2 },
  { "type": "event", "event": "purchase", "did": false, "lastDays": 90 }
] } }
```

Hindi speakers with WhatsApp consent, or VIPs in Mumbai who spent ₹10,000 in a year:

```json
{ "version": 1, "root": { "op": "or", "rules": [
  { "op": "and", "rules": [
    { "type": "field", "field": "language", "operator": "in", "value": ["hi"] },
    { "type": "consent", "purpose": "whatsapp", "status": "given" } ] },
  { "op": "and", "rules": [
    { "type": "field", "field": "city", "operator": "equals", "value": "Mumbai" },
    { "type": "field", "field": "tags", "operator": "has_any", "value": ["vip"] },
    { "type": "event", "event": "purchase", "did": true, "lastDays": 365, "amountAtLeast": "10000.00" } ] }
] } }
```

Signed up in the last 30 days and in the "Showroom VIP guests" list:

```json
{ "version": 1, "root": { "op": "and", "rules": [
  { "type": "field", "field": "created_at", "operator": "within_last_days", "value": 30 },
  { "type": "member", "of": "<list id>", "member": true }
] } }
```

M16-03: survey answers. `{ "type": "survey", "did": true, "category": ["detractor"], "lastDays": 365 }` matches
contacts whose **latest** NPS / CSAT answer (optionally of one `survey` id) is in one of the groups
(WD-215); `{ "type": "survey", "did": true, "question": "reason", "answer": "delivery" }` matches an answer
to that question (equal, case-insensitive, or contained in a multiple choice); with neither: answered
any survey. Anonymous answers are never matched.

## AI drafting (M01-07)

`POST /v1/segments/draft` `{ prompt, brandId?, language? }` (needs `agents:use` and `segments:edit`)
runs the **Audience agent** with one read-only tool, `segments.draft`, and answers
`{ runId, rules, marketableFor, explanation, description, confidence, reasons, notCovered, warnings, preview }`.
Nothing is saved: the builder loads the rules and the person saves as usual.

- **The tool's input is the rule document** (plus optional `marketableFor`). Its description is
  generated by `rulesGuide()` (`segment-rules-guide.ts`) from the same constants as the validator:
  every field and its operators, value shapes, event types, consent purposes and states, this
  company's custom fields (with types and options) and the lists and segments the person may use
  (Agency: their brands only), plus worked examples (`RULE_EXAMPLES`, checked against `checkRules`
  in tests so they cannot drift).
- **Precise feedback**: a wrong draft is refused as `tool_input_invalid` with
  `problems: [{ path, expected, received, hint }]` from `explainDraft()`, e.g.
  `rules.type` — `'consent.email' is not a field; for consent use {"type":"consent","purpose":"email","status":"given"}`,
  or `root.rules[1].operator` — expected `for city: equals, …`, hint `use "equals"`. The runtime's own
  schema problems now carry `{ path, expected, received }` too.
- **On success** the tool returns the count, the excluded count and the rules in plain words in the
  person's language (`describeRules()`, EN/AR/HI).
- **The final answer** `{ rules, marketableFor, explanation, confidence, reasons, notCovered }` is
  checked again (falling back to the last draft the tool accepted), previewed with the person's
  permissions and brand, and the confidence is capped: no matches ≤ 0.50, `notCovered` ≤ 0.55,
  a city no contact has ≤ 0.60, fallback draft ≤ 0.70 (`CONFIDENCE_CAPS`).
- Runs obey the agent settings (off → `agent_off`), the AI budget, residency and redaction; the
  draft is read-only, so it runs on "Suggest only" too. A run that ends without valid rules answers
  `422 segment_draft_failed`.
- The copilot offers "Make a segment of…" as a button to `/audience/segments/new?describe=…`.
- `segments.preview` / `segments.create` / `app.navigate` now check the document's outer shape
  (`version`, `root.op`, `root.rules`) in their input schema.

## Consent by default

Every segment has `marketableFor` (default `["email"]`). A member must have **current consent
given** for every one of those purposes, and must not be archived, merged or erased (erased people
are tombstoned shells: never in an audience). The preview and the list show how many were left out
("312 contacts left out: no consent for WhatsApp").

`includeNonConsented: true` switches the consent check off for **service messages only**. Only a
role with `segments:include-non-consented` (Owner) can switch it on (also in the preview); it is
recorded in the audit log (create/update entries carry `includeNonConsented`). Lists apply their
own `marketableFor` (default email) when used as an audience.

## How it is computed

`compileRules()` turns a checked document into **one** SQL condition over `contacts.contacts c`.
Every user value goes in as a query parameter (`$n`), never into the SQL text. Events and consent
are correlated sub-queries that use the indexes `events_segment_idx (contact_id, type,
occurred_at)` and `consent_records_contact_purpose_idx (contact_id, purpose, occurred_at desc,
seq desc)`; row-level security applies (the API role).

**Refresh on change.** Database triggers put a contact on `segments.changes` whenever its row
changes (create, update, archive, merge, erasure, CRM pull), a consent record is added, an event
is recorded (except our own join/leave events) or list membership changes. The API works through
the queue every 2 s (and 0.3 s after its own list changes), 500 contacts per transaction, re-checking
those contacts against every active segment in dependency order (segments built on others last).
A rule or consent-filter edit recomputes that segment and every segment built on it. A daily
safety recompute (every segment of every company) catches time-based rules ("in the last 30 days").
Segments never built (seeded) are built shortly after start.

**Timeline.** Joining and leaving write `segment_joined` / `segment_left` events (summary:
`{ segmentId, segment }`, no personal data). The first build of a new segment (or a restored one)
writes none — everyone would "join" at once.

## For later modules (M04 campaigns, M06/M07 sends, M09 journeys, M13 ads, M17)

```ts
import { SegmentsService } from '../segments/segments.service.js';

// The audience: contact ids in pages of up to 10,000 (after = last id of the previous page).
const ids = await segments.members(tenantId, segmentOrListId, { marketableFor: ['whatsapp'], limit: 1000, after });
const total = await segments.count(tenantId, segmentOrListId, { marketableFor: ['whatsapp'] });

// Journeys' "segment join" trigger: called after commit with the contacts that joined.
segments.onJoin(async ({ tenantId, segmentId, contactIds }) => { /* … */ });
```

- `members()` / `count()` always leave out archived, merged and erased contacts. For a segment,
  members already passed its own consent filter; `marketableFor` adds purposes. For a list, its
  `marketableFor` applies unless you pass your own (`[]` = no consent check: service use only).
- The Compliance guard (M07) still checks each send: membership is not permission to send.

## API

| Endpoint | Permission |
| --- | --- |
| `GET /v1/segments?status=active\|archived`, `GET /v1/segments/:id`, `GET /v1/segments/schema` | `segments:view` |
| `POST /v1/segments/preview` `{ rules, marketableFor?, includeNonConsented?, brandId?, segmentId? }` → `{ matched, count, excluded, sample[20], tookMs }` (sample masked without `contacts:view`) | `segments:view` |
| `POST /v1/segments`, `PATCH /v1/segments/:id`, `POST /v1/segments/:id/duplicate` `{ name }`, `POST /v1/segments/:id/status` `{ status }` | `segments:edit` (+ `segments:include-non-consented` to switch the filter off) |
| `GET/POST /v1/lists`, `GET/PATCH /v1/lists/:id`, `…/duplicate`, `…/status`, `…/members`, `…/members/remove` | `segments:view` / `segments:edit` |
| `GET /v1/segments/of-contact/:contactId`; `GET /v1/contacts?segment=<id>` ("View members") | `contacts:view` |

Roles: Owner, Marketing manager, Marketer and Agency (own brands) view and edit; Viewer views
(counts and rules, masked sample); AI agent views and edits (M01-07's Audience agent drafts rules);
only the Owner may include people without consent.

## Performance (count preview, 100,000 contacts)

`pnpm --filter @whin-mkt/api perf:segments` builds a separate database `<db>_perf` (never the dev
or test database), seeds 100,000 contacts, ~150,000 consent records and 400,000 events, then runs
10 representative rules 20 times each exactly as the preview does (count + excluded count +
20-row sample, as the API role with row-level security). `--reuse` skips the seeding. Not part of
`pnpm test`; `segments.test.ts` checks with EXPLAIN that the event and consent sub-queries can use
their indexes.

Result on the development Mac (1 Dec 2026, PostgreSQL in Docker):

| Rule | Members | Left out | p50 ms | p95 ms |
| --- | ---: | ---: | ---: | ---: |
| City is Dubai | 6,000 | 4,000 | 105 | 130 |
| Gmail addresses, Arabic speakers | 5,000 | 3,334 | 122 | 131 |
| Tags has any vip/wholesale | 18,858 | 12,570 | 69 | 73 |
| Signed up in last 30 days | 2,603 | 1,705 | 13 | 14 |
| Purchased at least once | 60,000 | 40,000 | 343 | 384 |
| Repeat buyers not in 90 days | 19,000 | 5,669 | 423 | 514 |
| Spent ≥ 1,000 AED in a year | 3,552 | 1,776 | 432 | 476 |
| Opened an email, WhatsApp consent | 18,666 | 0 | 324 | 343 |
| OR group: Dubai vip or Hindi in India | 14,000 | 9,333 | 132 | 143 |
| Name contains "99", no SMS consent | 1,140 | 2,551 | 203 | 215 |
| **All 200 runs** | | | **171** | **446** |

Target: p95 < 2,000 ms — met with a wide margin.
