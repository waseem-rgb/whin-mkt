# M10 · Analytics, attribution and ROI — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

Wave 1 covers M10-04 (attribution models), M10-03 (Campaign ROI) and M10-02 (the funnel report). All three are under the app menu → **Analytics**, with three tabs: **Campaign ROI**, **Funnel** and **Attribution**.

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. A review copy uses its own ports. Copy B is http://localhost:3220 with its API on :4220. Every address below is given for the main copy, with the copy B ports next to it. Nothing in this module contacts a real provider. WHIN-Finance and WHIN-CRM are **not** needed: without them the pages say the numbers come from WHIN-MKT.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm install`, `pnpm db:reset` and `pnpm start:all`. Copy B is the folder `whin-mkt-b` with database `whinmkt_b`.
2. **Test mailbox (Mailpit):** http://localhost:8026. It holds the sign-in codes.
3. **Signing in.** The password is `Whin-Mkt-Local-2026`. The 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. Sample data (from `pnpm db:reset`; dates are counted back from today, so they always fall in the default range of the last 90 days):
   - **Kavya Menon** (Lotus Home) saw a **Republic Day sale** Google ad, came in through a **Diwali** Meta ad lead, clicked the **Diwali last-call email** and the **Diwali last-call WhatsApp**, and was **won for ₹90,000**.
   - **Arjun Rao** read the **Monsoon** email, filled the website form, clicked the Diwali WhatsApp and was **won for ₹45,000**.
   - **Sana Kapoor** clicked the Diwali email and messaged through click-to-WhatsApp (now **SQL**). **Ravi Kulkarni** is a new Diwali Meta ad lead.
   - Spend: Republic Day Google ads **₹8,000**, Diwali Meta ads **₹25,000** (plus the earlier M03 sample spend).
   - **Layla Nasser** (Desert Bloom) saw a **Ramadan showroom** Instagram ad, filled a Google search form and was **won for AED 12,500**.
   - The other sample leads from M08 are also counted, so totals are larger than these four people.
5. The settings used: look-back window **30 days**, sends are **not** touchpoints, default model **Linear**. Time decay halves a touchpoint's weight every **7 days**.

## M10-04 · Attribution models

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open the app menu → **Analytics** → tab **Attribution**. | The page explains each model in one line: **First touch, Last touch, Linear, Time decay (half-life 7 days), Position-based 40/20/40** and **Lead's campaign (as recorded)** (the lead's own campaign, the same basis as Leads → ROI). It shows the number of touchpoints and conversions (leads, MQL, SQL, won). | | |
| 2 | Look at the **Model comparison** table, metric **Revenue**. | Each campaign has a column per model, and the models disagree. Roughly: **First touch** gives Republic Day ₹90,000 and Monsoon ₹45,000, Diwali nothing. **Last touch** gives Diwali ₹1,35,000. **Linear** gives Diwali ₹82,500, Republic Day ₹22,500, Monsoon ₹15,000. **Position-based** gives Diwali ₹72,000, Republic Day ₹36,000, Monsoon ₹18,000. **Time decay** gives Diwali the most (about ₹1,07,418). | | |
| 3 | Add up any one model's column. | It equals the total revenue exactly, to the paisa. Leads, MQL, SQL and won also add up exactly (credits are shown with two decimals, e.g. 0.33 + 0.33 + 0.34). | | |
| 4 | Switch the metric to **Leads**, then **Won**. | The same table for lead credit and won-deal credit. | | |
| 5 | Change **Credit to** from **Campaigns** to **Channels**. | The credit is split by channel (paid search, paid social, email, WhatsApp, website …) instead of campaign. | | |
| 6 | Look at **Paths of won deals**. | Kavya's path lists her touchpoints in time order (page view, ad lead, email click, WhatsApp click) with the share each model gives each touchpoint. | | |
| 7 | **Attribution settings** card: set **Lookback window (days)** to **5** and press **Save settings**. | "Attribution settings saved." The comparison changes: older touchpoints (Republic Day, Monsoon) no longer get credit, so more goes to Diwali. Set it back to **30** and save. | | |
| 8 | Tick **Count messages sent (not only clicks) as touchpoints** and save. | The touchpoint count goes up and sent emails/WhatsApps now take a share. Untick it and save again. | | |
| 9 | **Settings → Audit log**. | "Updated · Analytics settings" by Priya, twice or more. | | |
| 10 | As **Rohan** (Viewer). | He sees everything, but the settings are read-only ("Only Owners and Marketing managers can change these."), with no **Save settings** button. Contact names in the paths show as "Hidden (no access to contacts)". | | |
| 11 | As **Sam** (Agency). | Only **Lotus Home** is in the brand list; only its campaigns are shown. | | |
| 12 | As **Layla** (Desert Bloom). | Only Desert Bloom data: the **Ramadan** campaign with AED revenue. No Lotus campaigns. Rupees and dirhams are never added together. | | |

## M10-03 · Campaign ROI

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Analytics** → tab **Campaign ROI**. | Four tiles (spend, leads, revenue, ROAS) for INR, then a table **Amounts in INR** with: campaign, budget, spend, budget used, leads, MQL, SQL, won, revenue, ROI and ROAS, and a total row. A chart shows spend and revenue per campaign. | | |
| 2 | Read the lines under the filters. | "Spend: WHIN-MKT records", "Revenue: WHIN-MKT records" (Won amounts), "SQL and won stages: WHIN-MKT records". | | |
| 3 | Model **Linear**, look at **Diwali**. | Budget ₹1,80,000, spend about ₹25,004, revenue ₹82,500, ROI about 229.9 %, ROAS 3.29×. **Republic Day**: spend ₹8,000, revenue ₹22,500, ROI 181.25 %. | | |
| 4 | Change the model to **First touch**, then **Last touch**. | The leads, won and revenue columns change with the model; spend and budget stay the same. | | |
| 5 | Change the model to **Lead's campaign (as recorded)** and open **Leads → ROI** (link on the page) for the same dates. | Spend, leads and revenue per campaign are the same in both pages. | | |
| 6 | **Export**. | A CSV downloads. Open it in a spreadsheet: one block per currency, a cell that starts with `=`, `+`, `-` or `@` is written so the spreadsheet shows it as text, not a formula. **Settings → Audit log** shows "Exported · Campaign ROI". | | |
| 7 | As **Rohan** (Viewer), export. | The CSV downloads; any person names show as `•••`. | | |
| 8 | As **Layla** (Desert Bloom). | A table **Amounts in AED**. **Ramadan showroom** has a budget, no spend yet (ROI shows "—"), and revenue AED 6,250 with Linear (half of the AED 12,500 deal). No INR table with Lotus data. | | |
| 9 | Switch to **العربية**. | The page is right to left, the words are in Arabic, amounts and the currency code still read left to right. Switch to **हिन्दी**: the words are in Hindi. | | |
| 10 | Phone width (390 px, or narrow the window). | The tables scroll sideways inside their cards; the page itself does not. | | |

## M10-02 · Funnel report

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Analytics** → tab **Funnel**. | Stages **Page views → Leads → MQL → SQL → Won**, each with the count, conversion from the stage before, drop-off, median days from the stage before, and the source (WHIN-MKT). There is no **Paid** stage, and the page says "Link WHIN-Finance to add the Paid stage (paid invoices)." | | |
| 2 | Read the numbers. | Roughly: page views 5,868, leads 23 (0.4 %), MQL 7 (30.4 %), SQL 6 (85.7 %, about 1.5 days), won 5 (83.3 %, about 5 days). The overall line says leads to won about 21.7 %. (Exact numbers depend on today's date.) | | |
| 3 | Filter **Campaign** = Diwali offer. | The lead stages shrink to Diwali leads. A note says page views are counted for the whole brand (the filters do not apply to them). | | |
| 4 | Filter **Lead source** = Meta ad lead, then clear it; **Channel** = paid social; **Country** = IN. | Each filter changes the counts; clearing it brings the full numbers back. | | |
| 5 | **Cohorts**: switch between **Week** and **Month**. | One row per week (Monday) or month the leads came in, with leads, MQL, SQL, won and won %. | | |
| 6 | **Export**. | A CSV with the stages and cohorts downloads. The audit log shows "Exported · Funnel". | | |
| 7 | As **Sam** (Agency). | Only Lotus Home in the brand list; the counts are only Lotus Home's. | | |
| 8 | As **Layla** (Desert Bloom). | Only Desert Bloom numbers; the **Campaign** list has only Desert Bloom campaigns (Ramadan showroom …), never Lotus ones. (Asking the API for a Lotus campaign answers "not found"; covered by the automated tests in `analytics.test.ts`.) | | |
| 9 | Switch to **العربية**. | Right to left; stage names and percentages in Arabic. | | |
