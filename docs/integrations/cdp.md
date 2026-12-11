# Customer data platform (M21): Events API, SDKs, identity graph

Developer notes. Working decisions: WD-246 (keys and limits), WD-247 (who may name a person),
WD-248 (consent).

## Events API (M21-01)

Make a source in **Settings → Data sources** (`integrations:manage`). Each source has a platform
(`server`, `javascript`, `ios`, `android`, `flutter`, `react_native`) and a write key shown once.

```
POST /v1/public/cdp/events   one event
POST /v1/public/cdp/batch    { "batch": [ …up to 100 events ] }
Authorization: Bearer whcdp_…          (or Basic base64("whcdp_…:"), or "writeKey" in the body)
Content-Type: application/json         (text/plain is accepted too, for browser beacons)
```

An event (Segment-style):

```json
{
  "type": "track",                       // track | identify | page | screen
  "event": "Order Completed",            // track: required
  "name": "Pricing",                     // page / screen name
  "anonymousId": "device-or-browser-id", // 8–100 of A-Z a-z 0-9 _ . : -
  "userId": "your-user-id",              // your own id for the person
  "messageId": "unique-id",              // accepted once per source
  "timestamp": "2026-12-11T10:00:00Z",
  "properties": { "path": "/pricing", "plan": "pro" },
  "traits": { "email": "…", "phone": "…", "firstName": "…", "lastName": "…", "name": "…", "company": "…", "city": "…" },
  "context": { "consent": { "analytics": true, "marketing": true }, "app": { "name": "…", "version": "…" }, "library": { "name": "…", "version": "…" }, "device": { "id": "…" } }
}
```

The answer: `{ received, kept, counted, duplicates, refused: [{ index, reason }] }` (reason
`invalid`, `privacy_signal` or `too_old`). Whole-request errors: 400 `cdp_event_invalid`,
401 `cdp_key_invalid`, 403 `cdp_origin_not_allowed`, 413 `cdp_batch_too_large` / `payload_too_large`,
429 `too_many_requests`.

What happens to an event:

1. Without analytics consent (where the pack requires it): **counted** only.
2. With analytics consent: kept with the anonymous id's keyed hash (`cdp.events`, `cdp.identifiers`).
3. With marketing consent too: the user id is kept; when the user id (or the browser / device) belongs to a known contact, the event goes on the contact's timeline (`page` → `page_view`, `track` and `screen` → `site_event`, source `events_api`, channel `web` or `app`), so segments, lead scoring, journeys and the event log see it.
4. Events not on a timeline are published to the event log as `cdp.track`, `cdp.page`, `cdp.screen`, `cdp.identify`.

Only a **server** key names a person (WD-247): `identify` with `userId` and `traits.email` / `traits.phone`
finds the contact (or, when the source has a brand, makes one). From then on every browser and
device seen with that user id belongs to the person, and their waiting events move to the timeline.

A **public** key (website or app) can send a `userId`, but that user id reaches a person only when
the same browser or device was already joined to that same person by a server (fix round 1,
WD-247); otherwise the event waits with no person. Other modules see kept events through the event
log (`cdp.*`) or the timeline, not a hook.

## SDKs (M21-02)

`packages/cdp-sdk` holds one TypeScript core (website, Node, React Native) and thin iOS, Android and
Flutter wrappers with the same queue, batching, retry and consent rules. The web app serves the
browser build at `/sdk/whin-cdp.js` (open to any site, cached 5 minutes) and passes the events on at
`/api/v1/public/cdp/batch`, so a website needs only the web address. See
`packages/cdp-sdk/README.md` for usage, WD-249 for the consent defaults and WD-250 for what waits for
the owner's Apple and Google accounts.

## Identity graph (M21-03)

Identifiers per profile: email, phone, WhatsApp, CRM id (on the contact), user ids, anonymous ids
and device ids (`cdp.identifiers`, the last two as keyed hashes) and website visitors
(`tracking.visitors`). `IdentityService.matchContact` scores a profile against candidates found by
shared phone, canonical mailbox (`cdp.canonical_email`, indexed), shared browser or device, similar
name (pg_trgm) and company domain, with `scorePair` (`identity-rules.ts`, WD-251). Pairs from 50
points are kept in `cdp.match_suggestions` (open, merged, dismissed, gone); the company threshold
(`cdp.identity_settings`) decides what is shown. The `cdp.identity` event log subscriber matches on
new identifiers; the `cdp.identity.nightly` loop runs the batch. API: `GET /v1/identity/matches`,
`POST /v1/identity/matches/{id}/merge|dismiss`, `POST /v1/identity/matches/scan`,
`GET|PUT /v1/identity/settings`, `GET /v1/identity/contacts/{id}` (the Identity card).

## Merge and unmerge (M21-04)

`contacts.merges` keeps one record per merge (values before and after, the survivor's consent
before, and the ids of every moved or copied row). `GET /v1/contacts/{id}/merges` lists a person's
merges; `POST /v1/contacts/{id}/merges/{mergeId}/undo` undoes one (WD-253). `POST /v1/contacts/merge`
accepts an optional `origin` (`manual`, `duplicates`). Modules that keep per-person state register
`ContactsService.onMergeChange` (lead scoring does).

## B2B accounts (M21-05)

`cdp.accounts` and `cdp.account_members` hold companies and their buying committee (WD-254).
`/v1/accounts`: `GET` (filters `q`, `industry`, `size`, `minScore`), `GET suggestions`,
`GET of-contact/{contactId}`, `POST`, `GET/PATCH/DELETE {id}`, `POST {id}/members`,
`PATCH/DELETE {id}/members/{contactId}`. People join by work email domain automatically
(subscriber `cdp.accounts`); scores are recomputed on member changes and by the 6-hourly loop
`cdp.accounts.score`. Segments accept `{type:"account", inAccount?, scoreAtLeast?, scoreAtMost?,
industry?, size?, role?}`.

## Real-time segments (M21-06)

Event conditions take `lastMinutes` (1–1,440), `pathStartsWith` (page views), `name` and
`property: {key, value}` (site events). A segment with a minute window has `realtime: true`; people
join through the event-log subscriber `segments.realtime` and leave through the 15-second loop
`segments.realtime-expiry` (WD-255). Joining and leaving publish `segment.entered` / `segment.left`.
`GET /v1/segments/{id}/realtime` (segments:view) gives members now, joins and leaves in the last
hour and the event-to-membership latency (p50 / p95 over 24 hours).

## AI profile summary (M21-07)

`GET /v1/contacts/{id}/ai-summary?language=` gives the cached summary (or `null`, never a model
call); `POST /v1/contacts/{id}/ai-summary` `{language?, refresh?}` makes one (contacts:view and
agents:use; AI feature `contacts.summary`, purpose `summarise.contact`). The answer is
`{sentences: [{text, sources}], madeBy: "ai" | "code", serviceOnly, language, at, cached}`
(WD-256). `cdp.profile_summaries` holds the cache per company, person and language; triggers clear
it when the person, timeline, consent, account membership or scores change.

## Lookup and speed (M21-08)

`GET /v1/identity/lookup?email=|phone=|userId=|anonymousId=` (contacts:view, exactly one) returns
`{contactId, profile}` (the cached profile summary); a merged person leads to the survivor.
`CdpLookupService.lookup(tenantId, kind, value)` is the same for code. The speed targets (lookup p95
≤ 50 ms on 100,000 profiles, real-time ≤ 5 s p95 at 50 events/s, 1 million batch events ≤ 15 min)
are measured by `pnpm load:test` (`--only cdp`), recorded in qa/load/README.md and shown in
Platform admin › Background work (WD-257).
