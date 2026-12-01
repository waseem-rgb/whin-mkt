# ADR-0001: Technology stack

- Status: **Accepted** (story M00-02, 1 Dec 2026)
- Date: 1 Dec 2026

## Context

WHIN-MKT must look and behave like WHIN-Finance, share sign-in and the Inbox, and exchange data with Finance and CRM. WHIN-Finance (`~/Projects/whinora-finance`, live as a pilot since 30 Nov 2026) is a pnpm monorepo: NestJS API, Next.js web app, PostgreSQL, Redis, Better Auth, vitest and Playwright. Using the same stack means one way of working, shared know-how and an almost identical deployment later.

## Decision

| Layer | Choice | Why |
| --- | --- | --- |
| Runtime and repo | Node.js 24, pnpm workspace (`apps/*`, `packages/*`) | Same as Finance |
| Front end | Next.js 16 (`apps/web`), React 19, TypeScript; Webpack in development | Same as Finance (Webpack avoids Safari's stale stylesheets) |
| Design | `@whinora/whin-ui` **copied** into `packages/whin-ui` from Finance (owner decision, 1 Dec 2026), refreshed with `pnpm sync:whin-ui`; WHIN-MKT's own components in `packages/whin-ui/src/mkt/` | Same look; WHIN-MKT stays self-contained |
| API | NestJS 12 (`apps/api`), one modular app; each WHIN-MKT module is a Nest module under `src/modules/<name>` | Same as Finance; modules can be split into services later |
| API conventions | Routes under `/v1`, health at `/health`, `/health/live`, `/health/ready`; one error format `{ error: { code, message, fields?, requestId } }` in EN/AR/HI; `X-Request-ID` on every answer; settings checked at start-up | Same as Finance (API-06, UI-04) |
| Browser → API | Only through the web app's `/api/...` proxy (same origin, no CORS) | Session cookies never go to another site |
| Database | PostgreSQL 18; SQL migrations with node-pg-migrate (`apps/api/migrations`); API logs in as `whinmkt_app`; company separation by row-level security (`app.enable_tenant_isolation`) | Same as Finance (tenant isolation in the database, not only in code) |
| Queue and events | Postgres outbox table first (as in Finance); Redis available for caches and rate limits. A durable workflow engine for journeys (e.g. Temporal) is decided in M09 with its own ADR | Start simple; journeys need "never lose, never double-send" (M09-04) |
| Analytics | PostgreSQL first; a columnar store (e.g. ClickHouse) only when M10 volumes need it (own ADR) | Avoid a second database before it is needed |
| Sign-in | Better Auth, as in Finance. Local mode (M00-04): email + password + a 6-digit code by email; WHINERP SSO plugs in later (docs/integrations/whinerp-sso.md) | Same as Finance |
| Email (local) | Mailpit test mailbox (`:8026`) | Nothing reaches a real inbox while building |
| Tests | vitest (API, web, whin-ui), Node test runner (workflow tools); `pnpm test` runs all | Same as Finance |
| Hosting | **Decided later**, after every module is built, reviewed and fixed locally (owner decision, 1 Dec 2026). Expected: Finance's pattern (containers, India and UAE regions) | Local first |

### Local ports (beside WHIN-Finance)

| Part | WHIN-MKT | WHIN-Finance |
| --- | --- | --- |
| Web app | 3200 | 3000 |
| API | 4200 | 4000 |
| Build workspace (tracker, docs, prototype) | 5180 | — |
| PostgreSQL | 5434 | 5433 |
| Redis | 6381 | 6380 |
| Test mailbox | 8026 (SMTP 1026) | 8025 |

## Consequences

- `pnpm start:all` starts Docker services, runs migrations and starts API, web and workspace; `pnpm stop:all` stops them (only this repo's processes).
- The old zero-dependency server stays only as the build workspace (`tools/workspace/`); SQLite is gone.
- Finance UI fixes reach WHIN-MKT only when someone runs `pnpm sync:whin-ui`; `packages/whin-ui/SOURCE.md` records the Finance commit copied.
- Integrations with real Finance and CRM come through local mocks first (M00-10).

## Known gaps (from the M00-02 review)

- ~~The web app's `/api` proxy passes on the browser's own `X-Forwarded-For`~~ — fixed in M00-04: the proxy no longer passes it on and the API takes the address from its connection. The real visitor address behind a hosting proxy is in docs/KNOWN_GAPS.md.

## Builder copies

Parallel builders work in their own copies (`git worktree add ../whin-mkt-<x>`), each with its own `.env`: different `WEB_PORT`, `API_PORT`, `WORKSPACE_PORT` and database name in `DATABASE_URL`/`DATABASE_APP_URL` (e.g. `whinmkt_a`). They share the Docker services; `pnpm db:migrate` creates the copy's database the first time. The lead records stories with `pnpm story start <id> --no-checkout`.
