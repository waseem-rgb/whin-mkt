# QA Audit Plan — WHIN-MKT (branch `qa/audit-2026-12-10`)

Shared memory for this audit. Updated as the audit runs.

## Section 0 (filled by the orchestrator from the repo)

- **What it does:** multi-company marketing platform (India, UAE): contacts and consent, segments, campaigns, email/WhatsApp/SMS/push sends through a compliance guard, journeys, content, pages/forms, leads, ads, spend, analytics, AI agents/copilot, platform admin portal.
- **Roles:** guest/public (token links, forms, webhooks), Owner, Marketing manager, Marketer, Viewer, Agency (assigned brands only), AI agent, Platform admin (TOTP).
- **Critical workflows:**
  1. Sign up / sign in (email code) / password reset / invitations / company switch
  2. Tenant isolation and role permissions (company A ↔ company B; Agency brand scoping; Viewer no contacts)
  3. Contacts: create, import, consent, preference/unsubscribe links (public)
  4. Segments → campaign → email send through the compliance guard (consent, quiet hours, approval limits)
  5. Public endpoints: forms, site leads, webhooks, tracking, surveys, push
  6. Platform admin portal (TOTP) and pilot mode
- **Run locally:** `docker compose up -d --wait`, `pnpm start:all` (web :3200, API :4200). Tests: `pnpm test` (uses a separate test DB; AI forced to `fake`, identity mail to recorded SMTP).
- **External services:** all mocked locally (Mailpit SMTP sink, fake AI, mock channel/ads/CRM providers).
- **Production indicators:** server `/opt/whin-mkt/.env.prod` on the droplet (never touched). Local `.env`: every host is 127.0.0.1/localhost (verified). `AI_PROVIDER=cerebras` locally with a real key → audit must not run the dev server's AI paths; tests use `fake`.
- **Out of scope:** the live droplet, deploy scripts' remote actions, real provider APIs.

## Stack (verified)
pnpm monorepo, Node 24. `apps/api` NestJS 12 + pg + node-pg-migrate (70 migrations, RLS tenant isolation via `app.enable_tenant_isolation`), Better Auth + own identity code. `apps/web` Next.js 16 / React 19. `packages/whin-ui` (copied from WHIN-Finance). vitest everywhere. Postgres 18, Redis 8, Mailpit in docker compose. No CI config, no Playwright E2E suite (playwright-core is used only by the API for screenshots/rendering).

## Size
53 controllers, ~714 routes, ~205 test files (API 110, web 67). 17 modules already had a system test + review (`docs/reviews/`). Known can-wait gaps: `docs/KNOWN_GAPS.md` (not re-reported unless worse than described).

## Budget constraint (owner standing rule)
Owner is on a weekly usage limit: at most 1 builder + 1 reviewer agent at a time, ~40 tool calls per reviewer. So the five audit areas run **in pairs, not all five at once**, with tight briefs; the orchestrator fixes defects itself; one fresh verifier for the P0/P1 fixes as a batch.

## Agent assignments (read + run only, no source edits)
| Batch | Agent | Area |
| --- | --- | --- |
| 1 | A4 Security | tenant isolation/IDOR, roles, public token endpoints, auth, platform admin, SSRF, uploads, secrets in git history, `pnpm audit` |
| 1 | A2 Backend | business logic, validation, status codes, transactions, idempotency/races on sends, imports, webhooks |
| 2 | A3 QA/coverage + A1 Frontend | test gaps for critical workflows, weak tests; UI on critical pages (sign-in, contacts, send) at 390/1440 |
| 2 | A5 Performance | unbounded queries, N+1, missing indexes, timeouts on external calls |

## Cycle log
- Cycle 1 — Phase 1 baseline done (see BUG_LEDGER / report).

## Phase 1 baseline (2026-12-10, before any change)
| Check | Command | Result |
| --- | --- | --- |
| Lint | — | No linter configured in the repo (none run) |
| Typecheck + build | `pnpm build` (api: `tsc -p tsconfig.check.json && nest build`; web: `next build`) | Pass (21 s) |
| Workflow/workspace tests | `pnpm test` step 1 (node --test) | 13/13 pass |
| whin-ui | vitest | 25 files, 219/219 pass |
| web | vitest | 67 files, 651/651 pass |
| api (integration, real test DB) | vitest | 110 files, 1401/1401 pass |
| E2E | — | No Playwright E2E suite exists |
Logs: qa/baseline-build.log, qa/baseline-test.log.

- Cycle 1: batch 1 (Security, Backend) running.
- Cycle 1, batch 1 done: Security (A4) and Backend (A2) reported. Fixed QA-01, QA-03, QA-04, QA-05, QA-06 (5 commits). Needs approval: QA-02, QA-07, QA-08.
- Cycle 1, batch 2 running: one combined agent for QA coverage (A3), Frontend (A1, static + optional screenshots) and Performance (A5), to stay within the usage limit. Next: fresh verifier for QA-01 (P1), then full regression.
- Cycle 1, batch 2 done (combined A1/A3/A5). Fixed QA-12, added QA-13 test. Needs approval: QA-14 (P2 approval limits on standalone sends), QA-15/16/17 (indexes/schema).
- Next: fresh verifier for QA-01 (only P1 fix), full regression, then (owner request 10 Dec) merge to main, push origin main, deploy to mkt.whinerp.com.
- 10 Dec: QA-01..06, 12, 13 merged to main, pushed and deployed (release 82c18c7).
- Follow-up (owner approved 10 Dec): QA-02, 20, 21, 22 on branch qa/erasure-followup (6e2bdb7). Fresh verifier: NOT VERIFIED (held answers missed, QA-23) → fixed, test extended (fails on 6e2bdb7), full suite 2291/2291 + build pass. Then merge, push, deploy with migration 1770700000000.
- 10 Dec: erasure follow-up merged, pushed, deployed (release ef53697, migration 1770700000000).
- "Fix the rest" (owner, 10 Dec) on branch qa/rest-2026-12-10: QA-07, 08, 09, 14, 15, 16, 17, 18, 19, 24 fixed; QA-11 not reproduced. Build + full suite 2296/2296 pass. Migration 1770800000000 (pg_trgm + indexes).
- 10 Dec: round 3 merged, pushed, deployed (release e0b7410). Final round on qa/final-2026-12-10 (owner: "fix the remaining issue and deploy"): QA-07 advisories cleared, QA-16 stored totals (migration 1770900000000), QA-14 Inbox approval (migration 1771000000000, WD-227).
