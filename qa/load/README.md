# Load-test kit (M19-06)

Repeatable checks of the blueprint's numbers (docs/plans/ai-suite-blueprint.md). Each module that adds
send, profile, event or decision work runs it before the module closes.

| Measure | Target | What runs |
| --- | --- | --- |
| Messages queued and handed to the provider per hour | ≥ 1,000,000 | messages queued into the job queue (`platform.jobs`) in batches of 1,000, claimed by N workers (`JobsService.runDue`); each reads the person's consent (cached) and hands the message to a mock provider in memory |
| Profile lookup p95 | ≤ 50 ms | `ContactProfileService.summary` (cached; the first read without cache is shown too) |
| Event-to-action p95 | ≤ 5 s | `EventLogService.publish` → the delivery loop at its live 1-second interval → a subscriber |
| Decision p95 | ≤ 100 ms | `ComplianceGuardService.check` for one email marketing send |
| CDP lookup p95 (M21-08) | ≤ 50 ms | `CdpLookupService.lookup` by email, phone, user ID or anonymous ID (the same code as `GET /v1/identity/lookup`), mixed kinds, first read without cache plus cached reads |
| CDP real-time segment p95 (M21-08) | ≤ 5 s | page visits sent to the Events API (`CdpIngestService.ingest`) at a steady rate; time from sending until the person is in a real-time segment ("visited /pricing in the last 10 minutes") |
| Messages through the Send Governor per hour (M20-13) | ≥ 1,000,000 | batches of 100 people over email, WhatsApp, SMS, push and RCS through `ComplianceGuardService.checkMany` at stage "send" (the Send Governor admits the allowed ones under per-person locks), each allowed message handed to its channel's practice provider in memory; N workers at once over overlapping people |
| Send Governor decision p95 (M20-13) | ≤ 100 ms | the Governor's own time per batch of 100 (measured where the guard calls it) |
| Correctness (M20-13) | 0 | read back from the Governor's ledger: people over the daily cap, the same message key allowed twice to one person, messages handed over twice, allowed vs handed over |
| CDP batch import (M21-08) | 1 million events in ≤ 15 min (≥ 1,111 events/s) | batches of 100 events to the Events API from several senders (two write keys each, retry on 429), then the event-log delivery until the queue is empty |

## Run it

```
docker compose up -d --wait          # PostgreSQL and Redis
pnpm --filter @whin-mkt/api build    # the kit runs the built API code (apps/api/dist)
pnpm load:test                       # defaults: 2 companies × 20,000 people, 20,000 messages, 4 workers
pnpm load:test --people 100000 --messages 100000 --workers 4 --samples 1000 --events 300
```

Options: `--companies`, `--people` (per company), `--messages`, `--workers`, `--samples` (profile
lookups and decisions), `--events`, `--keep` (leave the test subscriber's cursor).
Customer data platform (M21-08), the send path (M20-13) and personalisation decisions (M26-07): `--only core|cdp|channels|decisions` (run one part; default all), `--rt-events`
(page visits for the real-time test, default 500), `--rt-rate` (visits per second, default 50),
`--cdp-events` (events for the batch test, default 20,000).

```
pnpm load:test --only cdp --companies 1 --people 100000 --samples 1000 --rt-events 500 --cdp-events 1000000
```

Personalisation decisions (M26-07): `--samples` decisions of each kind (content block, offer,
recommendations, discount) for one person at a time through `PersonalSendService.valuesFor`; each
kind's 95th percentile must be under 100 ms.

```
pnpm --filter @whin-mkt/api build && pnpm load:test --only decisions --companies 1 --people 20000 --samples 500
```

Each run also saves its numbers to `platform.speed_runs` in your main database: Platform admin →
Background work → **Speed tests** shows the last run of each kind.

- **Never real customers.** It creates its own database `<your database>_load` (for example
  `whinmkt_load`) with generated companies ("Load Test Co 1…") and people (`@example.invalid`,
  fake +91 99 numbers). It refuses `NODE_ENV=production`, and any database host that is not this
  machine unless `--allow-test-server` is given (a test server holding generated data only).
- Generated people stay in `<db>_load` between runs (the next run tops them up). Drop it when done:
  `docker compose exec postgres dropdb -U whinmkt whinmkt_load`.
- Each run writes `qa/load/reports/<time>.md` (not committed) with the machine, the data size, the
  numbers and Pass/Fail per target.

## Results on this Mac (11 Dec 2026)

Apple M4 Pro (14 cores, 24 GB), PostgreSQL 18 and Redis 8 in Docker, 2 companies × 100,000 people.
Full report: [reference-mac-2026-12-11.md](reference-mac-2026-12-11.md).

| Measure | Result | Target | |
| --- | --- | --- | --- |
| Messages per hour, 4 workers | 6.2 million (queueing alone 187 million/h) | 1 million | Pass |
| Messages per hour, 1 worker | 2.3 million | 1 million | Pass |
| Profile lookup p95 | 0.8 ms (3.3 ms without cache) | 50 ms | Pass |
| Event-to-action p95 | 0.98 s (max 1.0 s) | 5 s | Pass |
| Decision p95 | 3.1 ms | 100 ms | Pass |

Event-to-action depends on the 1-second delivery loop and on other open transactions in the same
PostgreSQL server (delivery waits until every older transaction has finished, so it never skips an
event): with another test suite running against the same server it rose to p95 3.0 s, still under 5 s.

## What server the targets need

What the numbers cover: the platform's own work per message (queue, claim, consent read, hand-off).
They do not include a real provider's answer time (an email or WhatsApp API call of 100–500 ms):
real sends run many calls at once per worker, so provider limits, not the server, usually decide
the rate. Rule of thumb from the runs above: one worker process does about 2 million hand-offs per
hour on one fast core, and the database is not the limit at that rate.

| Site | Server | Fits |
| --- | --- | --- |
| Test site today (DigitalOcean, 2 vCPU, 4 GB) | api + 1 worker + PostgreSQL + Redis on one machine | expect roughly a quarter to a third of the Mac's numbers (slower cores, shared with the database): about 0.5–0.8 million messages per hour, profile and decision p95 well under target. Enough for pilots; not the 1 million/hour target |
| 1 million messages/hour | 4 vCPU, 8 GB, with 2 workers (`WHIN_WORKERS=2`), PostgreSQL on the same machine with SSD storage | the target with room for provider waits |
| Several million/hour or many companies | app machine 8 vCPU / 16 GB with 4 workers, and PostgreSQL on its own machine (4 vCPU / 16 GB, managed or self-run), Redis on the app machine | scale workers first, then the database |

The test-server row is an estimate: run `pnpm load:test --allow-test-server` against a test server
loaded with generated data only to replace it with measured numbers (never on the live site's
database).

## CDP results on this Mac (11 Dec 2026, M21-08)

Same Mac, 1 company × 100,000 profiles (each with email, phone, user ID and anonymous ID), 4 workers.

| Measure | Result | Target | |
| --- | --- | --- | --- |
| Lookup by identifier p95 | 4.5 ms first read (2.7 ms cached); email 4.5, phone 4.7, user ID 4.4, anonymous ID 4.5; 0 not found | 50 ms | Pass |
| Real-time segment p95 | 1.45 s at 50 events/s (p50 0.9 s, max 1.5 s; 500 of 500 joined) | 5 s | Pass |
| Batch Events API, 1 million events | 14.6 min (1,138 events/s on average, 4 senders, none refused) | 15 min | Pass (just) |

Notes from the runs:

- **Batch speed falls as `cdp.events` grows.** A short run does about 1,750 events/s (9.5 min per
  million); the full million averaged 1,138/s. The first full run fell to about 450/s because every
  event from a known user looked for that user's earlier anonymous events with no index. Migration
  `1772500000700_cdp-events-waiting-index.sql` adds partial indexes on events still waiting for a
  person (by user ID and by anonymous ID); that fix is what brings 1 million under 15 minutes.
- **Lookup and real-time are sensitive to other database work.** The full run that followed straight
  after building the new indexes on a 264,000-row table (with the database at about 90% CPU) gave
  lookup p95 21 ms and real-time p95 5.06 s (a Fail). A repeat a few minutes later on the same data
  gave the numbers in the table. Real-time waits on the 1-second delivery loop and on older open
  transactions, so a busy database shows up there first.

## What server the CDP targets need

- **Lookup** is far under target on any of the servers below; it is one indexed query per call.
- **Real-time** needs the delivery loop to keep up: on a shared 2 vCPU test server expect p95 of a few
  seconds under steady traffic, and more during a large import. Keep large imports off peak, or run
  them on a separate worker process.
- **Batch, 1 million events in 15 minutes** needs at least 1,111 events/s kept up. This Mac only just
  does it, so the 2 vCPU test server will not (expect roughly 300–450/s, about 40–55 min per million).
  For the target use the "1 million messages/hour" server above or larger (4 vCPU, 8 GB, SSD), with
  PostgreSQL on its own machine once imports of several million a day are normal.

## Send path results on this Mac (11 Dec 2026, M20-13)

```
pnpm load:test --only channels --companies 2 --people 100000 --messages 200000 --workers 4
```

Same Mac (with another builder's test suites running on it), 2 companies × 100,000 people; half of
them gave consent for email, WhatsApp, SMS, push and RCS. Send rules: on, 3 marketing messages a
day and 10 a week per person across all channels, quiet hours 21:00–09:00 on the person's clock
(the run decides as at noon in India), duplicates within 24 hours. Each batch is one of seven
campaigns (its message key), so caps and duplicates are really met. Full report:
[reference-channels-mac-2026-12-11.md](reference-channels-mac-2026-12-11.md).

| Measure | 4 workers, 200,000 messages | 1 worker, 100,000 messages | Target | |
| --- | --- | --- | --- | --- |
| Messages through the Governor, guard and providers per hour | 62.0 million (165,937 allowed and handed over: 51.5 million/h) | 25.9 million (82,977 handed over: 21.5 million/h) | 1 million | Pass |
| Send Governor decision p95 (batch of 100) | 21 ms (p50 7.7 ms; whole guard batch 43.9 ms) | 8.9 ms (p50 6.6 ms; guard batch 19.7 ms) | 100 ms | Pass |
| Over the cap / duplicates / handed twice / ledger vs handed | 0 / 0 / 0 / 165,937 = 165,937 | 0 / 0 / 0 / 82,977 = 82,977 | 0 | Pass |

What the numbers cover: the platform's own decision and hand-off work per message (consent and
country rules, the Governor's lock, counts and ledger row, the practice provider). They do not
include rendering, the job queue (measured by the core run above) or a real provider's answer time;
as for the core run, provider limits rather than the server usually decide the real rate. With 4
workers the Governor's p95 rises (people overlap between batches, so locks wait), still far under
100 ms. The automated test `apps/api/src/modules/channels/governor-concurrency.test.ts` checks the
same guarantee on every test run: 48 overlapping batches at once on five channels never put a
person over the cap and lose no free place, the same key on every channel at once goes once, and a
reference asked six times at once is counted once.

