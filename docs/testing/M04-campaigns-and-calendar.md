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
4. Sample campaigns. Lotus Retail: **Diwali offer** (Running, Email and WhatsApp, INR 1,80,000, on the plan's "Diwali offer · WhatsApp" budget line, with four activities: a WhatsApp broadcast, a gift guide email, a social reel and Meta ads, most with results), **Republic Day sale** (Draft), **Monsoon email** (Completed). Desert Bloom: **Ramadan showroom** (Awaiting approval, raised by Sam Agency, waiting in Layla's Inbox; channels Email and SMS; two activities: an Iftar preview evening and an SMS reminder). Lotus's approval rules are the defaults: approval when the audience is over 5,000 or the budget over 1,00,000.
5. Write `Pass` or `Fail` (with what you saw) for each step.

## M04-01 · Campaign record

1. Sign in as Kavya. Open **Menu → Campaigns**. Expected: the Campaigns list opens (no "Coming soon"); Diwali offer, Republic Day sale and Monsoon email are listed, each with a **Sample** tag.
2. Click **Diwali offer**. Expected: the header shows a green **Running** chip, the buttons **Edit**, **Pause**, **Complete**; four cards: **Budget vs spent** ("INR 68,500.50 spent of INR 1,80,000.00 · Sum of the activities' costs"), **Leads** (247, from the activities), **ROI** and **Reach** (74,000), each with a line saying where the figure comes from.
3. Under the header: Objective Sales, Dates 1 Nov 2026 – 15 Dec 2026, Channels Email · WhatsApp, Plan "FY 2026-27 marketing plan" (a link), Budget line "Diwali offer · WhatsApp · Q3 · INR 2,00,000", Approval "Approved by Priya Sharma on …", Version v1. Expected: all present.
4. Click the tabs **Activities**, **A/B tests**, **Assets**. Expected: Activities lists 4 activities and A/B tests 2 tests; **Assets** shows the "Diwali hero banner" (M05-02); no error.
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
5. As Priya, open the **Inbox** → "Holi colours". Expected: type "Campaign approval"; reasons "Budget INR 1,50,000: over the company rule of INR 1,00,000", "Commits INR 1,50,000: over the requester's spend limit of INR 1,00,000" (Kavya's own limit) and "… more than the INR 1,00,000 left on its budget line"; the summary shows Audience (can be reached), Left out (no consent), Budget, Left on the budget line, Channels, Dates and Message brief.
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
14. Sign in as Rohan (viewer). Expected: the list and campaign pages open; no **New campaign**, no tick boxes, no Edit/Pause buttons. Sign in as Sam Agency (he starts in Desert Bloom: avatar → company → **Lotus Retail**): only Diwali offer (Lotus Home) is listed; New campaign asks for a Brand.
15. Switch to **العربية** and **हिन्दी**. Expected: list, filters and saved views are translated; Arabic is right-to-left.

## M04-02 · Campaign activities

1. Sign in as Kavya. Open **Campaigns → Diwali offer**. Expected: the **Activities** tab is open; a blue note says "Results are typed in by hand for now. Nothing is sent from WHIN-MKT yet…"; four activities are listed (Diwali offer broadcast – WhatsApp, Diwali gift guide email – Email, Diwali lights reel – Social post, Meta ads: Diwali decor – Ad) with status, start, owner, cost, reach, clicks and leads.
2. Look at the totals above the list and the cards at the top of the page. Expected: Cost INR 68,500.50, Reach 74,000, Clicks 3,950, Leads 247. "Budget vs spent" says "INR 68,500.50 spent of INR 1,80,000.00 · Sum of the activities' costs"; Leads shows 247 with "Sum of the leads typed in on the activities"; a **Reach** card shows 74,000 and "3,950 clicks · from 4 activities".
3. Open **Campaigns** (the list). Expected: Diwali offer's Spent shows INR 68,500.50 with the small words "From activities", Leads 247 "From activities". Republic Day sale (no activities) still shows "From the budget line".
4. Back on Diwali offer, click **Diwali gift guide email**. Expected: a side sheet with the channel, status, dates and times (and "Dates are in the company's time zone (Asia/Kolkata)"), owner, cost 3500.5, the destination link, **UTM tags** (Source `email`, Medium `email`, Campaign `diwali-offer`, Content `diwali-gift-guide-email`), each with a **Copy** button, and a **Tracked link** `https://lotusretail.example/diwali/gifts?utm_source=email&utm_medium=email&utm_campaign=diwali-offer&utm_content=diwali-gift-guide-email` with Copy. Click Copy next to the tracked link. Expected: the button says "Copied"; paste it somewhere to check.
5. The sheet also says "Only people in the campaign's audience who gave consent for Email can get this message. Nothing is sent from here." Close the sheet.
6. Click **Add activity**. Choose channel **Social post**, name `Diwali countdown reel`, starts 12 Dec 2026 18:00, ends 12 Dec 2026 18:30, cost `2500`, destination link `https://lotusretail.example/diwali`. Expected: before saving, the UTM tags show Source `social`, Medium `social`, Campaign `diwali-offer`, Content `diwali-countdown-reel`, and the tracked link is built. Click **Save activity**. Expected: "Activity added."; it is in the list and the Cost total is now INR 71,000.50.
7. Click **Add activity** again: channel **SMS**. Expected: an orange note says SMS is not a channel of this campaign and must be added to the campaign first (an approved campaign then goes back for approval). Click Save with a name and times. Expected: refused with the same explanation; nothing is added.
8. Change the channel to **Email**, name `Late email`, starts **20 Dec 2026** 10:00, ends 20 Dec 2026 10:30. Save. Expected: refused: "An activity must take place within its campaign's dates…". Nothing changes on the campaign.
9. Set the dates back to 14 Dec 2026, and the cost to `1.005`. Save. Expected: the cost field says it is not valid (only 2 decimals for INR). Change it to `200000`. Save. Expected: refused: "The activities' costs would be more than the campaign's budget. Raise the campaign's budget first…". Click **Cancel** (confirm leaving if asked).
10. Open **Diwali countdown reel**, tick **Type my own UTM tags**, set Source to `Instagram` and save. Expected: Source is refused (lower-case letters, digits, - _ and . only). Change it to `instagram` and save. Expected: saved; opening it again shows your own tags. Untick the box and save: the tags made automatically come back.
11. Open **Diwali countdown reel**, type Reach `5000`, Clicks `120`, Leads `9`, status **Completed**, save. Expected: the totals and the top cards go up (Leads 256, Reach 79,000).
12. Open it again and click **Remove** → confirm. Expected: "Activity removed."; the totals go back to step 2's figures. Open the **Activity log** tab. Expected: "Activity added", "Activity changed" and "Activity removed" entries with Kavya's name. As Priya, **Settings → Audit log** shows create, update and delete entries for the record type campaign activity.
13. Open **Campaigns → Monsoon email** (Completed). Expected: no **Add activity** button. As Kavya, **Edit** Diwali offer and set the end date to 10 Dec 2026, **Save changes**. Expected: refused: "These dates would leave some of the campaign's activities outside…" (the Meta ads run until 15 Dec).
14. Sign in as Rohan (viewer). Open Diwali offer → Activities. Expected: the list and totals show; no Add activity; opening an activity shows everything read-only with no Save or Remove.
15. Sign in as Sam Agency and switch the company to **Lotus Retail** (avatar → company; he starts in Desert Bloom). Expected: Diwali offer's activities show (Lotus Home); Republic Day sale cannot be opened. Sign in as Layla: **Ramadan showroom → Activities** shows "Iftar preview evening" (Event, AED 6,000) and "Showroom evening reminder" (SMS); Lotus's activities are never visible.
16. Switch to **العربية** and **हिन्दी**, and make the window 390 px wide. Expected: the tab, the sheet and the notes are translated; Arabic is right-to-left; on the phone the activities are cards and the sheet is full screen; amounts keep lakh grouping (INR 68,500.50).

## M04-03 · Marketing calendar

1. Sign in as Kavya. Open **Campaigns** and click **Calendar** (top right). Expected: **Marketing calendar** for the current month, Monday to Sunday, today highlighted; a legend explains clashes, empty weeks, holidays and moving.
2. Click **Previous** until **November 2026**. Expected: a blue **Diwali offer** bar across every week of the month (it runs 1 Nov – 15 Dec); activities on their days with their time and colour by channel: 5 Nov "10:00 Diwali offer broadcast", 8 Nov "09:00 Diwali gift guide email", 10 Nov "18:00 Diwali lights reel", 15 Nov "00:00 Meta ads: Diwali decor" (shown again at the start of each later week while it runs). The address bar shows `?date=…`.
3. On 8 Nov. Expected: a dashed tag "Diwali (approx.)": festival dates come from the India country pack and are marked approximate. Open **December 2026**: 25 Dec shows "Christmas" with no "(approx.)" (fixed by law).
4. Weeks with no activity at all are striped (e.g. the weeks after 15 Dec). Expected: the legend says "Empty week: a whole Monday–Sunday week with no activity (striped)".
5. Set **Channel** = Email. Expected: only the email activity remains; the address shows `channel=email`. Reload the page: the filter is still set. Set **Brand** = Lotus Home and **Campaign** = Diwali offer: same result; **Clear filters** brings everything back.
6. Click **Week**. Expected: one week with each day's date and its activities, or "Nothing planned". Click **List**: the month day by day, with the campaigns and seasons first.
7. Clash: open **Diwali offer → Activities** and add three **Email** activities on 3 Dec 2026 (any names and times, cost empty). Back on the calendar (December). Expected: 3 Dec is outlined and says "Clash: 3 × Email"; the three entries are outlined too. (Rule: more than 2 activities of one channel for one brand on one day.) Remove two of them afterwards.
8. Drag **Diwali gift guide email** from 8 Nov to 9 Nov. Expected: "Diwali gift guide email moved to 9 Nov 2026."; it is on 9 Nov at 09:00. Click it, set **Move to (first day)** = 16 Dec 2026 and click **Move**. Expected: refused with "An activity must take place within its campaign's dates…"; it stays on 9 Nov.
9. Keyboard: press Tab until the activity on 9 Nov is focused and press Enter. Expected: a window with channel, status, when, campaign, brand and owner, and the buttons **One day earlier**, **One day later**, and **Move to (first day)**. Click **One day earlier**. Expected: it is back on 8 Nov.
10. Drag the **Diwali offer** bar one day later (drop on the day after its first day). Expected: a window "Move this campaign?" saying it will run 2 Nov – 16 Dec, its activities move by the same number of days, and (it was approved by Priya in the Inbox) "This campaign is approved. Moving it changes its dates, so it goes back for approval…". Click **Move and send for approval**. Expected: "Diwali offer moved and sent for approval again."; its status becomes **Awaiting approval**, every activity moved one day; Priya's Inbox has "Diwali offer · v2" with the new dates.
11. Open the Diwali offer bar again. Expected: "This campaign is waiting in the Inbox: wait for the decision, or withdraw the request, before moving it." with no move buttons. As Priya, approve the Inbox item. (To put the dates back, move the bar one day earlier and approve again.)
12. **Monsoon email** (July 2026, Completed): open its bar. Expected: it cannot be moved.
13. Click **Download calendar file (ICS)** while Channel = WhatsApp. Expected: a file `marketing-calendar-<from>-<to>.ics` downloads. Import it into Google Calendar, Outlook or Apple Calendar. Expected: the Diwali offer as an all-day event and the WhatsApp broadcast at 10:00 India time; no contact names, emails or phone numbers anywhere in it. Downloading again and importing replaces the same events (no duplicates).
14. Sign in as Layla (Desert Bloom) and open the calendar at **February 2027**. Expected: a dashed grey **Ramadan (approx.)** bar from 8 Feb to 9 Mar, the **Ramadan showroom** bar (18 Feb – 19 Mar), "Showroom evening reminder" (SMS) on 24 Feb and "Iftar preview evening" (Event) on 25 Feb; no Lotus items. Ramadan showroom waits in the Inbox, so its bar cannot be moved.
15. Sign in as Rohan (viewer). Expected: the calendar shows everything; dragging does nothing and opening an item says "You can see this but not move it."
16. Make the window 390 px wide. Expected: the month and week grids give way to the day-by-day list (no sideways scrolling); opening an item still offers the move buttons. Switch to **العربية** (right-to-left, Saturday/Sunday at the left end) and **हिन्दी**: everything is translated.

## M04-05 · A/B tests

Nothing is sent yet (email, WhatsApp, SMS and push sending come in M06/M07): a test's results are **mock** (sample figures or typed in by hand) and "send the winner to the rest" is a **recorded step**, labelled "Recorded, not sent". The seeded WhatsApp test is decided by the scheduler on 6 Dec 2026, 11:00; if you test after that, step 3 shows **Needs attention** instead of **Running** (no clear winner, a person is asked) and step 5 still works.

1. Sign in as Kavya. Open **Campaigns → Diwali offer → A/B tests**. Expected: a blue note "Nothing is sent yet: …"; two tests, **Gift guide subject line** and **WhatsApp offer**.
2. Look at **Gift guide subject line**. Expected: status **Completed** and a **Mock results** tag; What to test "Subject line", Channel Email, Activity "Diwali gift guide email", Winner metric "Opened", Test group "20 % of the audience: 700 people; 2,800 get the winner", Split "A 50 % · B 50 %", Wait "4 h, the winner is picked on 8 Nov 2026, 13:00". A "22.0 % opened" (350 sent · 77 opened · 14 clicked · 3 ordered); B "32.0 % opened" with a green **Winner** tag. Note: **"B is ahead, likely real (95 %)."** and "Two-proportion z-test, p = 0.0029". Below: "Winner: B. Picked by the numbers after the wait." and **Recorded, not sent** "Send B to the remaining 2,800 people on 8 Nov 2026, 13:00, as a step of "Diwali gift guide email"."
3. Look at **WhatsApp offer**. Expected: **Running**; Winner metric "Clicked"; A "Up to 30% off" 6.5 % clicked, marked **Ahead so far**; B "Free design visit" 4.6 % clicked; no "opened" figures (WhatsApp does not report opens). Note: **"Too early to tell: A is ahead so far; need about 1,640 more per variant."**
4. On WhatsApp offer click **View**. Expected: the form opens read-only with "This test has started or ended, so it can no longer change." and no **Save**. Close it.
5. Click **Pick the winner now**. Expected: a window with Winner = A (the leader) and "The winner goes to the remaining 2,940 people. … this is a recorded step: nothing is sent." Click **Send A to the rest**. Expected: "Winner picked. The send to the rest is recorded."; the test is **Completed**, "Winner: A. Picked by Kavya Nair." (whoever picks it: anyone who may send, e.g. Arjun too, can pick) and a **Recorded, not sent** line with today's time (or 10:00 the next morning if it is after 21:00: India's promotional window).
6. Open **Republic Day sale** (Draft) **→ A/B tests → New A/B test**. Expected: Channel Email, What to test "Subject line", Winner metric "Opened", Test group 20, Wait 4, "If there is no clear winner" = **Ask a person (Inbox)**, start 20 Jan 2027 11:00. The message is asked once ("Same in every variant"); each variant asks only its subject line.
7. Type Share of A = 60. Expected: "Shares total 110 % (must be 100 %)." in red. Click **Split evenly**: "Shares total 100 %". Click **Add variant** twice: C and D appear; **Add variant** disappears at four; Split evenly gives 25 % each. Remove C and D, Split evenly again.
8. Change Channel to **WhatsApp**. Expected: Winner metric switches to "Clicked", "Opened" cannot be chosen ("WhatsApp and SMS do not report opens."), and "Subject line" cannot be chosen ("WhatsApp and SMS have no subject line."). Set What to test = Message, Start time **22:00**, name "Night test", messages A "Republic Day: extra 10% this weekend. Reply STOP to opt out." and B "Back again? Extra 10% for you. Reply STOP to opt out.", **Save**. Expected: refused, saying promotional messages may only go out between 10:00 and 21:00 (Asia/Kolkata) and the next allowed time. Set 11:00 and **Save**: "A/B test added.", the test is a **Draft**.
9. **New A/B test** again (Email, Subject line), message "Our sale. Unsubscribe any time.", subject A "The best deals, guaranteed", subject B "Republic Day sale". **Save**. Expected: refused: "Variant A: a claim that needs proof (best)" (the brand's content checks). Close without saving.
10. On the Night test click **Schedule test**. Expected: "Submit the campaign and get it approved first: a test goes out only with an approved campaign."
11. Back to **Diwali offer** (approved by Priya) **→ New A/B test**: Email, Subject line, message "Gifts for everyone. Unsubscribe any time.", subjects "Last days of Diwali" and "Your Diwali picks", start tomorrow 11:00, **Save**. Expected: "A/B test added. The campaign was approved, so it goes back for approval with this change."; the campaign's status becomes **Awaiting approval**. As Priya, open the **Inbox** item "Diwali offer · v<next>" (v4 if you moved the campaign in M04-03 steps 10–11, else v2): the reason says "… message or A/B tests changed" and an **A/B tests** field lists every test with its variants. Approve it: the campaign is **Running** again.
12. **Activity log** tab of Diwali offer. Expected: "A/B test added", "Changed after approval: sent for approval again", "A/B test winner picked (send to the rest recorded)". Settings → Audit log shows the A/B test records (create, update).
13. Sign in as Layla (Desert Bloom). **Campaigns → Ramadan showroom → A/B tests**. Expected: **Showroom reminder wording**, a **Draft** SMS message test on "Showroom evening reminder", Winner metric "Clicked", both variants ending "To stop, send B to 7726" (the UAE opt-out). No Lotus tests anywhere.
14. Sign in as Rohan (viewer), Diwali offer → A/B tests. Expected: the tests and results; no **New A/B test**, **Edit**, **Schedule**, **Enter results**, **Pick the winner now** or **Cancel test**; **View** opens the form without **Save**.
15. Sign in as Sam Agency and switch the company to **Lotus Retail** (avatar → company; he starts in Desert Bloom). Expected: the Diwali offer's tests are visible (Lotus Home brand); Republic Day sale (no brand) is not reachable.
16. Make the window 390 px wide on Diwali offer. Expected: the **Budget vs spent** card shows "INR 1,80,000.00" inside the card (no overflow); the tests stack, the variant bars and notes are readable, no sideways scrolling. Switch to **العربية** (right to left) and **हिन्दी**: every word, including the significance note ("B متقدّم، والفرق على الأرجح حقيقي (95٪)."), is translated.

## M04 system test fixes · new checks

These steps check the refusals added after the M04 system test. Do steps 6–8 **before** M04-05 step 5 (they need the seeded **WhatsApp offer** test still Running), or after a fresh `pnpm db:reset`.

1. Sign in as Kavya. **New campaign**, any name, Objective Sales, **Next** until Schedule & budget, budget `150000.005`, **Save as draft**. Expected: the budget field says it is not valid (INR takes 2 decimals). Change it to `150000.50` and save: saved. As Priya, **Settings → Roles & limits → Campaign approval**, budget `100000.005`, **Save rules**: refused the same way.
2. Submit that campaign (it is over the rule). As Priya, open its Inbox item. Expected: the reason says "Budget INR 1,50,000.50: …" and the summary's Budget says exactly "INR 1,50,000.50" (the same amount in both).
3. Use **Holi colours** after Priya approved it (M04-04 step 6, before step 8): as Kavya **Edit**, step Goal, change **Budget line** to "Diwali offer · WhatsApp", **Save changes**. Expected: **Awaiting approval**, a new version; Priya's Inbox item shows **Budget line** before ("FY 2026-27 marketing plan · Republic Day sale") and after ("… · Diwali offer"), and "… more than the … left on its budget line" (the Diwali line has only INR 20,000 left). Removing the plan from an approved campaign also sends it back for approval.
4. As Kavya, **Edit Diwali offer**, untick **WhatsApp** (keep Email), **Save changes**. Expected: refused: "This channel is still used by the campaign's activities or A/B tests. Cancel them, or move them to another channel, before removing it."; nothing changes.
5. Open **Republic Day sale** (Draft) with the **Night test** from M04-05 step 8 (20 Jan 2027 11:00). **Edit**, set the start date to 21 Jan 2027, save. Expected: refused: "These dates would leave an A/B test of the campaign outside them…". On the **Calendar** (January 2027) drag the Republic Day sale bar one day later and confirm. Expected: it moves to 21–27 Jan, and on its **A/B tests** tab the Night test now starts **21 Jan 2027, 11:00** (same time, one day later).
6. As Kavya, open **Diwali offer** and click **Pause**. Open **A/B tests**. Expected: **WhatsApp offer** shows "The campaign is not Running: the winner is picked, and sent to the rest, only once it runs again." and no **Pick the winner now** button. Its decision time may pass while Paused: nothing is picked and no send to the rest is recorded; the Activity log shows "A/B decision waits" once.
7. Click **Resume**. Expected: Running again; **Pick the winner now** is back on WhatsApp offer (the scheduler also decides it at its next run if its time has passed).
8. On the calendar, drag **Diwali offer** 30 days later. Expected: refused: "These dates would leave an A/B test of the campaign outside them…" (the running WhatsApp offer test does not move).
9. Sent back without Resubmit: as Priya, open Arjun's INR 15,000 campaign from M04-04 step 11 in the Inbox and **Send back** with a comment. As Arjun, open that Inbox item. Expected: no **Resubmit** button (only Withdraw). Open the campaign (a **Draft**), change the budget to `9000`, **Submit**. Expected: **Scheduled** (within his limit); the old Inbox item now shows **Withdrawn**, nothing is left waiting.
10. Sign in as Layla **before** approving Ramadan showroom (M04-04 step 14): **Ramadan showroom → Activities** → open "Showroom evening reminder". Expected: a note "This campaign is waiting in the Inbox: until it is decided, only the results … can be filled in"; dates, cost and status cannot be changed, and there is no **Add activity**. On the calendar its items cannot be moved.
11. As Kavya, open **Diwali countdown reel** (M04-02 step 6, before you remove it) and set its status to **Cancelled**, save. Expected: the Cost total drops by INR 2,500 (a cancelled activity spends nothing). Set it back to **Scheduled**: the cost counts again.
12. Sign in as Rohan (viewer), **Campaigns → Save view**. Expected: only a name to type; no "Share with the company" box. The view is saved as his own.
13. Download the calendar file (ICS) for November, move **Diwali gift guide email** one day on the calendar, download and import again. Expected: the calendar app moves the event (each event has a SEQUENCE that goes up when it moves, and a LAST-MODIFIED time), no duplicate.
14. Switch to **العربية** and open Diwali offer. Expected: Objective is labelled "الغاية" and the plan goal "هدف الخطة" (two different words).

_Sections for later M04 stories are added as those stories are built._

## M04-01 fix (11 Dec 2026) · owner feedback on the campaign wizard

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| F1 | In Safari, Schedule & budget: click the calendar button of **Starts on**, pick a date. | The date is filled in and the calendar closes. Open it again and click elsewhere on the page: it closes. | | |
| F2 | In a company with no lists or segments, New campaign → Audience. | A note "You have no lists or segments yet." with what to do, and buttons **Import contacts** and **Make a segment**. | | |
| F3 | Schedule & budget: open **Where its leads come from**. | A list of your contact sources by name (Form, Business finder (Google Maps), Webhook…) and "Not counted". Choose one, save: the campaign's leads and cost per lead count new contacts from that source while it runs. | | |
