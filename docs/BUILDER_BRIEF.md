# Builder brief (for every parallel builder)

You build ONE story in your own copy of the repo (a git worktree such as `~/Projects/whinora-marketing/whin-mkt-c`). The lead gives you the story id, the copy, its ports and anything special. Everything below always applies.

## Your copy and what you may touch
- Work only inside your copy. Never touch the main folder (`whin-mkt`) or other copies.
- Your copy's `.env` has its own ports and database (`whinmkt_<x>`). `pnpm start:all` in your copy starts Docker (shared, already running), installs packages, migrates, seeds and starts your API, web app and workspace.
- To restart your servers, stop only processes listening on YOUR ports whose working folder is inside your copy (`lsof -a -p <pid> -d cwd`). **Never** run `pnpm stop:all`, `docker compose stop/down`, or anything that stops shared services.
- Do not run `pnpm build`, `nest build` or `next build` (they break running dev servers); type checks are enough: `pnpm --filter @whin-mkt/api exec tsc -p tsconfig.check.json` and `pnpm --filter @whin-mkt/web exec tsc --noEmit -p tsconfig.json`.
- Never edit `tracker/stories.json`, never run `pnpm story …` / `pnpm module …`, never push, never merge into main. Commit on your branch only.
- Before your self-check: `git merge main` (main moves while you work), resolve conflicts keeping both sides' intent, re-run tests.

## Read first
`CLAUDE.md`, `docs/adr/0001-stack.md`, `docs/WORKFLOW.md` (Definition of Done), `docs/REQUIREMENTS.md` (your module), `docs/KNOWN_GAPS.md`, `docs/compliance/working-decisions.md` when rules are involved, and the existing code you build on. **WHIN-Finance (`~/Projects/whinora-finance`) is the reference implementation**: when the story resembles something Finance has (audit log, roles, Inbox, outbox, integrations), read how Finance did it and do the same, simplified to what the story asks.

## Shared files: keep edits small to avoid conflicts with parallel builders
- `apps/api/src/app.module.ts`: one import line + one entry with a `// Mxx-yy: …` comment.
- `apps/api/src/errors/messages.ts`: your own `// Mxx-yy` block of codes (EN, AR, HI).
- `apps/web/src/i18n/catalogue.ts`: one import line per language and one `NAMESPACES` line for your own message area, in alphabetical order. Put your texts in `apps/web/src/i18n/messages/<area>/{en,ar,hi}.json`.
- `apps/web/src/lib/apps.ts`: only flip `delivered` for your app, or add an entry.
- `docs/testing/M00-…md` (or your module's guide): add your own `## Mxx-yy · Title` section; update the `_Sections for … are added …_` line.
- `docs/KNOWN_GAPS.md`: add or remove only your rows.
- New migrations: `apps/api/migrations/<timestamp>_<area>-<name>.sql` with a timestamp later than every existing one.

## Rules that are never weakened
- Company data: every company-owned table has `tenant_id` and calls `app.enable_tenant_isolation`; queries run in `Database.inTenant`; `whinmkt_app` gets only the grants it needs (no DELETE unless the story needs it).
- Every `/v1` endpoint needs a session (the session guard) unless the story says otherwise; writes go through the same-origin (CSRF) middleware and JSON bodies.
- Errors only through `ApiError` with codes that have EN, AR and HI text. Never log passwords, codes, tokens or personal data.
- UI: whin-ui components only (`packages/whin-ui/src/index.ts`), tokens only, logical CSS properties, every visible word through `t()` (the hard-coded-text guard must stay green), Arabic RTL, light/dark, 1440/834/390, targets ≥ 40 px (44 px on phones). Natural Arabic and Hindi.
- Country rules only from the country-pack engine. Money is never a float.
- Legal or compliance rule unclear: take the most conservative reading, record it in `docs/compliance/working-decisions.md` as "Working decision (autopilot, <date>), confirm with advisor", carry on.

## Done means
- Every acceptance criterion met; tests for every criterion (API: vitest + supertest via `test/test-app.ts`; web: vitest + jsdom), including failure cases and company isolation where data is involved.
- `pnpm test` passes in your copy; both type checks pass.
- Tried by hand in your copy's browser (Playwright is installed in `~/Projects/whinora-finance`: run `node` from there). Screenshots, EN and AR, 1440 and 390, only into the scratchpad folder the lead names; look at them and fix what looks wrong.
- Hand-test section added (10–16 numbered steps a non-developer can follow, exact expected results).
- Commits `Mxx-yy: what changed`, each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- One self-check pass: read your whole diff (`git diff main...HEAD`) against the criteria, CLAUDE.md and this brief; fix what you find.

## Report back (under 50 lines, plain words)
What a person can now do; areas and migrations changed; decisions you made that the lead didn't give you; gaps left (also in `docs/KNOWN_GAPS.md`); test counts; final commit hash.
