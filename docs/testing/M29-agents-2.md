# M29 · Agents 2 — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail), UAE (Desert Bloom) |

## Before you start

1. `pnpm start:all` and open http://localhost:3200 (web) — the API is on http://localhost:4200.
2. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
3. The agents use the local **fake AI provider** (deterministic answers, no real model) unless an AI key is set in `.env`. Nothing is sent for real and no money is spent: ad accounts are the practice (mock) accounts, research sources are practice data.
4. The agent team lives at **Agents → Agent team** (http://localhost:3200/agents/team).

Part A of M29 (this guide): M29-07 policies, M29-08 tools and the agent loop, M29-09 simulation, M29-10 memory, and the Campaign, Optimisation, Research, Data hygiene and Support-to-marketing agents. M29-04 and M29-11 … M29-17 come in part B.

---

## M29-07 · Policy engine for every agent action

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Open **Agents** (http://localhost:3200/agents) and press **Agent team** at the top. | The Agent team page opens on the **Policies** tab. A card **Stop all agent actions** and a table **Policy per kind of action** with 12 rows. | | |
| 7.2 | Read the table. | Defaults: *Look things up*, *Make drafts*, *Make segments*, *Keep learnings in memory* → **Act on their own** (green); *Change content*, *Schedule*, *Send to customers*, *Spend money*, *Change budgets*, *Pause campaigns and ads*, *Change company data* → **Ask first** (amber); *Delete* → **Never** (red). Each row lists its tools (e.g. *Make segments*: `segments.create`; *Change budgets*: `ads.setDailyBudget`), and **Set by: Default**. | | |
| 7.3 | On **Spend money** open the row menu → **Change**. Choose **Act on their own**, type `500` in **On their own up to (INR)**, **Save**. | Green message "Spend money saved". The row shows **Act on their own**, `500.00 INR`, and your name with the time. | | |
| 7.4 | Change **Look things up** and look at the choices. | Only **Act on their own** and **Never** (asking makes no sense for looking up). | | |
| 7.5 | On **Spend money** choose **Back to default**. | Back to **Ask first**, no line, **Default**. | | |
| 7.6 | Press **Stop all agents** and confirm. | A confirmation first ("Stop every agent action?"). Then the card shows a red **Stopped** chip with your name and the time. | | |
| 7.7 | With agents stopped, open **Ads → Pacing** and press **Check now** (the Ads agent tries a budget change). Then open **Inbox**. | No budget changes; in **Settings → AI & agents** the latest Ads agent run shows its step **refused** with "All agent actions are stopped…". | | |
| 7.8 | Press **Let agents act again**. | The chip disappears; the help text is back. | | |
| 7.9 | Open **Settings → Audit log** and filter on record type `agent_policy`, then `agent_kill_switch`. | One "update" per policy change (before and after), and "stop" / "resume" entries for the switch, each with your name. | | |
| 7.10 | Sign in as the Marketer (`marketer@lotusretail.test`) and open Agents → Agent team. | The same table, read-only: "Only an Owner can change these."; no row menu and no stop button. | | |
| 7.11 | Sign in as the Viewer (`viewer@lotusretail.test`) and open http://localhost:3200/agents/team. | "No access" (the agent team needs the right to use agents). | | |
| 7.12 | Switch to Arabic, then Hindi, and narrow the window to 390 px. | Every text translated; Arabic right to left; the table becomes cards on the phone width. | | |
