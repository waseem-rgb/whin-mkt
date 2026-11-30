# M00 · Foundation and app shell — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |

## Before you start

1. Install Node.js 22.13 or newer (`node -v` to check). Nothing else is needed.
2. In the repo folder run `npm start`.
3. Open http://localhost:5180

---

## M00-01 · Repository, local environment and build tracker

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Run `npm start` in a terminal | Prints "WHIN-MKT running on http://localhost:5180" and the tracker, docs and prototype links; no errors | | |
| 1.2 | Open http://localhost:5180 | Home shows "WHIN-MKT local workspace", progress bar, current module M00, next story M00-02, and 6 tiles | | |
| 1.3 | Open http://localhost:5180/api/health | JSON with `"status":"ok"`, `"db":"ok"` and a version | | |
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
| 1.16 | Run `npm test` | All tests pass | | |
| 1.17 | Stop the server (Ctrl+C), set `PORT=5190` in `.env` (copy `.env.example`), run `npm start` | App runs on http://localhost:5190 | | |

## Matrix checks (local pages)

| Check | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- |
| Home | | | | | |
| Build tracker | | | | | |
| Docs viewer | | | | | |

_Sections for M00-02 to M00-10 are added when each story starts._

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
