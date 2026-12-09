# QA Audit Report — WHIN-MKT (10 Dec 2026)

Branch `qa/audit-2026-12-10`, merged to `main` and deployed to mkt.whinerp.com at the owner's request (10 Dec 2026). Full details: `qa/BUG_LEDGER.md` (every finding) and `qa/AUDIT_PLAN.md` (plan, baseline, cycle log).

## Executive summary
- The app was already in good shape: build and all 2,284 tests passed before the audit. Tenant isolation (row-level security on every company table), role checks on all ~700 routes, webhook signatures, upload/XSS defences and outbound-call protections were checked and found sound.
- 22 ledger items. **Fixed and committed: 7** (QA-01, 03, 04, 05, 06, 12, plus the QA-13 test). **Need the owner's decision: 11.** The rest: 1 won't-fix, 1 flaky, 2 unverified or open.
- The most serious real bug was **privacy**. Erasing a person left their email and phone in the send history, journey events and messaging records. Fixed and independently verified. Some copies remain that need a database change or a product decision (QA-02, QA-20, QA-21, QA-22).
- The one bug a stranger could exploit on the live site was an **open redirect after sign-in** (QA-03). Fixed.
- The most important open product gap is that **standalone email sends skip the approval limits** (QA-14, P2). Approval limits only apply to campaigns today.
- Not claimed: that the app is bug-free. The audit concentrated on the highest-risk areas, so some areas were not reviewed (listed below).

## Architecture reviewed
pnpm monorepo, Node 24:
- `apps/api`: NestJS 12, Postgres 18 with row-level security, 70 SQL migrations, Better Auth plus its own identity code, about 700 routes in 53 controllers.
- `apps/web`: Next.js 16 / React 19, proxying `/api`.
- `packages/whin-ui`: the UI kit.
- Redis and Mailpit run in Docker. All external providers are mocked locally; AI is forced to the fake provider in tests.

## Methodology and agents
1. **Recon and baseline** (orchestrator): repo map, environment safety check (all local targets are 127.0.0.1), build and full test run.
2. **Audit agents**, read and run only, no source edits, localhost only. They ran in small batches because of the owner's usage limit:
   - Batch 1: Security, Backend.
   - Batch 2: one combined agent for test coverage, frontend and performance.
3. **Fix loop** (orchestrator): reproduce, write a failing regression test, fix, run the related test files, commit one fix per commit.
4. **Fresh verifier** for the P1 fix (QA-01). It saw only the ledger entry and the commit.
5. **Full regression**: build and the full test suite.

## Baseline vs final

| Check | Command | Baseline | Final |
| --- | --- | --- | --- |
| Lint | — | No linter in the repo | No linter in the repo |
| Typecheck and build | `pnpm build` | Pass | Pass |
| Workflow tests | `pnpm test` (node --test) | 13/13 | 13/13 |
| whin-ui | vitest | 219/219 | 219/219 |
| web | vitest | 651/651 | 653/653 |
| api (real test database) | vitest | 1401/1401 (110 files) | 1404/1404 (111 files) |
| End-to-end browser suite | — | None exists | None exists (see recommendations) |

Logs: `qa/baseline-*.log`, `qa/final-*.log`.

Two web tests timed out once under full parallel load and passed on rerun (QA-11).

## Tests added
Each fix test was confirmed to fail before its fix. The QA-13 test was confirmed to fail when the lock check is removed.

- **API integration (4):**
  - QA-01 erasure sweep.
  - QA-04 social webhook and payment webhook non-object bodies.
  - QA-13 two simultaneous schedules.
- **API unit (1):** QA-05 pinned SMTP address.
- **Web (2):** QA-03 redirect cases, QA-12 resend guard.

Critical-workflow coverage, from the coverage agent: about 160 integration tests touch the six critical workflows. Roles are tested over every route. The gaps are listed in the coverage agent's top-10 (ledger QA-14, QA-19 and the recommendations below).

## Defects by severity

| Severity | Found | Fixed | Verified | Needs approval | Other |
| --- | --- | --- | --- | --- | --- |
| P1 | 3 (QA-01, 02, 20) | 1 | 1 | 2 | — |
| P2 | 6 (QA-03, 14, 15, 16, 21, 22) | 1 | — | 5 | — |
| P3 | 11 | 4 (QA-04, 05, 06, 12) | — | 4 (QA-07, 08, 17, and QA-18 open) | QA-09 unverified, QA-11 flaky, QA-19 open |
| — | QA-10 (won't fix), QA-13 (test added) | | | | |

## Security findings
- **Fixed:**
  - QA-03: open redirect after sign-in.
  - QA-05: SMTP host DNS rebinding. The live site was already protected by pilot mode.
  - QA-06: nodemailer advisories, patched to 10.1.4.
- **Open:**
  - QA-07: transitive dependency advisories. A high-severity unzipper advisory via exceljs is likely not exploitable, but the fix needs a breaking-range override.
  - QA-08: SMTP port allow-list.
- **Clean:**
  - Row-level security forced on every company table; the app role has no bypass.
  - Default-deny route guard.
  - Constant-time webhook signatures with replay windows.
  - SVG and upload sanitising; sandboxed HTML previews.
  - SSRF pinning on HTTP calls.
  - No secrets in the 668-commit git history.

## Performance findings
All need database indexes or schema changes, so they are listed for approval:
- QA-15: contacts search scans the whole company.
- QA-16: sends and broadcasts lists count message rows on every load.
- QA-17: audit-log actor filter, tracking retention indexes, CRM lookup, import updates.
- Clean: outbound calls all have timeouts, list endpoints are capped, client bundles are small.

## Remaining issues and risks
- **Privacy:** some personal data still outlives an erasure:
  - QA-02: provider open/click history, missed calls, qualifying runs, orders.
  - QA-20: typed form answers.
  - QA-21: a trigger re-adds the address on a later open.
  - QA-22: contacts merged before erasure.

  These matter for DPDP and UAE PDPL erasure requests from real people.
- **Approval limits:** they don't cover standalone email, WhatsApp/SMS or push sends (QA-14).
- **Performance:** search and lists will slow down with large contact counts (QA-15, QA-16).

## Blockers and untested areas
- **Out of scope:** the live server itself. No probing of the droplet; only the deploy requested by the owner.
- **Not reviewed in depth (budget):**
  - Agency brand scoping in every service (spot checks passed).
  - The platform admin TOTP lockout.
  - CSV exports beyond the two protected writers.
  - The AI and agent paths, which were not exercised because the local dev server has a real AI key.
- **No end-to-end browser suite exists.** Only sign-in screenshots at 390 and 1440 px were taken, with no console errors.

## Items needing the owner's approval
1. **QA-02, QA-21:** a migration so erasure can clear the remaining tables, and stop the journeys trigger re-adding addresses.
2. **QA-20:** what form answers keep after erasure. The surveys rule WD-217 is a model. Ideally confirm with the advisor.
3. **QA-22:** erasure should also cover contacts merged into the person.
4. **QA-14:** approval limits on standalone sends. Either refuse over-limit sends, or send them to the Inbox for approval.
5. **QA-15, QA-16, QA-17:** search and list performance indexes and counters (a migration).
6. **QA-07:** dependency overrides: unzipper 0.12.x and uuid 11 under exceljs, after an import/export test.
7. **QA-08:** limit custom SMTP ports to 25, 465, 587 and 2525.

## Recommended next steps
1. Decide items 1–4 above. Privacy first, because testers' contacts are real people.
2. Add a small Playwright end-to-end suite for the six critical workflows at 390 and 1440 px. playwright-core and Chromium are already on the machine.
3. Add the remaining coverage-agent tests: segment preview masking, Agency scheduling on another brand's segment, TOTP lockout, pilot refusing live SMS/WhatsApp, webhooks for a disabled company.
4. Add a linter (none exists), and a CI job running `pnpm build` and `pnpm test`.

## Round 3: "fix the rest" (10 Dec)
Branch `qa/rest-2026-12-10`. Build passes; full suite 2,296/2,296 (node 13, whin-ui 219, web 655, api 1,409).
- **QA-14:** a send outside a campaign that is over the sender's audience limit is now refused (`send_over_limit`) for email, WhatsApp/SMS broadcasts and push. There is no Inbox approval flow yet (WD-226).
- **QA-15/16/17:** migration 1770800000000 adds pg_trgm search indexes and retention indexes. List counts now take one pass. The audit actor list uses a skip scan. The CRM lookup works by id. Import duplicate updates are batched. Per-send counters are left for later.
- **QA-07:** unzipper 0.12 and uuid 11 overrides under exceljs. The high advisory is gone. 5 moderate glob/minimatch advisories remain in tooling and need major upgrades.
- **QA-08:** custom SMTP ports are limited to 25, 465, 587 and 2525.
- **QA-09:** push claim aligned with the email dispatcher.
- **QA-18:** the home page shows a notice when figures fail to load.
- **QA-19:** weak assertions tightened. TOTP lockout test added.
- **QA-24:** erasure finds held form answers by phone and email too.
- **QA-11:** could not reproduce in 4 full runs.

## Final round (10 Dec)
Branch `qa/final-2026-12-10`.
- **QA-07:** `pnpm audit` reports no known vulnerabilities. node-pg-migrate went to 9.0.1, and glob/minimatch overrides were added. archiver never calls glob.
- **QA-16:** a finished send keeps its final totals (migration 1770900000000), so the lists count only sends still running.
- **QA-14:** a send outside a campaign that is over the sender's limit now waits for approval in the Inbox, instead of being refused (migration 1771000000000, WD-227). This applies to email, WhatsApp/SMS and push. The send page shows "Awaiting approval", and the Inbox links to the send.
- QA-11 (flaky web tests) is still not reproduced. No open defects remain.
