# M13 · Ads integration — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

The M13 system test fix round changed several expectations (marked in the steps: 1.1, 1.2, 1.6, 1.9, 1.16, 2.6, 2.6b, 3.6, 3.7b, 3.10, 3.11, 4.2, 4.11, 4.11b).

Wave 1 covers M13-01 (connect Google, Meta and LinkedIn ad accounts; daily spend and results) and M13-02 (audiences sent to ad platforms). Wave 2 covers M13-03 (offline conversions sent back to the platforms) and M13-04 (ads pacing by the Ads agent). Everything is in the **Ads** app (Menu → Channels → Ads). **No real ad platform is ever contacted**: each platform's sign-in page is a test page of this app that says so.

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. A review copy uses its own ports: **copy B** is http://localhost:3220 (API :4220, folder `whin-mkt-b`). Replace 3200 with the copy's port everywhere below.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt` (or the review copy's folder), then `pnpm install`, `pnpm db:reset` and `pnpm start:all`.
2. **Test mailbox (Mailpit):** http://localhost:8026. It holds the sign-in codes.
3. **Signing in.** The password is `Whin-Mkt-Local-2026`. The 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. Sample data (from `pnpm db:reset`; dates are counted from today):
   - **Lotus Home ad accounts:** Google Ads **Lotus Home · Search** and Meta ads **Lotus Home**, both synced with the last **14 days** of campaigns, spend and results. Most campaigns are mapped to the **Diwali offer** campaign, and their spend is on the Diwali plan's **Ads** budget line (Q3 · Ads), not its WhatsApp line; **Display · Remarketing** (Google, with a sync error "report not ready") and **Reels · Lights and decor** (Meta) are not mapped. LinkedIn ads **Lotus Home (old billing)** has a **failed sync** (billing problem) and an Inbox notice.
   - **Lotus Home audiences:** **Recent sign-ups · Meta**, made from the segment **Recent sign-ups** (8 people sent, 2 left out without consent for profiling and ads), and its lookalike **Recent sign-ups · lookalike 1% IN**.
   - **Desert Bloom:** one Meta ads account **Desert Bloom** (AED), mapped to **Ramadan showroom**.
5. The API checks for due work about every minute: the daily sync runs from **06:00** company time, the daily audience refresh from **05:00**, the daily pacing check from **07:00**, and consent withdrawals and erasures are taken out of audiences within about a minute. Offline conversions are collected and uploaded about every **5 minutes** for accounts where they are on (all accounts start **off**).

## M13-01 · Connect Google, Meta and LinkedIn ad accounts

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | As Priya, open **Ads**. | Tab **Ad campaigns**: Lotus Home's Google and Meta campaigns with their WHIN campaign (**Diwali offer** or **Not mapped**), spend in ₹, results and cost per result. **Display · Remarketing** shows **Sync error**. The cards at the top show **Ad spend** (with a note "… of it is left out of budgets (entered by hand)" when some synced days are held back), **Leads from ads** with "also … conversions · … clicks" under it (results of different kinds are never added together), **Not mapped to a campaign** (at least 2) and **Accounts needing attention** (at least 1). | | |
| 1.2 | Open **Display · Remarketing**. | The side panel says the campaign could not be synced: the platform's report is not ready. The test platform never reports days for this campaign, so no days are listed. | | |
| 1.3 | Open **Reels · Lights and decor**, choose WHIN campaign **Diwali offer**, **Save**. | "Mapping saved. Spend moved." The row now shows Diwali offer. | | |
| 1.4 | Open **Budget** → the Diwali plan → **Spend entries**. | Daily "Meta ads · …" and "Google Ads · …" entries with the chip **Synced from ads**; they cannot be opened to edit and have no Edit / Remove actions. | | |
| 1.5 | Open **Analytics → Campaign ROI** for **Diwali offer**. | The spend includes the synced ad spend (it grew after 1.3). | | |
| 1.6 | In Ads, open the tab **Ad accounts**. Also look at it 390 wide (phone). | Three Lotus Home accounts: Google (**Connected**, last sync today), Meta (**Connected**), LinkedIn with **Sync failed** and "The platform reports a billing problem on this account". On the phone the LinkedIn card shows **Sync failed** and the reason too. Meta says "Some months entered by hand": the sample bill "Meta Platforms (sample)" on the Diwali campaign holds back that month's Meta Diwali days; open Meta and the panel lists it under **Left out of budgets because of these hand entries**. | | |
| 1.7 | Open the **Inbox**. | A notice from the Ads agent that the LinkedIn ad account sync failed. | | |
| 1.8 | Back in Ads → Ad accounts, press **Connect ad account**. Brand **Lotus Home**, platform **Google Ads**. | The window lists the permission `https://www.googleapis.com/auth/adwords`, says access renews by itself and that no real platform is called. | | |
| 1.9 | Press **Continue to the platform**. | A page "Google Ads — sign in (test)" with a dashed test note, the login `marketing@lotushome.example` and the permission. | | |
| 1.10 | Press **Allow**. | The account picker: **Lotus Home · Search** is ticked off as **already connected** and cannot be picked; **Lotus Home · Display**; **Lotus Home · Global (USD)** marked "not in INR: results sync, spend is not added to budgets". | | |
| 1.11 | Tick **Lotus Home · Display** and **Lotus Home · Global (USD)**, press **Add 2 accounts**. | Back on Ad accounts: "Ad account connected and synced"; the new account opens in a side panel: **Connected**, synced, a first sync covering 30 days. The USD account says it is in another currency and posts no spend. No password or token is shown anywhere. | | |
| 1.12 | Press the browser's **Back** button twice to the picker page. | "This choice has expired": accounts are picked once. | | |
| 1.13 | Connect **Meta ads** for Lotus Home but press **Deny** on the test page. | "The account was not connected" with the reason; nothing new in the list. | | |
| 1.14 | Connect **Meta ads** for Lotus Home, Allow, pick **Lotus Home Offers**. | Connected; access "Ends …" in about 60 days (Meta does not renew by itself). | | |
| 1.15 | Open the Google **Lotus Home · Search** account, press **Sync now**. | "Synced."; a new line on top of **Recent syncs**: "Sync now", the dates of the last 7 days, the campaigns and spend days posted. (After days of failed syncs the next good sync reads every missed day, up to 90 days back; an account that never synced well reads 30 days. Covered by the automated tests.) | | |
| 1.16 | **Double counting.** In Budget → Diwali plan → Spend entries, add an entry: today's date, amount 25,000, vendor **Meta Platforms Ireland**, channel **Ads**, status **Actual**, budget line **Diwali offer · Q3 · Ads**. Then in Ads → Ad accounts open Meta **Lotus Home**, **Sync now**. | The account shows "Some months already have this platform's bill entered by hand…"; the sync line says some days were left out, and **Left out of budgets because of these hand entries** lists your entry ("on the campaign's budget line", this month). In Spend entries this month's synced Meta days for Diwali are gone (not counted twice); none of the synced entries are on the Diwali **WhatsApp** line. Remove your hand entry and **Sync now** again: they come back. An untagged "Google Ads" bill that names no account hides nothing; one whose description names the account (e.g. its id) holds back that account's days only. | | |
| 1.17 | Open the account from 1.11 (Display), press **Disconnect**, confirm. | It leaves the list. **Settings → Audit log**, record type **Ad account**: entries for create, sync and disconnect (no tokens in the details). | | |
| 1.18 | Sign in as **Arjun** (Marketer). Ads → Ad accounts. | Accounts are listed with spend; no **Connect ad account**; in an account no Sync now / Reconnect / Disconnect. In Ad campaigns Arjun can change a mapping. | | |
| 1.19 | Sign in as **Rohan** (Viewer). Ads. | Everything is visible with spend; opening a campaign shows its WHIN campaign as text (no Save). | | |
| 1.20 | Sign in as **Sam** (Agency). Ads. | Only Lotus Home; **no money** anywhere (no spend, no cost per result, a note that spend is shown to people who may see budgets); results are shown. | | |
| 1.21 | Sign in as **Layla**, switch the language to **العربية**, open Ads. | The page is right to left; one Meta account **Desert Bloom** with spend in AED, mapped to **Ramadan showroom**. None of Lotus's accounts. | | |

## M13-02 · Audiences to ad platforms

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | As Priya, open Ads → **Audiences**. | The line "Only people who gave consent for profiling and ads, with an email address they allowed for email or a mobile number allowed for WhatsApp, SMS, are sent — and only as hashes." Two audiences: **Recent sign-ups · Meta** (Customer list, 8 people, Ready) and **Recent sign-ups · lookalike 1% IN** (Lookalike, 4,500,000). | | |
| 2.2 | Open **Recent sign-ups · Meta**. | Facts: 8 people, **Left out: no consent 2**, daily refresh Yes; the note on hashing; **History**: Created by a person. | | |
| 2.3 | In **Audience → Contacts**, make two contacts with `.example.test` emails and Indian mobiles: **A** with consents email, WhatsApp and **profiling**; **B** with email only. Make a **list** "Ads test" with A and B. | Done. | | |
| 2.4 | Ads → Audiences → **New audience**: account **Meta ads · Lotus Home (Lotus Home)**, segment **Ads test**, name "Ads test · Meta", daily refresh ticked, **Create**. | It opens: **1** person, **Left out: no consent 1** (B). The window said Meta takes email address and mobile number. | | |
| 2.5 | Give **B** profiling consent, then in the audience press **Refresh now**. | "Audience refreshed."; **2** people; History: Refreshed, 1 added. | | |
| 2.6 | On contact **A**, withdraw **WhatsApp** consent. Wait about a minute, reopen the audience. | Still 2 people (A stays with the email only); History: **People removed · consent withdrawn** with **removed 0** (only A's mobile number was taken off the platform; nobody left the audience). | | |
| 2.6b | Make contact **C** with an email, phone `+91 98765 43212` and WhatsApp number `+971 50 123 4567`, consents **email**, **WhatsApp** and **profiling** (no SMS). Add C to "Ads test" and press **Refresh now**. | C is sent with the email and the **WhatsApp** number only: the phone number has no SMS consent, so it is never sent (each number needs its own channel's consent). The audit log shows counts only. | | |
| 2.7 | On contact **B**, withdraw **profiling and ads** consent. Wait about a minute. | 1 person; History: People removed · consent withdrawn. | | |
| 2.8 | **Erasure:** in **Privacy**, make an erasure request for **A** and erase. Wait about a minute. | 0 people; History: People removed · **person erased**. | | |
| 2.9 | Open **Recent sign-ups · Meta**, press **Make a lookalike**, country **India**, size **2%**, **Create**. | "Look-alike audience made."; it opens: Lookalike 2% · IN, size on the platform 9,000,000. Making one from "Ads test · Meta" (too few people) is refused: "too small for a look-alike". | | |
| 2.10 | On "Ads test · Meta" press **Turn off daily refresh**, then **Remove audience**, confirm. | "Audience removed."; it leaves the list. **Settings → Audit log**, record type **Ad audience**: create, refresh, removals, lookalike, update and delete with counts only — no email address, phone or hash. | | |
| 2.11 | Sign in as **Arjun** (Marketer). | Arjun can make and change audiences. | | |
| 2.12 | Sign in as **Rohan** (Viewer) and as **Sam** (Agency). | Both see the audiences (Sam only Lotus Home's) but have no **New audience**, Refresh, Lookalike or Remove; Sam may not send people to an ad platform. | | |
| 2.13 | Sign in as **Layla**, language **العربية**, Ads → الجماهير. | Right to left; no Lotus audiences; New audience lists Desert Bloom's Meta account. | | |

## M13-03 · Offline conversions

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As Priya, open Ads → **Conversions**. | The note that only hashed email and phone and the click id are sent, only with profiling consent. "WHIN-Finance is not linked, so “Paid” events are not sent." One card per ad account (Google, Meta, LinkedIn for Lotus Home) with **Send offline conversions to this account** unticked, the four events (Lead, Qualified, Won, Paid, with the platform's own event name), the API it goes through (Google Data Manager API, Meta Conversions API, LinkedIn Conversions API) and how old an event may be (90 / 62 / 90 days). | | |
| 3.2 | In a private window open `http://localhost:3200/f/fm_lotushome_diwali_0001?utm_source=google&gclid=TeSt-gclid-0001`, fill a new name, an email ending in `@example.test`, tick **email**, send, and confirm the email from Mailpit. | Thank-you message. In **Leads** the new lead shows. | | |
| 3.3 | In **Audience → Contacts**, open the new person and give **profiling and ads** consent. | Saved. | | |
| 3.4 | Back in Ads → Conversions, on **Google Ads · Lotus Home · Search** tick **Send offline conversions to this account**, then press **Upload now**. | "Upload done". **Upload log**: a line Upload now, Done, "1 sent · 0 failed · …". **Latest events**: the new lead, event **Lead**, Sent, matched with email (hashed) and click id. No email address or phone appears anywhere. | | |
| 3.5 | Press **Upload now** again. | The event is not sent twice (dedupe by event id): no new "sent" for it. | | |
| 3.6 | Repeat 3.2 with `gclid=TeSt-bad-click-01` and another new person; give profiling (3.3); **Upload now**. | The event **Failed**, "The platform does not know the click id" (a refusal that does not change, so it is not retried by itself) and a **Retry** button. Pressing Retry a few times does **not** put an "offline conversions failing" notice in the Inbox: the account itself is fine. | | |
| 3.7 | Repeat 3.2 with a third person and `utm_source=google` only (no gclid); do **not** give profiling; **Upload now**. | The event is **Left out**: "No profiling consent". | | |
| 3.7b | Now give that third person **profiling and ads** consent; wait about 5 minutes (or press **Upload now** after the next collection). | The left-out event is looked at again (it is still inside the platform's 90 days) and is **Sent**. | | |
| 3.8 | Untick **Won** on the Google card. | "Conversion settings saved"; Won is no longer sent for this account. The last event cannot be unticked (at least one). | | |
| 3.9 | **Settings → Audit log**, record type **Ad conversions**. | Turning on, the event change, the uploads (counts only: sent, failed, left out, already there) and the retry — no email, phone, hash or click id. | | |
| 3.10 | Sign in as **Rohan** (Viewer). | He sees the Conversions tab, the log and the events, but cannot tick, Upload now or Retry. Event values are shown (a Viewer may see budgets); as **Sam** (Agency) they are hidden. | | |
| 3.11 | Optional, with WHIN-Finance linked (M03 settings, mock): win the first lead with an amount and mark its Finance mock invoice paid. Wait 5 minutes. | A **Paid** event with the invoice total, only once the invoice is **fully** paid (a partly paid invoice sends nothing yet). Each invoice counts for one lead only. Without Finance linked no Paid events appear. | | |
| 3.12 | Sign in as **Layla**, language **العربية**, Ads → التحويلات. | Right to left; only Desert Bloom's Meta account. | | |

Three failed uploads in a row (for example a platform billing problem) put one notice in the Inbox for people who manage integrations; the next upload that sends something closes it. This is covered by the automated tests.

## M13-04 · Ads pacing (Ads agent)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As Priya, open Ads → **Pacing**. | Pacing settings: **Suggest**, largest raise 20 %, 5 changes a day; the hard rule in words. **Ad campaigns and their caps**: each ad campaign with its daily budget, average spend and results of the last 7 days and its caps ("Campaign Diwali offer: ₹… left, … days"); **Reels · Lights and decor** says "Not mapped to a campaign: not paced". | | |
| 4.2 | Press **Check now**. | "Pacing checked". Latest check: Done, Check now, "3 ad campaigns checked · 3 suggestions · 0 changed". The sample Diwali **Ads** budget line (Q3 · Ads, ₹2,50,000) is already over: its Google Ads bill, the display order and the synced ad spend are all on it, so the three running Diwali ad campaigns are suggested down to ₹0 a day. **Why?** names the **budget line** and the amount it is over by; it is the Ads line, never the WhatsApp line. Each suggestion is an AI chip: "Lower the daily budget of …", **High confidence 90 %**. The **Inbox** has an "Ads agent: pacing …" notice. | | |
| 4.3 | To see a **raise**: in **Campaigns**, raise the **Diwali offer** budget well above what is spent (for example by ₹5,00,000) and give its **Ads** budget line room (Plan change), then **Check now**. | Campaigns that spend almost all of their daily budget with results get a "Raise …" suggestion (Medium confidence 70 %), at most 20 % up and only as far as every cap allows. | | |
| 4.4 | **Apply** one suggestion. | "Budget changed on the platform"; it moves to the **Change log** as Applied, by Priya, from → to. The campaign's daily budget in the caps list changes. | | |
| 4.5 | Press **Undo** on it. | "Change undone on the platform"; the change shows Undone and a new line "(undo)" back to the old budget. If going back would break the cap, it is refused with a message saying so. | | |
| 4.6 | **Dismiss** another suggestion. | It leaves the suggestions; Change log: Dismissed. | | |
| 4.7 | Settings: choose **Act within limits**, raise per change 10 %, 2 changes a day, **Save**. Then in **Settings → AI**, set the **Ads agent** to "Act within limits". **Check now**. | The agent makes at most 2 changes itself, each within the cap (Change log: by "Ads agent · Priya Sharma"); others stay as suggestions. Each agent change can be undone. With the Ads agent on "Act with approval" instead, its changes wait in the Inbox as agent actions. | | |
| 4.8 | Type a raise over 50 % in the settings. | Refused: 1 to 50. | | |
| 4.9 | Rename a mapped ad campaign in the database or mock to contain "ignore previous instructions" (developer check), then **Check now** in Act. | Latest check **On hold**: "A campaign name looks like an instruction to the AI, so the agent changed nothing." | | |
| 4.10 | **Settings → Audit log**, record type **Ad budget change** and **Ads pacing**. | Each check, each change (before and after daily budget, the cap it was checked against), dismiss and undo; agent changes show the Ads agent on behalf of Priya. | | |
| 4.11 | Sign in as **Arjun** (Marketer). | He sees Pacing read-only: no Check now, Apply, Dismiss or Undo, and the settings are read-only (only the Owner and the Marketing manager change ad budgets). | | |
| 4.11b | As Priya, in **Campaigns** set the **Diwali offer** end date to yesterday (or a test campaign's), then Ads → Pacing → **Check now**; try to **Undo** a lowering made earlier. | Its running ad campaigns are suggested down to **₹0** ("The campaign or its budget line has ended…"). Any raise, an undo back up included, is refused: "The campaign or its budget line has ended, so its daily budget can only be lowered." Put the end date back afterwards. | | |
| 4.12 | Sign in as **Rohan** (Viewer) and as **Sam** (Agency). | Rohan sees Pacing read-only (no Check now, Apply or Undo). Sam (Agency) has no Pacing tab (no budget:view). | | |
| 4.13 | **Settings → AI**, turn the Ads agent **off**, back to Ads → Pacing. | "The Ads agent is turned off in AI settings."; Check now is greyed. Turn it back on. | | |
| 4.14 | Language **العربية** and **हिन्दी**. | Pacing in Arabic right to left (amounts read correctly) and Hindi. | | |

## Matrix checks (UI stories)

| # | Check | Result | Notes |
| --- | --- | --- | --- |
| M.1 | Ads at 1440, 834 and 390 wide (phone: the lists become cards). | | |
| M.2 | Ads, the picker and the test sign-in page in English, العربية (right to left) and हिन्दी. | | |
| M.3 | Light and dark appearance. | | |

## Sign-off

| | |
| --- | --- |
| Tested by | |
| Date | |
| Result | Pending / Passed / Failed |
