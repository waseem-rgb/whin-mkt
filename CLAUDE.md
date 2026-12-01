# CLAUDE.md — how to work in the WHIN-MKT repo

You are building WHIN-MKT, the marketing platform of WHINERP (sits beside WHIN-Finance, WHIN-CRM, WHIN-HR). Markets: India and UAE first.

## Read first
- `docs/REQUIREMENTS.md` — what to build. `docs/PRODUCT_PLAN.md` — why.
- `docs/WORKFLOW.md` — how to build. **Follow it exactly.**
- `docs/adr/0001-stack.md` — the stack, ports and conventions.
- `tracker/stories.json` — the stories and their acceptance criteria. Never edit statuses by hand; use the commands.
- `design/` — WHINERP UI/UX Handbook and Finance UI guidelines. The design rules are not optional.
- `tools/workspace/public/prototype/` — clickable prototype; the target look and flow for every module.
- WHIN-Finance (`~/Projects/whinora-finance`) is the reference implementation: when unsure how to do something (sign-in, Inbox, audit, outbox, i18n), look at how Finance did it and do the same.

## How we work: autopilot (owner decision, 1 Dec 2026)
Work in autopilot as `~/Projects/whin-prompts/autopilot.md` describes, adapted to this repo:
- Per module: plan the stories, build them (shared-core changes first; up to 2–3 parallel builders in their own copies), then a **fresh** system test by reviewers who did not build it, fix rounds (at most 3), then merge to `main` locally.
- Use the tracker commands for every story (`story start/built/done`, `module review/close`). The module gate holds: finish a module before starting the next.
- Report to the owner once per module, in plain words: what users can now do, the tracker %, the hand-test guide, working decisions taken.
- Everything is built, reviewed and fixed **locally first**; deployment is a separate later phase.
- Stop and ask the owner only when: a legal/compliance rule is uncertain (record a conservative working decision otherwise), fix rounds run out, something would touch production, real provider credentials, payments or real people, or a rule below would be weakened.

## The story loop
1. `pnpm story next` → read the story and its acceptance criteria.
2. `pnpm story start <id>` → you are now on `story/<id>-<slug>`.
3. Build only what the story asks. Commit as `<id>: what changed`.
4. Add the story's section to the module hand-test guide in `docs/testing/` (steps + expected result a non-developer can follow).
5. `pnpm test` must pass (it needs the database: `pnpm start:all` or `docker compose up -d --wait`). Then `pnpm story built <id>`.
6. Merge to main: `git checkout main && git merge --no-ff <branch> -m "Merge story <id>"`, then `pnpm story done <id>`.
7. When all stories in the module are Done: `pnpm module review <Mxx>`, fresh reviewers, fixes via `pnpm story fix <id> "issue"`.
8. A person runs the hand-test guide on localhost and sets `Result: Passed`. Then `pnpm module close <Mxx>`.

## Rules for code
- `main` must always run: `pnpm start:all` (web http://localhost:3200, API :4200, workspace :5180) and `pnpm test`; `pnpm build` must type-check.
- UI: build screens from `@whinora/whin-ui` components; WHIN tokens only (`var(--brand)`, `var(--sp-4)`…), handbook status words, EN/AR/HI via `t()`, Arabic RTL, light/dark, 1440/834/390. Missing component → add it in `packages/whin-ui/src/mkt/` (never edit the copied Finance files; refresh them with `pnpm sync:whin-ui`).
- API: routes under `/v1`; errors only through `ApiError` (codes with EN/AR/HI text in `errors/messages.ts`); permissions checked in the API.
- Database: SQL migrations in `apps/api/migrations` (`<timestamp>_<name>.sql`); every company-owned table has `tenant_id` and calls `app.enable_tenant_isolation`; the API role `whinmkt_app` gets only the grants it needs.
- Country rules (consent, quiet hours, sender rules, rates) come from the country-pack engine — never hard-coded per screen.
- Every send passes the Compliance guard. Every create/update/delete/send writes the audit log.
- AI suggestions use the AI chip pattern; agents act only through registered tools with limits.
- Every external system (Finance, CRM, WhatsApp, SMS, email, ads) needs a local mock so stories can be tested on localhost.
- No secrets in git; use `.env` (copy `.env.example`).
- Summaries for the owner: short, plain language.

## Current state
- Stack accepted in ADR-0001 (M00-02): pnpm, Node 24, Next.js + NestJS + PostgreSQL, whin-ui copied from Finance.
- Start the next session with: `pnpm tracker`.
