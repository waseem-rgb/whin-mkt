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

- Each run takes the loop's lease in `platform.loops`, so a loop runs on one process at a time across servers; a crashed process's lease runs out (10 minutes by default, `leaseMs`).
- `once: true` runs once after start; `concurrent: true` runs on every worker with no lease (the job queue).
- Each run's start, duration, result and error are kept. Platform admin › Background work shows them; a loop not started for 3× its interval is **Overdue**.
- On SIGTERM a process stops starting runs and waits up to 30 s for the runs in progress.

## Job queue (M19-02)

One-off work with retries that survives restarts (`platform.jobs`).

```ts
registerJobHandler({ type: 'email.retry-send', maxAttempts: 5, run: async (payload, { client, tenantId, attempt }) => { … } });
await jobs.enqueue({ type: 'email.retry-send', tenantId, payload, runAt, idempotencyKey: `retry:${messageId}` });
```

- An idempotency key is accepted once (a second enqueue returns the first job).
- Workers claim due jobs with `FOR UPDATE SKIP LOCKED` (never twice); a job with a company runs inside that company's transaction (row-level security applies).
- A failure waits 30 s, 1, 2, 4… minutes (at most an hour) and tries again; after the last try the job is **Failed** with its error. Platform admin › Jobs lists them; Try again / Cancel are in the platform audit log.
- Done and cancelled jobs are deleted after 30 days.
