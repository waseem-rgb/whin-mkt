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
| 7.7 | With agents stopped, go to the **Run an agent** tab. | A red note says only simulations can run; **Run now** is greyed out. A run started anyway (e.g. from the API) is refused with "All agent actions are stopped…"; nothing is changed. | | |
| 7.8 | Press **Let agents act again**. | The chip disappears; the help text is back. | | |
| 7.9 | Open **Settings → Audit log** and filter on record type `agent_policy`, then `agent_kill_switch`. | One "update" per policy change (before and after), and "stop" / "resume" entries for the switch, each with your name. | | |
| 7.10 | Sign in as the Marketer (`marketer@lotusretail.test`) and open Agents → Agent team. | The same table, read-only: "Only an Owner can change these."; no row menu and no stop button. | | |
| 7.11 | Sign in as the Viewer (`viewer@lotusretail.test`) and open http://localhost:3200/agents/team. | "No access" (the agent team needs the right to use agents). | | |
| 7.12 | Switch to Arabic, then Hindi, and narrow the window to 390 px. | Every text translated; Arabic right to left; the table becomes cards on the phone width. | | |

---

## M29-08 · Typed tools and the plan → do → review loop

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | Open **Agents → Agent team** and the **Tools** tab. | A table of every tool agents may use: its name (e.g. `segments.create`, `campaigns.draft`, `ads.setDailyBudget`), its kind of action, **Reads** or **Changes**, what it does, which agents use it and whether it **Can be undone**. | | |
| 8.2 | Open the **Runs** tab before any agent has run. | "No agent runs yet" with a short help text. | | |
| 8.3 | Run any agent of the team (see the agent sections below, e.g. M29-05 Data hygiene), then open its run on the **Runs** tab (row menu → **Open**). | The run shows the goal, the **Plan** (what and why), the counts, every **step** with its tool, kind of action, outcome chip, **Why: …**, **Policy: …** with the reason, and a **Review** at the end. **Inputs and outputs** opens the exact data of a step. | | |
| 8.4 | On a step that is **Waiting for approval**, press **Open in Inbox** and approve it as the manager (`manager@lotusretail.test`). Open the run again. | The step shows **Approved and done** and "Approved by …" with the time. | | |
| 8.5 | On a step with **Undo** (e.g. a segment the agent made), press **Undo**, then press it again if it is still shown. | "The step is undone"; the step shows **Undone by** your name and the Undo button is gone. The segment is archived. | | |
| 8.6 | Sign in as the Marketer and open the **Runs** tab. | Only the Marketer's own runs (an Owner sees every run). | | |
| 8.7 | Switch to Arabic and Hindi; narrow to 390 px. | All texts translated, Arabic right to left, the tables become cards. | | |

---

## M29-09 · Simulation and dry-run mode

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 9.1 | Open **Agents → Agent team**; the **Run an agent** tab opens first. | A form with **Agent** (the agents of the team), a short help line for the chosen agent, its own fields, and two buttons: **Simulate** and **Run now**. | | |
| 9.2 | Choose the **Data hygiene agent** and press **Simulate**. | A run card labelled **Simulation** (blue chip) with the note "Simulation: nothing was sent, spent or changed…". Counts: **Would do on its own**, **Would ask first**, **Refused**, **Would send … messages · would spend …**. Each step says **Would do this on its own** / **Would ask for approval first** and why; the review starts with "Simulation only…". | | |
| 9.3 | Open the Inbox, the contacts list and the audit log. | No Inbox request from the simulation; no contact changed. The audit log has one *agent_run* "create" entry for the simulation. | | |
| 9.4 | Back on the run card press **Run for real**. | A new run appears (not labelled Simulation) made again from fresh data: steps that may run on their own ran, the others wait in the Inbox. The simulation now says "This simulation has been run for real" and has no **Run for real** button any more. | | |
| 9.5 | On the **Policies** tab press **Stop all agents** and confirm, then go back to **Run an agent**. | A red note: "All agent actions are stopped: only simulations can run." **Run now** is greyed out; **Simulate** still works and every step shows *All agent actions are stopped.* Switch agents back on afterwards. | | |
| 9.6 | Open the **Runs** tab. | Simulations carry the **Simulation** chip in the list. | | |
| 9.7 | Switch to Arabic and Hindi. | "محاكاة" / "सिमुलेशन" everywhere a simulation shows. | | |

---

## M29-10 · Agent memory and context builder

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 10.1 | As the Owner open **Agents → Agent team → Memory**. | A card **What the agents know** with **Add to memory** and (once there are items) **Erase all memory**, and a card **What an agent would be given**. | | |
| 10.2 | **Add to memory**: kind **Brand fact**, text `We never discount more than 30%`, **Save**. Then add a **Goal** `Grow repeat buyers by 10% this quarter`. | "Memory saved"; both rows show with their kind chip, "Whole company", your name and the time. | | |
| 10.3 | Add a **Learning** with the text `Send the offer to priya@example.com`; then one with `Call +91 98765 43210`; then one with the full name of a contact from the Contacts list. | Each is refused under the text box: memory cannot hold personal data. Nothing is saved. | | |
| 10.4 | Change the goal's text (row menu → **Change**) and then delete the brand fact (row menu → **Delete**, confirm). | The goal shows the new text and time; the brand fact is gone. The audit log (record type `agent_memory`) shows create, update and delete with your name. | | |
| 10.5 | In **What an agent would be given** type `repeat buyers offer` and press **Show**. | Blocks appear: **From the memory** (the goal first), and — when the company has them — **Current plan goals** (approved plans running today), **Brand voice** and **Best past messages**. | | |
| 10.6 | Run any agent (Run an agent tab) and open the run on **Runs**. | The run used the memory (the API keeps which items on the run: `context` in GET /v1/agents/runs/:id). | | |
| 10.7 | Sign in as the Marketer and open the Memory tab. | The items are listed read-only: no Add, Change, Delete or Erase all. | | |
| 10.8 | As the Owner press **Erase all memory** and confirm. | A confirmation first; then "… memory items erased" and the list is empty. The audit log has one delete entry "All agent memory" with the number erased. | | |
| 10.9 | Switch to Arabic and Hindi; narrow to 390 px. | Everything translated, Arabic right to left, the list becomes cards. | | |

---

## M29-01 · Campaign agent: brief to complete draft campaign

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | **Agents → Agent team → Run an agent**, choose **Campaign agent**. | The brief form: Campaign name, Goal in your words, Objective, Channels, Starts on, Ends on, Ad budget (optional). | | |
| 1.2 | Fill: name `Diwali lamps`, goal `Bring back last year's Diwali buyers for the new lamp range`, objective **Bring customers back**, channels **Email, SMS and ads**, dates next month (10 days), budget `2000`. Press **Simulate**. | A **Simulation** run: the plan lists the audience (new segment), an email draft, an SMS draft, a journey draft (*win back*), two practice ad drafts (Meta and Google, *100.00 a day each*) and the campaign draft with its dates, each with **Why: …** and **Would do this on its own**. Nothing is created. | | |
| 1.3 | Press **Run for real**. | A new run: every step **Done**, each with **Open the draft**. The campaign draft links the new segment. | | |
| 1.4 | Open each draft. | The segment (consent filter on), the email and SMS templates in **Draft**, the journey in **Draft** (not active), the campaign in **Draft** with the dates — nothing submitted, scheduled or sent; no money spent (the ad drafts are practice only). | | |
| 1.5 | On **Policies** set **Make drafts** to **Ask first**, run the brief again. | The draft steps wait in the **Inbox** (Waiting for approval); approve one as the manager and it is made. Set it back afterwards. | | |
| 1.6 | Undo a practice ad draft step. | "The step is undone". | | |
| 1.7 | Arabic / Hindi, 390 px. | The form and results translated, right to left in Arabic. | | |

---

## M29-02 · Optimisation agent on a loop

Before you start: the practice ad accounts (Ads → Accounts) have practice campaigns with 7 days of figures (seeded). For the subject check, have at least one sent email with a low open rate and a draft email send whose template subject uses similar words.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | **Agent team → Run an agent**, choose **Optimisation agent**, press **Simulate**. | A Simulation listing, with reasons from the figures: **Pause …** for practice ad campaigns that spent with no result or cost over twice the usual per result; **Move … a day from … to …** (both campaigns have a spend cap; the total stays the same); **Rewrite the subject of …** with the past low-open subject it resembles. Each **Would ask for approval first** (pause, budget change and content change ask by default). | | |
| 2.2 | Press **Run for real**. | The steps wait in the **Inbox**. Approve them as the manager: the campaign shows **Paused** on Ads, the two daily budgets changed by the same amount in opposite directions, the template has a new **Draft** version with the new subject (the approved version stays in use). | | |
| 2.3 | Ads → Accounts → **Sync now** on the practice account. | The paused campaign stays paused. | | |
| 2.4 | On the run, press **Undo** on the pause, the budget move and the subject. | The campaign is active again, both budgets are back, the subject is back (as a new draft version). | | |
| 2.5 | As the Owner, in the **On a schedule** card choose **Every 24 hours** and **Switch on**. | "Runs every 24 hours for <your name>." The agent runs by itself when due (the background worker checks every 15 minutes); its runs show on **Runs** marked as started by the loop. Audit log: *agent_schedule* update. **Switch off** afterwards. | | |
| 2.6 | As the Marketer open the same card. | Read-only: the state, no buttons. | | |
| 2.7 | Check that no step of the agent sends anything. | The Tools tab shows the Optimisation agent's tools only pause, move budget and rewrite a subject; sends still go only through people, the Compliance guard and the Send Governor. | | |
| 2.8 | Arabic / Hindi. | Translated, right to left in Arabic. | | |
| 2.9 | (Fix round 1) Before 2.2: **Ads → Pacing → Settings** set to **Act**, and in **AI settings** give the Optimisation agent a daily spend cap above the amount moved (e.g. 1,000). Then run for real. | The budget move counts the amount moved as spend: with the cap at 0 it is refused (**This agent has reached today's cap…**); with pacing on **Suggest** it is refused (**Ads pacing is set to suggest only…**). After approval, Ads → Pacing → **Changes** shows both changes **by Optimisation agent · <your name>**. | | |
| 2.10 | (Fix round 1) Agent team → **Policies**: set **Change budgets** to *On their own* with a spend line of 10, then simulate. | The budget move **Would ask for approval first** (above the spend line). | | |
| 2.11 | (Fix round 1) As the **Marketer** (no budget:edit) run the Optimisation agent. | No budget move is proposed; a marketer cannot undo a budget move either. | | |

---

## M29-03 · Research agent with practice sources

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | **Run an agent** → **Research agent**, topic `brass lamps`, country **India**, **Simulate**. | Steps: read the practice sources, save the brief, keep two learnings — each starting "Practice data (IN)…". Nothing saved. | | |
| 3.2 | **Run now**. | All steps **Done**. | | |
| 3.3 | Open the **Research** tab and open the brief. | Every brief carries the amber **Practice data** chip; inside: "Every figure below is practice data…", competitors (names end in "(practice)") with positioning and price level, rising trends ("… up 64%"), keywords with interest out of 100, the suggested learnings. | | |
| 3.4 | Run it again with the same topic and India. | Exactly the same figures (deterministic). With **UAE** the figures differ (Dubai / Ramadan keywords). | | |
| 3.5 | Open **Memory**. | The two learnings are there as *Learning*, added by the Research agent, starting "Practice data". | | |
| 3.6 | As the Marketer, run it. | The brief is saved; the learnings are refused (keeping memory needs the right to change the plan). The Marketer can read briefs but not delete them. | | |
| 3.7 | As the Owner delete a brief. | Asked first; gone; audit log *research_brief* create and delete. | | |
| 3.8 | Arabic / Hindi, 390 px. | Translated; right to left; lists readable on the phone. | | |

---

## M29-05 · Data hygiene agent

Before: in **Audience**, add a contact with email `asha@gmial.com`, one whose phone is `+91 00000 12345` (if the form refuses it, ask a developer to load one), and make a list named `Spring offer (copy)`. Two contacts where one's phone is the other's WhatsApp number make a duplicate pair.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | **Agents → Agent team → Data hygiene**. | Counts only, by kind: possible duplicate pairs (same email or phone), emails with a mistyped domain, email values that are not real addresses, phones that are not real numbers, people whose consent is older than the stale-consent age with no activity since, names that break the naming rule. **Open the Duplicates review** goes to Audience → Duplicates. No names or addresses are shown here. | | |
| 5.2 | As the Owner set **Stale-consent age** to `3`, then `36`, then back to `24`, pressing **Save** each time. | `3` is refused (6 to 60 months); `36` and `24` are saved and the count of stale consents changes. Audit log: *hygiene_settings* update. The Marketer sees the age as a sentence, without a field. | | |
| 5.3 | Press **Run the Data hygiene agent** → choose **Data hygiene agent** → **Simulate**. | One step per kind of finding, each **Would ask for approval first**. On the run's plan and reasons only counts appear (no names, emails or phones). | | |
| 5.4 | **Run now**. | Every proposal waits in the **Inbox** (data changes ask by default). Nothing changed yet: `asha@gmial.com` is still as it was. | | |
| 5.5 | Approve the proposals as the Manager. | The email is now `asha@gmail.com`; the address that is not an email is on Email → Suppressions with the note "Data hygiene agent"; the bad phone's contact has the tag `phone-to-check` (the phone itself is kept); people with stale consent are on the list **Ask for consent again** (nothing is sent, no consent changed); the list is renamed `Spring offer`. The duplicates proposal only offers **Open the draft** to the Duplicates review: both contacts are still there until a person merges them (a merge there can be undone). | | |
| 5.6 | On the run press **Undo** on each applied step. | The old email is back, the suppression is lifted, the tag is gone, the people are off the list, the old list name is back. The duplicates step has no Undo (it changed nothing). | | |
| 5.7 | Arabic / Hindi, 390 px. | Translated; right to left; the counts list readable on the phone. | | |

---

## M29-06 · Support-to-Marketing agent

Before: in the last 30 days, have customers ask about the same thing in at least two places — WhatsApp or SMS replies in **Inbox → Conversations** (practice provider) or text answers to a survey (Feedback → a survey's link). Put a customer's name, email and phone number in some of those answers.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | **Agents → Agent team → Run an agent**, choose **Support-to-marketing agent**, **Simulate**. | Steps: **Read the themes**; per theme (up to 3) **An FAQ email draft about "…"** and **A campaign idea about "…" (Draft)**; **A segment of the people who wrote to us**. Reasons give only words and counts ("6 messages and comments mention "warranty""). No customer name, email or phone appears anywhere on the run. | | |
| 6.2 | **Run now**. | All steps **Done**. Open each with **Open the draft**: an email template *FAQ: …* in **Draft** with "[Answer 1]" placeholders for a person to write; a campaign *Answer: …* in **Draft** (nothing submitted, scheduled or sent); the segment *Wrote to us in the last 30 days*, rule "message replied in the last 30 days", consent filter on (email). | | |
| 6.3 | Run it again. | No second segment is proposed (it exists); the drafts are proposed again for the themes. | | |
| 6.4 | As a Viewer try to run it. | Not allowed (agents:use). | | |
| 6.5 | Policies: set *Draft* to **Ask**, run again. | The drafts wait in the Inbox instead of being made. Set it back to **Act on its own**. | | |
| 6.6 | Arabic / Hindi. | The agent's name and help, the run and its steps' labels are translated; right to left in Arabic. | | |
