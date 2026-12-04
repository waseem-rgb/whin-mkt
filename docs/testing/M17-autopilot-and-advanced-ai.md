# M17 · Autopilot and advanced AI — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

M17 wave 1 covers **M17-01** (Autopilot mode: your own mode with a company default, a weekly agent plan in the Inbox, one-tap approve / edit / skip, undo, a kill switch and a weekly outcome report), **M17-02** (send-time optimisation: each person's best time per channel, quiet hours respected, the audience's best time for new people, a control group to measure the lift) and **M17-03** (predicted "likely to buy" and "churn risk" scores with their top reasons, segments by score, a monthly retrain and a daily drift check). Everything is in the **AI agents** app (Menu → My work), on Home in Autopilot mode, and on each contact. The AI is the local fake provider: nothing leaves this Mac. Working decisions: WD-218 to WD-222 (`docs/compliance/working-decisions.md`). Wave 2 adds **M17-04** (MCP server: use WHIN-MKT from Claude or another AI assistant with your own token; WD-223, WD-224).

## Before you start

You test the main copy at http://localhost:3200. A review copy uses its own ports: **copy B** is http://localhost:3220 (API :4220, folder `whin-mkt-b`, Mailpit http://localhost:8026). Replace 3200 with the copy's port everywhere below.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt` (or the review copy's folder), then `pnpm install`, `pnpm db:reset` and `pnpm start:all`.
2. **Signing in.** The password is `Whin-Mkt-Local-2026`; the 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

3. Sample data (from `pnpm db:reset`):
   - Lotus Retail stays in **Guided** mode; **Priya's own mode is Autopilot**. This week's plan has four proposals waiting (a "customers at risk of leaving" segment, a year-end campaign draft, calling back unhappy survey customers, using send-time optimisation), and last week's plan has its outcome report (2 approved, 1 skipped).
   - Desert Bloom's company default is **Autopilot**; its plan is in Arabic with three proposals. Its customers who bought have **profiling consent**.
   - About a minute after the API starts, the agents' worker scores everyone (first model per company: the **starter model**, because the sample data has few outcomes) and keeps doing it every day.

## M17-01 · Autopilot mode

1. As **Priya**, open **Home**. Expected: under the hero, **Your agents' proposals** with cards: each card has the agent's title, a confidence (e.g. High confidence 86 %), **Why?**, and **Approve**, **Edit**, **Skip**.
2. Open **AI agents** (Menu → My work). Expected: **Your mode** shows **Autopilot** chosen and a link **Use the company default (Guided)**. Below, **Weekly plan** for this week with the agent's summary and the line "Approving only makes a segment or a draft. Nothing is sent, spent or published…".
3. Press **Use the company default (Guided)**. Expected: "Your mode is saved", the mode shows Guided, and **Home no longer shows the proposals**. Nothing else changed: the contacts, campaigns and Inbox are the same. Switch back to **Autopilot**.
4. As **Arjun** (Marketer), open AI agents: he can change **his own** mode, but the **Autopilot settings** card and **Prepare now** are not there, and the proposal cards have no Approve / Edit / Skip.
5. As **Priya**, open the **Inbox**. Expected: the four proposals are requests **from the Strategist agent for Priya Sharma**, each with its reasons and confidence; the campaign one also says approving makes a draft only.
6. On AI agents, on **Group the customers at risk of leaving**, press **Approve**. Expected: "Approved…", the card shows **Approved**, **Open the segment** and **Undo**. In **Audience → Segments**: **At risk of churn (high score)** (rule: "Churn score is high"). In **Settings → Audit log**: the segment was created by "Strategist agent for Priya Sharma". (The segment is found by its rule, never by its name: if someone had already made a segment called "At risk of churn (high score)" with other rules, approving says "A segment with this name already exists with other rules. Rename the proposal (Edit) or the other segment, then approve again." — nothing is linked to the wrong audience.)
7. On **Prepare the year-end sale campaign**, press **Edit**: change the name to "Year-end thank-you", tick **SMS** off/on as you like, press **Save changes**. Expected: "Changed. It waits for approval again." and the card says **Edited**. In the Inbox the old request is **Withdrawn** and a new one has the new name.
8. Press **Approve** on it. Expected: **Open the draft campaign** opens a **Draft** campaign "Year-end thank-you" with **no budget**, on the segment from step 6 (found by its rule, even if you renamed it). Nothing was scheduled or sent (Mailpit has nothing new).
9. Press **Undo** on it (within 24 hours). Expected: "Undone: what it made is archived"; the campaign is **Archived**. Undo is gone from the card.
10. Press **Skip** on **Call back unhappy customers this week**. Expected: **Skipped**; in the Inbox that request is **Rejected**.
11. Kill switch: in **Autopilot settings** press **Pause autopilot (kill switch)**. Expected: a red **Autopilot is paused** card ("Paused by Priya Sharma…"); the cards lose their buttons; **Prepare now** is greyed out. In the Inbox, approving the last open autopilot proposal says "Autopilot is paused (kill switch)…". Press **Turn autopilot back on**.
12. Settings: change **Company default mode** to Autopilot, **Plan day** and **Plan time**. Expected: "Saved." each time; Rohan (Viewer, no own mode) now sees Autopilot as his mode. Set the default back to **Guided**.
13. Weekly outcome report: the card **Outcome of …** (last week) shows the agent's summary and **Approved 2 · Skipped 1 · Left open 0 · Made and kept 1**; the Inbox has an **Autopilot weekly outcome** notice after each week ends (the worker writes it on the first run after the week).
14. **Prepare now** when this week's plan exists says "This week's plan is already prepared." The next week's plan comes by itself on the plan day, and replaces any proposals still open.
15. As **Layla** (Desert Bloom): Home shows the Arabic proposals (right to left), because the company default is Autopilot. Desert Bloom never sees Lotus's plan.

## M17-02 · Send-time optimisation

1. As **Priya**, AI agents → **Send times**. Expected: the lift card (**Lift in open rate**, **Optimised**, **Control group**) — "Not enough sends yet" until each group has 20 sent emails; the **Control group share** (10 %); a card per channel (Email, WhatsApp, SMS, Push) with **People with their own time** and **Audience best hour** and, when there is engagement, a chart by hour.
2. Open a Lotus contact who opened emails (e.g. **Tanvi Desai**): the **Predictions** card lists **Best time** per channel — an hour like **18:00 (from 3 engagements)**, or "The audience's best hour (no own history yet)".
3. Schedule an email with optimisation: Campaigns → Sends → a draft send → **Schedule** later, tick **Best time for each person**. When it starts, each person's time is their own best hour (or the audience's), always within 24 hours of the chosen time; about 10 % (the control group) go at the chosen time. On the send, **Send times** later shows it in **Optimised email sends** with both open rates and the lift once there are enough.
4. Quiet hours (pack rules): a WhatsApp best hour of 23:00 in India is moved to **10:00 the next morning** (India's promotional window 10:00–21:00); in the UAE to 09:00. When several windows apply to a channel, the time must fit all of them (the strictest wins). (Checked by the automated tests; WhatsApp broadcasts do not use profiles yet — see Known gaps.)
5. Change **Control group share** to 20 %: "Saved." Arjun (Marketer) cannot change it.
6. An **Agency** member (`agency@example.test`, in Lotus) sees the lift and the optimised sends of **Lotus Home** only, never company-wide figures.
7. An erased or merged contact's best time cannot be opened ("not found"), and opening it never makes a new profile.

## M17-03 · Predictive lead and churn scores

1. As **Priya**, AI agents → **Scores**. Expected: two cards, **Likely to buy (open leads)** and **Churn risk (customers)**, each with how the model was made (**Starter model (not enough outcomes yet)** or **Trained on your outcomes**), the version and date, how many outcomes it learnt from, the accuracy (AUC) when it can be measured, **Next monthly retrain**, people per band, **What matters most** (e.g. "Days since the last purchase · raises the score") and **Highest scores** with each person's main reason (only people whose profiling consent is given now: someone who withdraws it disappears from this list at once, not only after the next scoring).
2. Read the note at the top: scores use only what people did (opens, clicks, visits, purchases, survey answers), never who they are, and only for people with **profiling consent**.
3. Open a scored person (a name under Highest scores). Expected: the **Predictions** card shows e.g. **Churn risk (customers) · Score 46, medium** and up to three reasons ("Bought 2 times in a year — lowers the score").
4. Open a contact **without** profiling consent. Expected: "No scores: this person has not given profiling consent." Give profiling consent on **Consent**, then **Retrain now**: if they are a customer or an open lead, a score appears. Withdraw it again: the card says no consent at once; the score is gone after the next scoring.
5. Press **Make score segments** (Owner, Marketing manager or Marketer). Expected: "2 segments made": **Likely to buy (high score)** and **At risk of churn (high score)** in Audience → Segments. In a new segment, **Predicted score** is a condition (Score: Churn risk / Likely to buy; Band: High / Medium / Low). Only people with profiling consent are ever in them. Pressing it again makes nothing new (the segments are found by their rules, even if you renamed them).
6. Press **Retrain now** (Owner, Marketing manager). Expected: "Retrained and scored again."; the version goes up. With enough won / lost leads or repeat buyers (30 outcomes, at least 8 of each), the card says **Trained on your outcomes** with an AUC.
7. Drift: each day the scores are worked out again and compared with what the model learnt from; a large shift shows **Large drift**, retrains at once and puts a **Score model retrained** notice in the Inbox. (Starter models with few outcomes show "Drift not measured".) The monthly retrain happens by itself 30 days after training.
8. Who may: **Rohan** (Viewer) and the **Agency** member do not see the Scores tab or scores on contacts; **Arjun** sees scores but has no Retrain now.
   - A score rule is part of seeing scores. As the **Agency** member (`agency@example.test`, in Lotus), make a new segment: **Predicted score** is greyed out in the condition list. Rohan (Viewer) opening **At risk of churn (high score)** gets no live preview ("The count could not be worked out…"), no names. If anyone sends such a rule to the API anyway (preview, save, or "member of At risk of churn (high score)"), the answer is "Only people who may see scores can use a score rule, or a segment built on scores. Nothing was done." — no count, no names (checked by the automated tests). **Arjun** can preview and save it.
9. Erasure: erase a scored contact (Audience → contact → Privacy → erase). Their scores and send-time profiles are deleted.

## M17-04 · MCP server (use WHIN-MKT from an AI assistant)

An AI assistant such as Claude can look things up in WHIN-MKT and propose changes for you. It works only as **you**, with **your** permissions, through a token you make and can revoke. It never sends, spends or publishes; changes wait in the Inbox. Everything stays on this Mac.

**Make and revoke tokens**

1. As **Arjun** (Marketer), Settings → **Assistants**. Expected: "AI assistants (MCP)", two short notes (acts only as you; never sends, spends or publishes) and an empty list.
2. Press **Make a token**. Name: `Claude on my laptop`, Access: **Read only**, Expires after: **90 days**. Press **Make a token**. Expected: a window "Your token for “Claude on my laptop”" with a long token starting `whmkt_`, a **Copy** button, the server address (e.g. `http://localhost:4220/v1/mcp` on copy B) and the header to send. Copy the token into a private note for the steps below. Press **I have copied it**.
3. Expected: the list shows the token's name, only its first characters (`whmkt_ab12…`), **Read only**, the expiry date, **Last used: Never**, **Calls: 0**, **Active**. The full token is never shown again (reload the page to check).
4. Make a second token `Claude can propose`, Access **Read and propose changes**. Then try a sixth active token: after 5, "You already have 5 active assistant tokens."
5. **Rohan** (Viewer) has no Assistants tab (Viewers cannot use assistants). **Priya** (Owner) sees everyone's tokens with a **Person** column and can revoke any of them; **Kavya** (Marketing manager) sees only her own.

**Try it without an assistant (Terminal)**

Replace `PASTE_YOUR_TOKEN` with the token you copied (keep it out of files you share), and 4200 with your copy's API port (4220 on copy B):

```sh
curl -s http://localhost:4200/v1/mcp -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer PASTE_YOUR_TOKEN' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

6. Expected: a list of tools: `contacts_search`, `contacts_count`, `segments_list`, `segments_preview`, `campaigns_list`, `analytics_weeklyFigures`, `countryPacks_check`. A **Read only** token never lists `segments_create` or `campaigns_draft`.
7. Ask a question: `-d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"contacts_count","arguments":{"marketableFor":["email"]}}}'`. Expected: `"outcome": "executed"` and the totals (all contacts, how many you may email, how many are left out).
8. Change one letter of the token and try again. Expected: HTTP 401 and "This assistant token is not valid…".

**Connect a local assistant (example: Claude Desktop or Claude Code)**

9. Most assistants start a local command (stdio). Add this to the assistant's MCP settings (Claude Desktop: Settings → Developer → Edit config, `claude_desktop_config.json`), with your own folder, port and token:

```json
{
  "mcpServers": {
    "whin-mkt": {
      "command": "node",
      "args": ["/Users/YOU/Projects/whinora-marketing/whin-mkt/apps/api/scripts/mcp-stdio.mjs"],
      "env": {
        "WHINMKT_MCP_URL": "http://localhost:4200/v1/mcp",
        "WHINMKT_ASSISTANT_TOKEN": "PASTE_YOUR_TOKEN"
      }
    }
  }
}
```

   For Claude Code in Terminal: `claude mcp add whin-mkt -e WHINMKT_ASSISTANT_TOKEN=PASTE_YOUR_TOKEN -- node ~/Projects/whinora-marketing/whin-mkt/apps/api/scripts/mcp-stdio.mjs`. Assistants that speak HTTP directly can use the server address with the header `Authorization: Bearer PASTE_YOUR_TOKEN`.
10. Restart the assistant and ask: "How many Lotus customers in India can I email?" and "List my draft campaigns". Expected: answers that match Audience and Campaigns in WHIN-MKT.

**Changes wait for approval**

11. With the **Read and propose changes** token, ask the assistant: "Make a draft campaign called Year-end test for sales by email" (or with curl: `"name":"campaigns_draft","arguments":{"name":"Year-end test","objective":"sales","channels":["email"]}`). Expected: the answer says the request **waits in the Inbox**; no campaign exists yet.
12. As **Priya**, open the **Inbox**. Expected: "Assistant (via MCP): campaigns.draft", requested by the assistant **for Arjun**. Approve it. Expected: Campaigns shows **Year-end test** as a **Draft** (nothing is scheduled or sent; the campaign still needs its own approval, consent and the Compliance guard).
13. As **Priya**, Settings → **AI & agents**: the agent **Assistant (via MCP)** is listed with "Act with approval", 20 actions a day, no sends, no spend. Set it to **Suggest only** and repeat step 11: the answer says nothing was changed. Switch it **off**: every assistant call answers "This agent is switched off". Put it back on **Act with approval**. (It is not offered in "Run a test agent": it is driven from the assistant.)

**Audit, permissions, revoking**

14. As **Priya**, Settings → **Audit log**. Expected: each assistant call as **Assistant (via MCP)** for Arjun (`run_tool`, or `refuse` with the reason for a refused call), and the tokens made and revoked (never the token itself). AI & agents → recent runs shows one run per call.
15. Ask with the **Read only** token for something it may not do (curl `"name":"segments_create"`). Expected: `"outcome": "refused"`, `"code": "tool_not_allowed"`; nothing is made; the refusal is in the audit log.
16. Make **Arjun** a Viewer (Settings → Users), then ask "search contacts named Asha". Expected: the token stops working at once: HTTP 401, "This assistant token is not valid…" (Viewers cannot use assistants), and its call count does not go up. Make him a Marketer again: the same token works again.
   - Ask any assistant (even Priya's, the Owner's) for a segment by score, e.g. curl `"name":"segments_preview","arguments":{"rules":{"version":1,"root":{"op":"and","rules":[{"type":"score","model":"churn","band":["high"]}]}}}`. Expected: `"outcome": "refused"`, `"code": "tool_forbidden"` — assistants and agents never see who has a high score. The same for `segments_create` with a score rule: nothing is made and nothing waits in the Inbox.
17. On the Assistants page press **⋯ → Revoke** on a token and confirm. Expected: **Revoked**; the assistant using it gets "not valid" on its next call.
18. Desert Bloom: as **Layla**, make a token and list campaigns with it. Expected: only Desert Bloom's campaigns, never Lotus's; Lotus tokens are not in her list. The page reads right to left in Arabic.
19. Speed limit: more than 60 calls in a minute with one token answer "Too many attempts. Please wait a moment and try again." until the minute is over.

## Screens

EN Lotus and AR Desert Bloom at 1440 px and 390 px: `screens/m17/` (Home with proposals, the weekly plan, send times, scores, a contact's predictions; M17-04: `*-6-assistants-*` the token list and `*-7-assistant-make-*` making a token).
