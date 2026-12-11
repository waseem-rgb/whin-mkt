# Platform core (M19): background loops, job queue, event log, cache

Developer notes for the parts every module builds on. The decision behind them: keep the current
stack (one NestJS code base, PostgreSQL) and add each part behind an interface (docs/plans/ai-suite-blueprint.md §2).

## Processes (M19-01)

| `PROCESS_ROLE` | Runs | Used by |
| --- | --- | --- |
| `all` (default) | web routes and every background loop | local development (`pnpm start:all`), one-server sites |
| `api` | web routes only | the live site's `api` service |
| `worker` | background loops only (`apps/api/src/worker.ts`, `pnpm --filter @whin-mkt/api start:worker`) | the live site's `worker` service (scale it up as needed) |

Tests never run loops (they call the work directly).

## Background loops (M19-01)

A module registers its periodic work instead of starting a timer:

```ts
registerLoop({ name: 'email.dispatch', everyMs: 5_000, firstAfterMs: 5_000, run: () => this.runEverywhere() });
```

- Each run takes the loop's lease in `platform.loops`, so a loop runs on one process at a time across servers. The lease is renewed every third of its length while the run goes on, so a long run is never taken over by a second worker; a crashed process's lease runs out (`leaseMs`; by default 30 intervals, at least 1 and at most 10 minutes, so a 1-second loop's lease is 1 minute).
- `once: true` runs once after start; `concurrent: true` runs on every worker with no lease (the job queue).
- Each run's start, duration, result and error are kept. Platform admin › Background work shows them; a loop not started for 3× its interval is **Overdue** (for a loop that runs more often than once a minute: not started for the longest of 3 intervals, 1 minute and its lease). A loop that is busy under a lease it still holds is never Overdue; it shows as running.
- On SIGTERM a process stops starting runs, asks the loops to finish their current item (the job queue puts the jobs it claimed but has not started back to waiting), waits up to 30 s for the runs in progress, then gives back every lease it holds so another worker takes over at once. This happens in `onModuleDestroy`; the database pool closes last (`onApplicationShutdown`), so the runs can still record their results.

## Job queue (M19-02)

One-off work with retries that survives restarts (`platform.jobs`).

```ts
registerJobHandler({ type: 'email.retry-send', maxAttempts: 5, run: async (payload, { client, tenantId, attempt }) => { … } });
await jobs.enqueue({ type: 'email.retry-send', tenantId, payload, runAt, idempotencyKey: `retry:${messageId}` });
```

- An idempotency key is accepted once per company (a second enqueue by the same company returns the first job; two companies may use the same key; site-wide jobs share one key space).
- Workers claim due jobs with `FOR UPDATE SKIP LOCKED` (never twice), 5 at a time; each job's lock is set again just before it runs and the batch's locks are renewed while it runs, so a long batch is never taken over by another worker. A job with a company runs inside that company's transaction (row-level security applies).
- A running job whose worker died is picked up again once its lock runs out, unless that was its last try: then it is **Failed** ("The worker stopped during the last try"). On SIGTERM a worker finishes the job in progress and puts the jobs it claimed but did not start back to waiting.
- A failure waits 30 s, 1, 2, 4… minutes (at most an hour) and tries again; after the last try the job is **Failed** with its error. Platform admin › Jobs lists them; Try again / Cancel are in the platform audit log (the change and its audit entry are one transaction).
- Done and cancelled jobs are deleted after 30 days.

## Event log (M19-03)

Every customer action is written once to `eventlog.events` (per company, row-level security): name,
person, properties, source, the person's consent per purpose at that moment (`consent`), time and a
sequence number. Modules react to events by subscribing instead of polling their own tables.

- **Publishing.** Existing actions publish through database triggers, in the transaction that records them: the contact timeline (`contacts.events`: `contact.created`, `consent.changed`, `form.submitted`, `lead.received`, `<channel>.sent/delivered/opened/clicked`, `page.viewed`, `purchase.made`, `event.registered`, `survey.answered`, `segment.entered` / `segment.left` (M21-06), otherwise `contact.<type>`), contact changes (`contact.changed` with the changed field names only, `contact.erased`), new leads (`lead.created`), email provider events (`email.provider_<type>`) and WhatsApp / SMS provider events (`<channel>.delivered/read/failed`). New code may call `EventLogService.publish(client, tenantId, { name, contactId, properties, source })`.
- **Subscribing.** `registerSubscriber({ name, handle: async (event, client) => … })`. The `eventlog.deliver` loop (every second) hands each company's events to each subscriber in order (`(tx, seq)`: only finished transactions are read, so a late commit is never skipped), at least once, inside the company's transaction. Each subscriber's place per company is in `eventlog.cursors`. A handler that throws stops only that subscriber for that company; it retries the same event after 30 s, 1, 2, 4… minutes. Handlers must be idempotent. Work that must happen only once the delivery has committed (e.g. calling other modules' handlers) goes through the third argument: `handle: async (event, client, hooks) => hooks.afterCommit(() => …)` — it runs after the commit, never on a rollback, and an event retried after a failure queues it again only on the try that succeeds (M21-06 fix round 1).
- **Waits for the oldest open transaction.** Delivery reads only events of transactions that finished before the oldest write transaction still open in the **whole database** began (`pg_snapshot_xmin`), so a late commit is never skipped. The cost: one long open write transaction anywhere (any company, any module, a `psql` session) delays every company's events until it ends; nothing is lost. Keep write transactions short; long work (imports, big recomputes) commits in batches. Platform admin › Background work shows the age of the oldest open write transaction (`eventlog.oldest_open_transaction_seconds()`, warning above a minute); RUNBOOK §5 says how to find and end it.
- **Subscribers today.** `journeys` (timeline events into the journey outbox; the old trigger stays as the fast path, and `journeys.capture` keeps one copy) and `leads.scoring` (opens, clicks, page views, forms, purchases and attendance re-score the person at once).
- **Privacy.** Erasure blanks the person's events (`{"erased": true}`); `eventlog.retention` deletes events older than the country pack's `privacy.eventRetentionDays` (WD-236).
- Platform admin › Background work lists each subscriber's companies, events delivered and companies retrying.

## Cache (M19-04)

`CacheService.wrap(tenantId, key, ttlMs, load)` puts Redis (`REDIS_URL`) in front of a read; without
Redis (tests, `REDIS_URL` empty) or when Redis fails, `load()` answers, so the results are always the
same. Keys are `mkt:<company id>:<key>`: a key without the company is refused.

- Cached now: a person's profile summary (`ContactProfileService.summary`, `GET /v1/contacts/:id/profile`), 60 seconds at most. Consent for the Compliance guard (`ConsentService.forCompliance`) is **never** cached (fix round 1): a send decision always reads the database, so a withdrawal counts the moment it commits. Do not cache anything a send decision depends on.
- A clear that arrives while a value is being read from the database stops that value from being stored (a per-key guard in each process), so an old value never lands after the clear.
- Clearing: any change to a contact or to its consent records sends `NOTIFY mkt_cache '<company>:<contact>'` from the database when it commits; every API and worker process listens and clears that person's keys. If the listening connection drops, or a clear (DEL) fails, the cache is skipped for the longest time-to-live in use (60 s), so anything that may be stale has run out before it is read again; the connection is made again at once.
- The client (`cache/redis-client.ts`) is a small RESP client (GET, SET PX, DEL, PING) with a 250 ms time-out; a failed read or write turns the cache off for 5 seconds; a failed clear for the time-to-live.

## Live site: api and worker services (M19-05)

`deploy/docker-compose.prod.yml` runs the same API image twice: `api` (`PROCESS_ROLE=api`, web routes)
and `worker` (`PROCESS_ROLE=worker`, `node dist/worker.js`), plus `redis` (the cache, nothing kept on
disk). The worker count is `WHIN_WORKERS` at deploy time (default 1) or `docker compose up -d --scale worker=N`.

| Check | Answers |
| --- | --- |
| `GET /health` | 200 while the database answers; `checks.worker` says `ok` or `stale` (shown only: the API serves without workers) |
| `GET /health/worker` | 200 `{status: ok, loops, overdue, jobsLastRunSecondsAgo}` when no loop of this code is overdue (see above: a busy loop with its lease is not overdue) and `jobs.run` started in the last minute or is busy with a long job; else 503 `stale`. Counts only |
| worker container health | the file `WORKER_HEARTBEAT_FILE` was touched in the last 90 s (each run touches it, at most every 10 s) |

`deploy/scripts/release.sh` builds, starts PostgreSQL, Mailpit and Redis, migrates once, starts api and
worker, then waits for `/health/worker`. Rollback restores both; to a release without a worker service
it skips the worker (`has_worker`). A rollback to before M19 leaves the event-log triggers writing with
no retention loop and no event-log erasure: RUNBOOK §3 gives the daily purge and erasure commands.


## Load tests (M19-06)

`pnpm load:test` (qa/load/run.mjs) measures the blueprint numbers on a separate `<db>_load` database
with generated data and writes a report per run. Results on the Mac and the server sizes the targets
need: [qa/load/README.md](../../qa/load/README.md).

## Data region (M19-07)

`tenant.companies.data_region` (india; uae/eu/us coming) and `providers_outside_region` (default on).
`modules/tenant/data-region.ts` holds where each provider processes data (`emailProviderLocation`,
`messagingProviderLocation`, `adsPlatformLocation`, `pushProviderLocation`, `locationOfCode` for AI)
and the one rule `processingAllowed`. Messaging sends, email deliveries (`SendsService.deliver`),
the email channel test send (refused with the gate reason `email_region_not_allowed`), ad audience
uploads (new people only; removals always go through) and live pushes refuse a provider outside the
region with `region_not_allowed` unless allowed; AI uses the same rule with the
platform's `ai_processing` (WD-228). A new provider must declare its location there. WD-237.
