# WHIN-MKT

The marketing platform of WHINERP — from budget to ROI, for small and mid-size teams, with AI agents. Launch markets: India and the UAE.

## Run it on your computer

Needs **Node.js 22.13 or newer** only (no `npm install` yet).

```bash
npm start          # http://localhost:5180
```

| Page | Address |
| --- | --- |
| Local workspace (home) | http://localhost:5180 |
| Build tracker | http://localhost:5180/tracker/ |
| Requirements and other docs | http://localhost:5180/docs.html |
| Clickable prototype (design reference) | http://localhost:5180/prototype/ |
| Health check | http://localhost:5180/api/health |

Change the port with `PORT=5190` in `.env` (copy `.env.example`). `npm run dev` restarts on file changes.

## How we build

**Story → module → review → fix → next module.** Read [docs/WORKFLOW.md](docs/WORKFLOW.md). The short version:

```bash
npm run tracker                 # where are we?
npm run story -- next           # what to build next
npm run story -- start M00-02   # branch + In progress
#   …build, test, write the hand-test section…
npm run story -- built M00-02   # runs tests → Built
git checkout main && git merge --no-ff story/M00-02-… -m "Merge story M00-02"
npm run story -- done M00-02
#   when every story in the module is done:
npm run module -- review M00    # opens docs/reviews/M00-review.md
npm run story -- fix M00-04 "issue"   # for each issue found, then built → done again
npm run module -- close M00     # needs review + hand test "Result: Passed"; tags module/M00-done
```

## What is where

| Path | What |
| --- | --- |
| `docs/REQUIREMENTS.md` | Requirements document |
| `docs/PRODUCT_PLAN.md` | Product plan, research, roadmap |
| `docs/WORKFLOW.md` | Build workflow and Definition of Done |
| `docs/REVIEW_CHECKLIST.md` | Module review checklist |
| `docs/reviews/` | One review record per module |
| `docs/testing/` | Hand-testing guides, one per module |
| `docs/adr/` | Architecture decisions |
| `tracker/stories.json` | **Source of truth**: 18 modules, 98 stories with acceptance criteria and status |
| `tracker/TRACKER.md` | Generated tracker (readable on GitHub) |
| `scripts/` | Tracker and workflow commands |
| `server/` | Local server (Node built-ins, SQLite for dev) |
| `apps/web/public/` | Local pages, WHIN design CSS, prototype |
| `design/` | WHINERP UI/UX Handbook, Finance UI guidelines, tokens, logos |
| `tests/` | Automated tests (`npm test`) |
| `CLAUDE.md` | Instructions Claude Code follows in this repo |

## Connect to GitHub

Create an empty repository on GitHub (no README), then from this folder:

```bash
git remote add origin https://github.com/<owner>/whin-mkt.git
git push -u origin main --tags
```

Or ask Claude Code in VS Code: "add the GitHub remote <owner>/whin-mkt and push main with tags".
