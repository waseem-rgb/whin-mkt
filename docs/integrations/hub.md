# Integrations hub (M22)

Developer notes for the connector framework. The catalogue (`apps/api/src/modules/integrations/hub/catalogue.ts`)
lists every connector once: category, sign-in (OAuth or keys), objects (in or out), default field mapping,
webhook signature scheme, live processing location and whether it is `ready`.

## Pieces

| Piece | File | What it does |
| --- | --- | --- |
| Connections | `hub.service.ts` | connect (OAuth with a hashed one-use state, or keys), test, disconnect, schedule, mapping, webhook secret, practice tools. Credentials and tokens are sealed with `SecretBox` (context `<tenant>/hub:<provider>/credentials`) |
| Sync engine | `hub-sync.service.ts` | `hub.sync` job per run (JobsService, idempotency key = the run; one open run per connection), `hub.schedule` loop (registerLoop, every minute), provider webhooks |
| Records | `hub-records.service.ts` | what each object kind does: people (identity graph → email → phone → new), and the shared helpers later kinds use (`keep`, `timeline`, `cdpEvent`) |
| Clients | `connector-client.ts` | `MockClient` (the provider's records in `integrations.hub_mock_objects`), `LiveClient` (credential test only; WD-259), webhook parsers |
| Signatures | `signatures.ts` | verify and sign for every provider scheme (WD-258) |
| Mock data | `mock-data.ts` | each mock provider's starting records and "Add sample activity" |

## A sync run

1. `requestSync` adds a run (`waiting`) and its job in the same transaction; a second request while one is open returns it.
2. The job runs in the company's transaction: refresh an OAuth token due within 5 minutes, test the credential,
   then each `in` object since its cursor (pages of 100, at most 20 pages a run) and each `out` object's handler.
3. Success: cursors, totals and the run (`done`, counts) commit together, with a `sync` audit entry (the person
   who asked, or the system for the schedule).
4. A temporary failure (`not_reachable`, `rate_limited`, `temporary_failure`, or any unexpected error) rolls the
   work back, marks the run `retrying` in its own short transaction and throws, so the job queue tries again
   (30 s, 1, 2, 4 minutes; 5 tries). Anything else (`credential_rejected`, `permission_missing`,
   `token_refresh_failed`, `region_not_allowed`, `live_not_ready`) stops at once: run `failed`, connector `failed`.

## Webhooks

`POST /v1/public/connector-webhooks/:connectionId` (raw body, 256 KB, same-origin exempt). The connection's
sealed secret and the provider's scheme prove the sender; the event id comes from the **signed body only** (the
body's own event id, else the body's SHA-256; delivery-id headers are not signed, so they are not used) and is
accepted once; a record's purchase, payment success or failure, and left checkout are each claimed once and stay
claimed whatever the record says later (review fix round 1); the items are applied like a sync page. In mock mode "Add sample activity" signs a provider-
shaped event with the connection's secret and sends it through the same path.

## Adding a connector

1. Add (or flip to `ready`) its catalogue entry.
2. Give it mock seed and activity builders in `mock-data.ts`, and a webhook parser in `connector-client.ts` if it sends webhooks.
3. Register a handler for any new object kind (`HubRecordsService.register`, or `HubSyncService.registerOut` for `out` objects).
4. Add its words to the web's `hub` messages and a section to `docs/testing/M22-integrations-hub.md`.
