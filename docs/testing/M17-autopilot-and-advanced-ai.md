# M17 · Autopilot and advanced AI — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

M17 wave 1 covers **M17-01** (Autopilot mode: your own mode with a company default, a weekly agent plan in the Inbox, one-tap approve / edit / skip, undo, a kill switch and a weekly outcome report), **M17-02** (send-time optimisation: each person's best time per channel, quiet hours respected, the audience's best time for new people, a control group to measure the lift) and **M17-03** (predicted "likely to buy" and "churn risk" scores with their top reasons, segments by score, a monthly retrain and a daily drift check). Everything is in the **AI agents** app (Menu → My work), on Home in Autopilot mode, and on each contact. The AI is the local fake provider: nothing leaves this Mac. Working decisions: WD-218 to WD-222 (`docs/compliance/working-decisions.md`). M17-04 (MCP server) is not in this wave.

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
6. On AI agents, on **Group the customers at risk of leaving**, press **Approve**. Expected: "Approved…", the card shows **Approved**, **Open the segment** and **Undo**. In **Audience → Segments**: **At risk of churn (high score)** (rule: "Churn score is high"). In **Settings → Audit log**: the segment was created by "Strategist agent for Priya Sharma".
7. On **Prepare the year-end sale campaign**, press **Edit**: change the name to "Year-end thank-you", tick **SMS** off/on as you like, press **Save changes**. Expected: "Changed. It waits for approval again." and the card says **Edited**. In the Inbox the old request is **Withdrawn** and a new one has the new name.
8. Press **Approve** on it. Expected: **Open the draft campaign** opens a **Draft** campaign "Year-end thank-you" with **no budget**, on the segment from step 6. Nothing was scheduled or sent (Mailpit has nothing new).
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
4. Quiet hours (pack rules): a WhatsApp best hour of 23:00 in India is moved to **10:00 the next morning** (India's promotional window 10:00–21:00); in the UAE to 09:00. (Checked by the automated tests; WhatsApp broadcasts do not use profiles yet — see Known gaps.)
5. Change **Control group share** to 20 %: "Saved." Arjun (Marketer) cannot change it.

## M17-03 · Predictive lead and churn scores

1. As **Priya**, AI agents → **Scores**. Expected: two cards, **Likely to buy (open leads)** and **Churn risk (customers)**, each with how the model was made (**Starter model (not enough outcomes yet)** or **Trained on your outcomes**), the version and date, how many outcomes it learnt from, the accuracy (AUC) when it can be measured, **Next monthly retrain**, people per band, **What matters most** (e.g. "Days since the last purchase · raises the score") and **Highest scores** with each person's main reason.
2. Read the note at the top: scores use only what people did (opens, clicks, visits, purchases, survey answers), never who they are, and only for people with **profiling consent**.
3. Open a scored person (a name under Highest scores). Expected: the **Predictions** card shows e.g. **Churn risk (customers) · Score 46, medium** and up to three reasons ("Bought 2 times in a year — lowers the score").
4. Open a contact **without** profiling consent. Expected: "No scores: this person has not given profiling consent." Give profiling consent on **Consent**, then **Retrain now**: if they are a customer or an open lead, a score appears. Withdraw it again: the card says no consent at once; the score is gone after the next scoring.
5. Press **Make score segments**. Expected: "2 segments made": **Likely to buy (high score)** and **At risk of churn (high score)** in Audience → Segments. In a new segment, **Predicted score** is a condition (Score: Churn risk / Likely to buy; Band: High / Medium / Low). Only people with profiling consent are ever in them.
6. Press **Retrain now** (Owner, Marketing manager). Expected: "Retrained and scored again."; the version goes up. With enough won / lost leads or repeat buyers (30 outcomes, at least 8 of each), the card says **Trained on your outcomes** with an AUC.
7. Drift: each day the scores are worked out again and compared with what the model learnt from; a large shift shows **Large drift**, retrains at once and puts a **Score model retrained** notice in the Inbox. (Starter models with few outcomes show "Drift not measured".) The monthly retrain happens by itself 30 days after training.
8. Who may: **Rohan** (Viewer) and the **Agency** member do not see the Scores tab or scores on contacts; **Arjun** sees scores but has no Retrain now.
9. Erasure: erase a scored contact (Audience → contact → Privacy → erase). Their scores and send-time profiles are deleted.

## Screens

EN Lotus and AR Desert Bloom at 1440 px and 390 px: `screens/m17/` (Home with proposals, the weekly plan, send times, scores, a contact's predictions).
