# CLAUDE.md — how to work in the WHIN-MKT repo

You are building WHIN-MKT, the marketing platform of WHINERP (sits beside WHIN-Finance, WHIN-CRM, WHIN-HR). Markets: India and UAE first.

## Read first
- `docs/REQUIREMENTS.md` — what to build. `docs/PRODUCT_PLAN.md` — why.
- `docs/WORKFLOW.md` — how to build. **Follow it exactly.**
- `tracker/stories.json` — the stories and their acceptance criteria. Never edit statuses by hand; use the commands.
- `design/` — WHINERP UI/UX Handbook and Finance UI guidelines. The design rules are not optional.
- `apps/web/public/prototype/` — clickable prototype; the target look and flow for every module.

## The build loop (one story at a time)
1. `npm run story -- next` → read the story and its acceptance criteria.
2. `npm run story -- start <id>` → you are now on `story/<id>-<slug>`. The command refuses if an earlier module is not Done; do not use `--force` unless the owner agrees.
3. Build only what the story asks. Commit as `<id>: what changed`.
4. Add the story's section to the module hand-test guide in `docs/testing/` (steps + expected result a non-developer can follow).
5. `npm test` must pass. Then `npm run story -- built <id>`.
6. Merge to main: `git checkout main && git merge --no-ff <branch> -m "Merge story <id>"`, then `npm run story -- done <id>`.
7. When all stories in the module are Done: `npm run module -- review <Mxx>`. A review should be done by someone who did not build the module (a person or a fresh Claude Code session). Log issues; for each, `npm run story -- fix <id> "issue"`, fix, built, merge, done.
8. A person runs the hand-test guide on localhost and sets `Result: Passed`. Then `npm run module -- close <Mxx>` and move to the next module.

Stop and ask the owner when: a story's acceptance criteria are unclear or conflict with the requirements; a decision belongs in an ADR; a legal/compliance rule is uncertain.

## Rules for code
- `main` must always run: `npm start` (http://localhost:5180) and `npm test`.
- UI: WHIN tokens only (`var(--brand)`, `var(--sp-4)`…), handbook components and status words, EN/AR/HI via `t()`, Arabic RTL, light/dark, 1440/834/390.
- Country rules (consent, quiet hours, sender rules, rates) come from the country-pack engine — never hard-coded per screen.
- Every send passes the Compliance guard. Every create/update/delete/send writes the audit log. Permissions are checked in the API.
- AI suggestions use the AI chip pattern; agents act only through registered tools with limits.
- Every external system (Finance, CRM, WhatsApp, SMS, email, ads) needs a local mock so stories can be tested on localhost.
- No secrets in git; use `.env`.

## Current state
- Stack: local mode (Node 22, no dependencies, SQLite) until story M00-02 accepts ADR-0001.
- Start the next session with: `npm run tracker`.
