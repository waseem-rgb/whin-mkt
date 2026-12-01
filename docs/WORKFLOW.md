# Build workflow: story → module → review → fix → next

One rule: **we finish a module before we start the next one.** A module is finished when every story is done, the module review has passed and the hand test has passed.

```
            ┌──────────── for each story in the module ────────────┐
 module  →  │ start → build → self-check → built → (review fixes) → done │ → module review → fix → hand test → close → next module
            └───────────────────────────────────────────────────────┘
```

## 1. Statuses

| Story | Meaning |
| --- | --- |
| To do | Not started |
| In progress | Being built on its own branch |
| Built | Code, tests and docs done; self-check passed; waiting for module review |
| In review | Module review running |
| Fixing | Review found issues in this story |
| Done | Merged to `main`, accepted |

| Module | Meaning |
| --- | --- |
| Not started | No story started |
| Building | At least one story in progress |
| In review | All stories built; review file open |
| Fixing | Review found issues |
| Done | Review passed, hand test passed, tag created |

## 2. Commands (run from the repo root)

| Step | Command | What it does |
| --- | --- | --- |
| See where we are | `npm run tracker` | Rebuilds `tracker/TRACKER.md` and prints the summary |
| Next story | `npm run story -- next` | Shows the next story to build (respects the module gate) |
| Start | `npm run story -- start M01-02` | Checks the gate, creates branch `story/M01-02-<slug>`, sets **In progress** |
| Finish building | `npm run story -- built M01-02` | Runs tests; sets **Built** |
| Mark done | `npm run story -- done M01-02` | Sets **Done**, records the commit (merge the branch to `main` first) |
| Review module | `npm run module -- review M01` | Needs all stories Built/Done; creates `docs/reviews/M01-review.md`; sets **In review** |
| Record fixes | `npm run story -- fix M01-02 "reason"` | Sets the story to **Fixing** and the module to **Fixing** |
| Close module | `npm run module -- close M01` | Needs: all stories Done, review file `Result: Passed`, hand-test guide `Result: Passed`. Sets **Done**, tags `module/M01-done` |

The gate: `story start` refuses a story whose module comes after a module that is not Done (except M00-02 style parallel work if `--force` is given and recorded in notes).

## 3. Building a story (Definition of Done)

A story is **Built** only when all of these are true:

1. Every acceptance criterion in `tracker/stories.json` is met.
2. Code follows the design handbook (tokens only, handbook components, EN/AR/HI strings via `t()`, light/dark, 1440/834/390).
3. Tests: unit tests for rules/logic, API tests for endpoints; `npm test` passes.
4. Permissions are checked in the API; audit log entries written.
5. Country-pack rules used instead of hard-coded country logic.
6. Local mock exists for any external system the story touches.
7. The module's hand-test guide (`docs/testing/Mxx-*.md`) has a section for this story with steps and expected results.
8. Docs updated (README, integration notes, ADR if a decision was made).
9. Commit messages: `M01-02: short description` (one or more commits); branch merged to `main` with a merge commit `Merge story M01-02`.

## 4. Module review

`npm run module -- review Mxx` creates `docs/reviews/Mxx-review.md` from [REVIEW_CHECKLIST.md](REVIEW_CHECKLIST.md). The reviewer (a person, or a separate Claude Code session that did not build the module):

1. Reads the requirements for the module and each story's acceptance criteria.
2. Runs the app on localhost and goes through the checklist.
3. Writes every issue in the **Issues** table with severity (Blocker, Major, Minor) and the story id.
4. Sets `Result: Passed` only when there are no open Blocker or Major issues.

Issues found → `npm run story -- fix <id> "issue"` → fix on a branch `fix/<id>-<slug>` → mark the issue fixed in the review file → `story done` again.

## 5. Hand testing

Each module has a hand-testing guide in `docs/testing/`, written while the stories are built (template: [testing/_TEMPLATE.md](testing/_TEMPLATE.md)). Before closing a module a person runs every case on localhost, fills the Result column and sets `Result: Passed` at the top. Failed cases become review issues.

## 6. Git conventions

- `main` is always runnable (`pnpm start:all` works, `pnpm test` passes).
- Branches: `story/<id>-<slug>`, `fix/<id>-<slug>`.
- Tags: `module/<Mxx>-done` when a module closes; releases `v0.<module>.0`.
- Never commit secrets; use `.env` (ignored) — see `.env.example`.
