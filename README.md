# WHIN-MKT

The marketing platform of WHINERP — from budget to ROI, for small and mid-size teams, with AI agents. Launch markets: India and the UAE.

## Run it on your computer

Needs **Node.js 24**, **pnpm 10** and **Docker Desktop** (same as WHIN-Finance).

```bash
pnpm install
pnpm start:all     # Docker services + database update + sample data + API, web app and workspace
pnpm test          # every automated test (needs the database running)
pnpm stop:all
```

`pnpm start:all` creates `.env` from `.env.example` the first time. Ports are chosen so WHIN-Finance can run at the same time.

**Sample sign-ins (local testing only).** `pnpm db:seed` (part of `pnpm start:all`; safe to run again) adds two sample companies and these people. They all sign in with the password in `SEED_USER_PASSWORD` in `.env` (in `.env.example`: `Whin-Mkt-Local-2026`). Never use them anywhere but your own machine. New companies can also be created by signing up at `/sign-up` (M00-11; switched off with `SIGNUP_ENABLED=false`), and anyone can reset a forgotten password at `/forgot-password`.

| Email | Member of, with role |
| --- | --- |
| `owner@lotusretail.test` | Lotus Retail Pvt Ltd — India, INR, brands Lotus Home and Lotus Kids (Owner) |
| `marketer@lotusretail.test` | Lotus Retail Pvt Ltd (Marketer: reads settings, cannot change them) |
| `owner@desertbloom.test` | Desert Bloom Trading LLC — UAE mainland, AED, brand Desert Bloom (Owner) |
| `agency@example.test` | Both companies (Agency); switches company in the avatar menu |

**Signing in (local mode).** Email and password, then a 6-digit code sent by email. Locally every email lands in the test mailbox at http://localhost:8026 (open the newest message to the address you signed in with). The code works once, for 10 minutes, with 5 tries. Shared WHINERP sign-in comes later: see [docs/integrations/whinerp-sso.md](docs/integrations/whinerp-sso.md).

| Page | Address |
| --- | --- |
| WHIN-MKT web app | http://localhost:3200 |
| API health check | http://localhost:4200/health (or http://localhost:3200/api/health) |
| Build workspace (home) | http://localhost:5180 |
| Build tracker | http://localhost:5180/tracker/ |
| Requirements and other docs | http://localhost:5180/docs.html |
| Clickable prototype (design reference) | http://localhost:5180/prototype/ |
| Test mailbox | http://localhost:8026 |

## How we build

**Story → module → review → fix → next module.** Read [docs/WORKFLOW.md](docs/WORKFLOW.md). The short version:

```bash
pnpm tracker                    # where are we?
pnpm story next           # what to build next
pnpm story start M00-02   # branch + In progress
#   …build, test, write the hand-test section…
pnpm story built M00-02   # runs tests → Built
git checkout main && git merge --no-ff story/M00-02-… -m "Merge story M00-02"
pnpm story done M00-02
#   when every story in the module is done:
pnpm module review M00    # opens docs/reviews/M00-review.md
pnpm story fix M00-04 "issue"   # for each issue found, then built → done again
pnpm module close M00     # needs review + hand test "Result: Passed"; tags module/M00-done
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
| `docs/integrations/` | How WHIN-MKT connects to other systems (e.g. WHINERP sign-in) |
| `tracker/stories.json` | **Source of truth**: 18 modules, 98 stories with acceptance criteria and status |
| `tracker/TRACKER.md` | Generated tracker (readable on GitHub) |
| `scripts/` | Tracker and workflow commands |
| `apps/web` | Web app (Next.js) |
| `apps/api` | API (NestJS); SQL migrations in `apps/api/migrations`; sample data in `apps/api/scripts/seed.ts` |
| `packages/whin-ui` | WHIN design components, copied from WHIN-Finance (`pnpm sync:whin-ui`) |
| `tools/workspace/` | Build workspace: tracker, docs viewer, prototype (port 5180) |
| `docker-compose.yml` | Local PostgreSQL, Redis and test mailbox |
| `design/` | WHINERP UI/UX Handbook, Finance UI guidelines, tokens, logos |
| `CLAUDE.md` | Instructions Claude Code follows in this repo |

## Connect to GitHub

Create an empty repository on GitHub (no README), then from this folder:

```bash
git remote add origin https://github.com/<owner>/whin-mkt.git
git push -u origin main --tags
```

Or ask Claude Code in VS Code: "add the GitHub remote <owner>/whin-mkt and push main with tags".
