# Load-test kit (M19-06)

Repeatable checks of the blueprint's numbers (docs/plans/ai-suite-blueprint.md). Each module that adds
send, profile, event or decision work runs it before the module closes.

| Measure | Target | What runs |
| --- | --- | --- |
| Messages queued and handed to the provider per hour | ≥ 1,000,000 | messages queued into the job queue (`platform.jobs`) in batches of 1,000, claimed by N workers (`JobsService.runDue`); each reads the person's consent (cached) and hands the message to a mock provider in memory |
| Profile lookup p95 | ≤ 50 ms | `ContactProfileService.summary` (cached; the first read without cache is shown too) |
| Event-to-action p95 | ≤ 5 s | `EventLogService.publish` → the delivery loop at its live 1-second interval → a subscriber |
| Decision p95 | ≤ 100 ms | `ComplianceGuardService.check` for one email marketing send |

## Run it

```
docker compose up -d --wait          # PostgreSQL and Redis
pnpm --filter @whin-mkt/api build    # the kit runs the built API code (apps/api/dist)
pnpm load:test                       # defaults: 2 companies × 20,000 people, 20,000 messages, 4 workers
pnpm load:test --people 100000 --messages 100000 --workers 4 --samples 1000 --events 300
```

Options: `--companies`, `--people` (per company), `--messages`, `--workers`, `--samples` (profile
lookups and decisions), `--events`, `--keep` (leave the test subscriber's cursor).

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
