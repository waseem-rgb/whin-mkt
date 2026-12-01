# M00 · Foundation and app shell — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |

## Before you start

1. Install Node.js 24 (`node -v`), pnpm 10 (`pnpm -v`) and Docker Desktop, and start Docker Desktop.
2. In the repo folder run `pnpm install` (first time only), then `pnpm start:all`.
3. Open http://localhost:3200 (the WHIN-MKT app) and http://localhost:5180 (the build workspace).

---

## M00-01 · Repository, local environment and build tracker

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Run `pnpm start:all` in a terminal | Prints the web app, API, workspace and test mailbox addresses, then "WHIN-MKT workspace running on http://localhost:5180"; no errors | | |
| 1.2 | Open http://localhost:5180 | Home shows "WHIN-MKT local workspace", progress bar, current module M00, next story M00-02, and 6 tiles | | |
| 1.3 | Open http://localhost:5180/api/health | JSON with `"status":"ok"`, `"app":"whin-mkt-workspace"` and a version | | |
| 1.4 | Click **Build tracker** | 3 figure cards; 18 module cards M00–M17; table of 98 stories; M00-01 shows **Done** | | |
| 1.5 | Click module card **M07** | Table shows only the 8 M07 stories; card is highlighted; click again shows all | | |
| 1.6 | Type `consent` in Search stories | Only stories mentioning consent remain; typing keeps focus in the box | | |
| 1.7 | Choose status **Done** in the filter | Only M00-01 remains | | |
| 1.8 | Click story **M07-06** | Side sheet shows the story, 4 acceptance criteria (AD- sender, 07:00–21:00 …), commands and a link to the hand-test guide; Esc closes it | | |
| 1.9 | Click **Requirements** in the header | Requirements document renders with headings and tables; left list of documents; links to other .md files open in the viewer | | |
| 1.10 | Click **Prototype** | The clickable WHIN-MKT prototype opens; Menu shows all apps | | |
| 1.11 | Press the moon button | Local pages switch to dark; reload keeps dark | | |
| 1.12 | In a second terminal run `npm run tracker` | Prints "1/98 stories done", one line per module, current module M00 and next story M00-02; `tracker/TRACKER.md` updated | | |
| 1.13 | Run `npm run story -- start M01-01` | Refused with "Module gate: finish M00 before starting M01-01" | | |
| 1.14 | Run `npm run story -- next` | Shows M00-02 with its acceptance criteria and the start command | | |
| 1.15 | Run `npm run module -- review M00` | Refused, listing the M00 stories that are not built yet | | |
| 1.16 | Run `pnpm test` | Ends with "✓ All tests passed." | | |
| 1.17 | Stop with Ctrl+C, set `WORKSPACE_PORT=5190` in `.env`, run `pnpm start:all` again | The workspace runs on http://localhost:5190 (set it back to 5180 afterwards) | | |

## Matrix checks (local pages)

| Check | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- |
| Home | | | | | |
| Build tracker | | | | | |
| Docs viewer | | | | | |
| WHIN-MKT web app (skeleton) | | — | | | |

## M00-02 · Production stack decision and project skeleton

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | With `pnpm start:all` running, open http://localhost:3200 | Page "WHIN-MKT" with a **System status** card: Web app, API and Database each show a green **Running** chip with a tick icon | | |
| 2.2 | Make the window narrow (phone width, about 390 px) | The card fills the width; nothing is cut off or overlaps | | |
| 2.3 | Open http://localhost:4200/health | `{"status":"ok","app":"whin-mkt-api","checks":{"database":"ok"}}` | | |
| 2.4 | Open http://localhost:3200/api/health | The same answer, through the web app | | |
| 2.5 | Open http://localhost:3200/api/v1/nothing-here | An error answer: `"code":"not_found"`, "We could not find what you asked for." and a `requestId` | | |
| 2.6 | In a second terminal run `docker compose stop postgres`, then reload http://localhost:3200 | **Database** shows a red **Failed** chip; Web app and API still **Running**. Then `docker compose start postgres` and reload: all **Running** again | | |
| 2.7 | Run `pnpm db:migrate` | "Database is up to date." with no errors (running it twice is fine) | | |
| 2.8 | Open http://localhost:8026 | The Mailpit test mailbox opens (empty for now) | | |
| 2.9 | Start WHIN-Finance too (`pnpm start:all` in `~/Projects/whinora-finance`) | Both run at the same time: Finance on :3000, WHIN-MKT on :3200 | | |
| 2.10 | Run `pnpm stop:all` in the WHIN-MKT folder | WHIN-MKT stops; WHIN-Finance (if running) keeps running | | |
| 2.11 | Open `docs/adr/0001-stack.md` in the docs viewer (http://localhost:5180/docs.html) | Status says **Accepted**, with the stack table and the ports table | | |

_Sections for M00-03 to M00-10 are added when each story starts._

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
