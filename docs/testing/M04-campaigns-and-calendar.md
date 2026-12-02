# M04 · Campaigns and calendar — hand-testing guide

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
2. **Signing in.** Password `Whin-Mkt-Local-2026`; the 6-digit code is in the test mailbox **Mailpit** at http://localhost:8026. Use a private window for a second person.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail (spend limit INR 1,00,000) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail (spend limit INR 10,000) |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam Agency | `agency@example.test` | Agency (Lotus Home and Desert Bloom brands only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

3. To change the language: avatar (top right) → **Language**. Phone width: make the window about 390 px wide.
4. Sample campaigns. Lotus Retail: **Diwali offer** (Running, WhatsApp, INR 1,80,000, on the plan's "Diwali offer · WhatsApp" budget line), **Republic Day sale** (Draft), **Monsoon email** (Completed). Desert Bloom: **Ramadan showroom** (Awaiting approval, raised by Sam Agency, waiting in Layla's Inbox). Lotus's approval rules are the defaults: approval when the audience is over 5,000 or the budget over 1,00,000.
5. Write `Pass` or `Fail` (with what you saw) for each step.

## M04-01 · Campaign record

1. Sign in as Kavya. Open **Menu → Campaigns**. Expected: the Campaigns list opens (no "Coming soon"); Diwali offer, Republic Day sale and Monsoon email are listed, each with a **Sample** tag.
2. Click **Diwali offer**. Expected: the header shows a green **Running** chip, the buttons **Edit**, **Pause**, **Complete**; three cards: **Budget vs spent** (INR 1,80,000 with the line's spend below), **Leads** (0) and **ROI**, each with a line saying where the figure comes from.
3. Under the header: Objective Sales, Dates 1 Nov 2026 – 15 Dec 2026, Channels WhatsApp, Plan "FY 2026-27 marketing plan" (a link), Budget line "Diwali offer · WhatsApp · Q3 · INR 2,00,000", Approval "Approved by Priya Sharma on …", Version v1. Expected: all present.
4. Click the tabs **Activities**, **A/B tests**, **Assets**. Expected: each shows a short "nothing yet" message, no error.
5. Click **Audience**. Expected: three figures (Can be reached, In the lists and segments, Left out (no consent)) and the segment "Hindi speakers with WhatsApp consent" as a link.
6. Click **Activity log**. Expected: "Approved · v1" by Priya Sharma and "Created" by Arjun Mehta, newest first.
7. Back on the list, click **New campaign**. Expected: four steps at the top — Goal, Audience, Message, Schedule & budget.
8. Step **Goal**: name "Holi colours", Objective Sales, Marketing plan "FY 2026-27 marketing plan", Plan goal "Leads", Budget line "Republic Day sale · Email · Q4 · INR 1,00,000 left". Click **Next**. Expected: the Audience step opens.
9. Tick "Showroom VIP guests" and "Recent sign-ups". Expected: within a second the three counts appear; "Left out (no consent)" = In the lists − Can be reached. Click **Next**.
10. Tick **Email**, type a short brief in **Message brief**. Click **Next**. Expected: Schedule & budget step, with "Dates are in the company's time zone (Asia/Kolkata)".
11. Enter dates 1 Mar 2027 – 10 Mar 2027 and budget `150000`. Expected: under the budget "INR 1,50,000" (lakh grouping); a box shows Budget line INR 1,00,000 · Other campaigns INR 0 · Left on the line INR 1,00,000, and a note that a budget over what is left needs approval.
12. Click **Save as draft**. Expected: "Campaign saved as a draft."; the campaign page opens with a grey **Draft** chip and the buttons Edit, Archive, Submit.
13. Open **Plan → FY 2026-27 marketing plan → Hierarchy**. Expected: under Q3 "Diwali offer · WhatsApp" the campaign **Diwali offer** is listed as a link; under Q4 "Republic Day sale · Email" **Holi colours** is listed.
14. Switch the language to **العربية**, open Diwali offer. Expected: the page is right-to-left and every label is in Arabic; switch to **हिन्दी** and check the same; switch back to English.

## M04-04 · Campaign approval

1. Sign in as Priya. Open **Settings → Roles & limits** and scroll to **Campaign approval**. Expected: "Every campaign needs approval" unticked, audience 5000, budget 100000, and a **Save rules** button.
2. Sign in as Kavya (private window). Open the same page. Expected: the same rules, read-only, with "Only an Owner can change these rules."
3. As Kavya, open **Holi colours** (from M04-01) and click **Submit**. Expected: the chip becomes **Awaiting approval**; "Approval: Waiting in the Inbox · Open in the Inbox".
4. As Kavya, click **Open in the Inbox** and try **Approve**. Expected: refused — you cannot approve your own request.
5. As Priya, open the **Inbox** → "Holi colours". Expected: type "Campaign approval"; reasons "Budget INR 1,50,000: over the company rule of INR 1,00,000" and "… more than the INR 1,00,000 left on its budget line"; the summary shows Audience (can be reached), Left out (no consent), Budget, Left on the budget line, Channels, Dates and Message brief.
6. Priya clicks **Approve**. Expected: Holi colours becomes **Scheduled** (its first day is in the future); "Approval: Approved by Priya Sharma on <today, time>".
7. As Kavya, **Edit** Holi colours: the page shows "This campaign is approved. Changing the audience, budget, dates, channels or message sends it back for approval." Change only the name to "Holi colours 2027", **Save changes**. Expected: still **Scheduled**.
8. **Edit** again, go to Schedule & budget, change the budget to `120000`, **Save changes**. Expected: **Awaiting approval**, Version v2.
9. As Priya, open the new Inbox item "Holi colours 2027 · v2". Expected: the reason "A change to an approved campaign (version 2) …" and a before/after showing Budget INR 1,50,000 → INR 1,20,000 (only the changed fields).
10. Priya clicks **Send back**. Expected: the campaign is a **Draft** again; its Activity log shows "Changed after approval: sent for approval again" and "Sent back".
11. As Arjun (marketer, limit INR 10,000), create a small campaign: any name, the list "Showroom VIP guests", Email, a brief, dates next month, budget `15000`; on the last step click **Submit**. Expected: **Awaiting approval**; in Priya's Inbox the reason "Commits INR 15,000: over the requester's spend limit of INR 10,000."
12. As Arjun, create another with budget `5000` and **Submit**. Expected: no approval needed — it becomes **Scheduled** at once, "No approval needed (within the rules), cleared on …".
13. As Priya, tick **Every campaign needs approval**, **Save rules** ("Campaign approval rules saved."). As Arjun, submit another `5000` campaign. Expected: **Awaiting approval** with the reason "Company rule: every campaign needs approval." Untick it again and save.
14. Sign in as Layla (Desert Bloom). Open the **Inbox**. Expected: "Ramadan showroom" raised by Sam Agency; **Approve** it. Open **Campaigns → Ramadan showroom**: **Scheduled**, "Approved by Layla Haddad on …".

## M04-06 · Campaign list and saved views

1. Sign in as Kavya, open **Campaigns**. Expected columns: Campaign, Status, Channels, Dates, Budget, Spent, Leads, ROI, Owner. Leads shows "Not tracked yet" where a campaign has no lead source code. Archived campaigns are not shown.
2. Type `diwali` in the search box. Expected: after a moment only Diwali offer.
3. Clear the search. Set **Status** = Running. Expected: only running campaigns; the address bar shows `?status=running`.
4. Set **Channel** = WhatsApp. Expected: only running WhatsApp campaigns.
5. Click **Save view**, name it "Running WhatsApp", leave "Share with the company" unticked, **Save view**. Expected: "View saved."; the **Saved views** select shows "Running WhatsApp" under "My views".
6. Choose **All campaigns** in Saved views. Expected: all campaigns again. Choose "Running WhatsApp". Expected: both filters come back.
7. Sign in as Arjun in a private window and open Campaigns. Expected: "Running WhatsApp" is **not** in his Saved views (it is Kavya's own).
8. As Kavya, open **More filters**: Brand, Plan, Owner, From and To. Set **From** = 1 Jan 2027. Expected: Diwali offer and Monsoon email disappear (they end before then).
9. Clear the filters. Click **Export CSV** (in the grid's menu). Expected: a file `campaigns-<date>.csv` downloads; it opens in a spreadsheet with the columns Name, Status, Channels, Brand, Plan, Owner, Starts, Ends, Currency, Budget, Spent, Leads, ROI %.
10. Create a draft named `=1+1` (New campaign → name → Save as draft), export again and open the file. Expected: the name shows as the text `'=1+1`, not as 2.
11. Tick **Diwali offer** and **Republic Day sale**, click **Pause**. Expected: a "Result per campaign" window — Diwali offer "Done: Paused", Republic Day sale "This campaign's status does not allow that step." Close it; Diwali offer shows **Paused**.
12. Open Diwali offer and click **Resume**. Expected: **Running** again. Back on the list tick **Monsoon email** and the `=1+1` draft, click **Archive**. Expected: both "Done: Archived" and they leave the list; Status = Archived shows them.
13. Make the window 390 px wide. Expected: the list becomes cards (name, status, channels, budget, ROI), no sideways scrolling; the record page and the wizard also fit.
14. Sign in as Rohan (viewer). Expected: the list and campaign pages open; no **New campaign**, no tick boxes, no Edit/Pause buttons. Sign in as Sam Agency (Lotus Retail): only Diwali offer (Lotus Home) is listed; New campaign asks for a Brand.
15. Switch to **العربية** and **हिन्दी**. Expected: list, filters and saved views are translated; Arabic is right-to-left.

_Sections for M04-02 (activities and calendar), M04-03, M04-05 (A/B tests) and later M04 stories are added as those stories are built._
