# M02 · AI core (gateway, agent runtime, guardrails) — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm db:reset` (ends with "Database whinmkt is fresh: …") and `pnpm start:all` (leave the window open). Open **http://localhost:3200**.
2. **Which AI is used.** The app uses the AI provider named in the `.env` file of the repo (`AI_PROVIDER`).
   - `AI_PROVIDER=fake` (the default in `.env.example`): a **test provider** that answers on this Mac with fixed replies. No real AI, no cost, no internet. Sections M02-04 and M02-05 are written for it.
   - The owner's own `.env` in `whin-mkt` holds a real Cerebras key with `AI_PROVIDER=cerebras`. Cerebras processes data **in the United States**. Companies start with "Only in our region", so on this Mac you also need `AI_RESIDENCY_DEV_ALLOW=on` in `.env` to try Cerebras (it is for local development only; a production server refuses to start with it). Restart `pnpm start:all` after changing `.env`.
3. **Signing in.** Password `Whin-Mkt-Local-2026`; the 6-digit code is in the test mailbox http://localhost:8026.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. To change the language: avatar (top right) → **Language**. Phone width: make the window about 390 px wide.
5. Write `Pass` or `Fail` (with what you saw) for each step.

---

## M02-01 · AI gateway

_With `AI_PROVIDER=fake` unless a step says otherwise._

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Sign in as Priya. Open **Settings → AI & agents**. | The page shows **AI settings**, **Usage in 2026-12** (this month), **Agents** and **Run a test agent**. | | |
| 1.2 | Look at **Provider in use** and **Where it processes data**. | "Test provider (no real AI, no cost)" and "On this server", both locked (a lock on the label). Under the region: "Your company's country: IN". | | |
| 1.3 | Look at the privacy fields. | **Where AI may process your data** = "Only in our region"; **Monthly AI budget (USD)** = 25.00; **Hide personal data from the AI** is ticked. | | |
| 1.4 | In **Run a test agent**, type `Find priya@example.com and call +91 98765 43210`, keep **Preview only** ticked, click **Preview**. | A **Done** chip, "Preview: nothing was changed.", and a steps table: 1 AI thinking (Done), 2 segments.preview (Done), 3 AI thinking (Done). A cost line such as "Cost of this run: $0.0004". | | |
| 1.5 | Look at **Usage in 2026-12**. Reload the page. | Audience shows 2 AI calls, some tokens and a small cost; the budget bar shows the cost "of $25.00". | | |
| 1.6 | Set **Monthly AI budget** to `0` and **Save**. | "AI settings saved". | | |
| 1.7 | Run the test agent again (**Preview**). | Instead of a result, the message "This month's AI budget is used up. An Owner can raise it in Settings → AI & agents." | | |
| 1.8 | Open the **Inbox**. | One new request "AI budget used up for 2026-12", from **AI budget** (an AI chip) for Priya, high risk. Run the test again: no second Inbox request this month. Approve it to mark it seen. | | |
| 1.9 | Set the budget back to `25` and **Save**. Run the test again. | It works again. | | |
| 1.10 | Untick **Hide personal data from the AI**, **Save**, reload. | The box stays unticked. Tick it again and **Save**. | | |
| 1.11 | Switch the language to **العربية**, then **हिन्दी**. | The whole page is in Arabic (right to left), then Hindi; amounts and the step table stay readable. | | |
| 1.12 | _(Only with the owner's real key: `AI_PROVIDER=cerebras`, `AI_RESIDENCY_DEV_ALLOW=off`.)_ Restart, open the page and run the test. | **Provider in use** = cerebras, **Where it processes data** = US; the run is refused: "The AI provider processes data outside your company's region, and your AI settings allow in-region processing only." | | |
| 1.13 | _(Real key.)_ Set `AI_RESIDENCY_DEV_ALLOW=on`, restart, run the test with **Preview only**. | The run finishes with a real answer in the summary; usage shows the cost of the Cerebras call. | | |

## M02-04 · Agent runtime and tools

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As Priya, **Run a test agent**: agent **Audience**, request `Customers in India`, **Preview only** ticked, **Preview**. | Steps: AI thinking → **segments.preview** (Done) → AI thinking. Summary "Fake provider: the run finished. No real model was called." | | |
| 4.2 | Open **Settings → Audit log**. | No new entry for the preview (a preview changes nothing). | | |
| 4.3 | Untick **Preview only** and click **Run**. | Same steps, "Run: actions followed the agent's autonomy." | | |
| 4.4 | Open **Settings → Audit log** again. | A new entry by **Priya Sharma** with an **AI · Audience agent** chip: action "run_tool", record "agent_run", details "segments.preview". | | |
| 4.5 | Open **Segments**. | No new segment was created (the test agent only previews). | | |
| 4.6 | Sign out. Sign in as Arjun (Marketer). Open **Settings → AI & agents**. | The page shows read only: "Only an Owner can change these settings. You can see them." No **Save**, no **Change** on the agents, no **Run a test agent**. | | |
| 4.7 | Sign in as Layla (Desert Bloom). Open **Settings → AI & agents**. | Usage shows **no** calls from Lotus Retail; country "AE"; the agents have their defaults. | | |
| 4.8 | As Layla, **Run a test agent** (Preview). | Done; only Desert Bloom's usage goes up. | | |

_What the automatic tests also prove (no screen yet, M01-07 adds the Audience agent's screen): a tool that is not registered is refused, a person without the permission (or a permission the AI agent role never has, such as exporting contacts) is refused, send and spend limits hold even when the model asks for more, "Act with approval" raises an **Agent action** request in the Inbox whose approval creates the segment, and personal data is masked in the run log._

## M02-05 · Guardrails and autonomy settings

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | As Priya, open **Settings → AI & agents → Agents**. | 9 agents: Strategist, Content, Audience, Journey, Compliance guard, Ads, Lead, Analyst, Social & inbox. Each **On**, **Act with approval**, 20 actions a day, 0 messages, ₹0.00 spend. | | |
| 5.2 | Look at the **Compliance guard** row. | Status **Always on** (lock), autonomy "Checks every send", caps "–", and **no** Change action. The note under the table says it cannot be switched off. | | |
| 5.3 | Open the row menu of **Audience** → **Change**. | A side sheet "Change: Audience" with **Agent is on**, **Autonomy**, **Actions a day**, **Messages a day**, **Spend a day (INR)**. | | |
| 5.4 | Choose **Act within limits**, set Messages a day `500`, Spend a day `1000.50`, **Save**. | "Audience saved"; the row shows Act within limits, 500, ₹1,000.50. | | |
| 5.5 | Change **Spend a day** to `abc` and **Save**. | "Enter an amount such as 500 or 500.00."; nothing saved. Cancel. | | |
| 5.6 | Change **Audience** again: untick **Agent is on**, **Save**. Run the test agent with Audience. | The row shows **Off**; the test run says "This agent is switched off. An Owner can switch it on in Settings → AI & agents." Switch it back on. | | |
| 5.7 | Open **Settings → Audit log**. | Entries "Changed" for record types agent_settings (Audience) and ai_settings, each with before and after values (e.g. autonomy approve → limits, monthlyBudget 25.00 → 0.00). | | |
| 5.8 | Sign in as Kavya (Marketing manager). Open **Settings → AI & agents**. | Read only; no Change on any agent. | | |
| 5.9 | Switch to Arabic at 390 px width. | Cards stack, the agents table becomes cards, text is right to left, nothing is cut off. | | |
| 5.10 | Daily caps: set Audience's **Actions a day** to `0`. | Saved. (The automatic tests prove a write action over today's cap is refused until midnight in the company's time zone.) Set it back to 20. | | |
