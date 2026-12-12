# M28 · Attribution 2 — hand-testing guide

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
2. Add the M28 sample data once: `pnpm --filter @whin-mkt/api attribution:sample` (Lotus Retail, brand **Lotus Home**: 240 people with journeys and leads, the list "Sample M28 lift audience" and two finished sample lift tests; running it again changes nothing).
3. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
4. Everything is computed inside WHIN-MKT from the company's own data. No paid service is called and nothing is sent for real; ad platforms, WHIN-Finance and WHIN-CRM are the local practice mocks.

---

## M28-01 · Data-driven attribution from real journey paths

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open **Analytics → Attribution**. Brand **Lotus Home**, range: the last 90 days, **By channel**. | The comparison table has a column **Data-driven (learned)** beside First touch, Last touch, Linear, Time decay, Position-based and Lead's campaign. | | |
| 1.2 | Scroll to the **Data-driven model** card. | It says which stage it learned from (won deal), how many paths reached it and how many did not, a chip **Early: low confidence** (fewer than 300 won paths) and a table: each channel, *Conversions lost without it* and *Share of the credit*. Email and WhatsApp have a larger share than Google search or Meta ads (the sample journeys were made that way). | | |
| 1.3 | In the comparison, choose the metric **Won** and compare the **Total** row of every column. | Every model has the same total: the data-driven model shares each conversion in full, in whole numbers. | | |
| 1.4 | Open a won deal in **Paths of won deals**. | Its table has a **Data-driven (learned)** column next to the other models; the shares of each deal add up to 100%. | | |
| 1.5 | Change the brand to one with few leads (e.g. **Lotus Kids**), or a range of one week. | No **Data-driven** column; the card says **Not enough data** and lists what is missing, e.g. "Paths that reached the stage: 3 of the 30 needed". | | |
| 1.6 | Switch to **By campaign** on Lotus Home. | The sample journeys have no campaigns, so the card says "Different campaigns or channels in the paths: 1 of the 2 needed". | | |
| 1.7 | Reload the page twice. | The same numbers each time. | | |
| 1.8 | Sign in as the Viewer (`viewer@lotusretail.test`) and open the same page; then switch to Arabic and Hindi. | Viewer sees the same model (read-only). All texts of the card are translated; Arabic reads right to left with numbers left to right. | | |

---

## M28-02 · Marketing mix model (weekly, Bayesian-style)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | As the Lotus Retail owner open **Analytics** and the new **Measure** tab (http://localhost:3200/analytics/measure). | Page **Analytics** with an introduction card and the tab **Mix model**. | | |
| 2.2 | Press **Try with practice data**. | A green message "The run is queued…"; the **Data** switch moves to **Practice data**, a line "A run is waiting or running…" appears and, within a few seconds (the background job runner picks it up), the results show by themselves. | | |
| 2.3 | Read the practice results. | Line "Weeks … to … (104 weeks)". Four figures: revenue, baseline with a range, Fit (R²) around 90% or more, error on the last 8 weeks (a small %). Table **What each channel adds**: Email, Paid search and Paid social, each with spend, revenue it added and **Return per 1 spent** as "middle (from low to high)". Email returns about 3.2, Paid search about 1.9, Paid social about 1.2 (the practice data was made with those true values; each range contains them or is close). | | |
| 2.4 | Look at **Actual and modelled revenue** and **Response curve**; change the channel in the curve. | The two lines follow each other closely. The curve table shows weekly revenue rising with spend and flattening (diminishing returns), each with a range. | | |
| 2.5 | Switch **Data** to **Our data** and press **Run on our data**. | Lotus Retail has fewer than 26 weeks of revenue, so after a few seconds: "Not enough data for a mix model" with what is missing, e.g. "Weeks with revenue: 4 of the 26 needed". No made-up numbers. | | |
| 2.6 | Press **Run on our data** twice quickly. | The second press shows "A mix model run is already waiting or running…" (one at a time). | | |
| 2.7 | Open **Settings → Audit log** and filter on record type `mmm_run`. | One "create" entry per run you started, with who and which data. | | |
| 2.8 | Sign in as the Viewer (`viewer@lotusretail.test`) and open Measure. | The Viewer sees the same results and the run buttons (anyone who may see the mix model may run it; one run at a time per data source). Under **What each channel adds** a line says the ranges leave out carry-over and saturation uncertainty. | | |
| 2.9 | Sign in as the Agency user (`agency@example.test`, Lotus Home only). | The tab says "The mix model needs budget access for every brand" — spend and revenue are company-wide. | | |
| 2.10 | Switch to Arabic, then Hindi, and narrow the window to 390 px. | All texts translated; Arabic right to left with numbers left to right; the table becomes cards on the phone width. | | |

---

## M28-08 · Budget simulator from the mix model

Needs a finished practice run from 2.2.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | Analytics → Measure → tab **Budget simulator**. Data: **Practice data**. | A line naming the model's weeks and when it ran. Four figures: weekly revenue expected from the **current spend**, from the **best split of the same total**, **Your plan** (empty until you forecast) and the **baseline a week**; each with a range. The best split is expected to bring at least as much as the current spend. | | |
| 8.2 | Under **Your weekly budget**, each channel has a field with "Now … a week; highest week …". Raise **Email** by about a third and press **Forecast**. | **Your plan** shows a higher expected revenue than the current spend, with its range; a card **Expected revenue per channel** appears with "Change a week against the current split (90% range)" (e.g. "+₹… (₹… – ₹…)") and "Return per 1 spent (90% range)", then the per-channel table. The figure **Best split against the current one, a week** shows the best split's gain with its range. | | |
| 8.3 | Type a very large amount for **Paid social** (e.g. 10000000) and press **Forecast**. | The field says "Beyond what the data has seen (above …); treat the forecast with care". The forecast still shows, flattening (diminishing returns). | | |
| 8.4 | Type `-5` in a field. | "Enter amounts of 0 or more." and **Forecast** is disabled. | | |
| 8.5 | Press **Use best split**, then **Forecast**, then **Save as scenario**, name it "Shift to email", save. | "Scenario saved." **Saved scenarios** lists it with its weekly budget, expected revenue (range), **Latest model** and who saved it. | | |
| 8.6 | Press **Use current spend**; then on the scenario's row menu choose **Load into the simulator**. | The fields go back to the current spend, then to the scenario's amounts. | | |
| 8.7 | Settings → Audit log, record type `budget_scenario`. | A "create" entry with the budget and the expected revenue. Delete the scenario from its row menu: a "delete" entry. | | |
| 8.8 | Switch **Data** to **Our data** (Lotus Retail has no finished model of its own). | "No mix model to simulate with yet" with a button **Open the mix model** that opens the Mix model tab. | | |
| 8.9 | As the Viewer. | Can forecast (nothing is saved) but has no **Save as scenario** button and no delete in the scenario menu. | | |
| 8.10 | Arabic and Hindi; 390 px wide. | Translated; amounts left to right; fields stack on the phone width. | | |

---

## M28-03 · Incrementality: geo and audience holdouts

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Analytics → Measure → tab **Lift tests**. | The two sample tests: **Sample M28 lift (audience)** ("Sample M28 lift audience, 50% held out", Ended) and **Sample M28 lift (cities)** ("Mumbai, Pune against Delhi, Bengaluru", Ended). | | |
| 3.2 | Open the audience test (click its row). | Card **Results**: chip **Lift proven**; a table Treatment / Holdout with people (about 120 each), converted, conversion rate (treatment much higher) and revenue per person; a sentence "Difference: … points (95% range … to …)" with the low end above 0, and about how many extra people converted because of the campaign. | | |
| 3.3 | Open the cities test. | **Lift proven**; a line with the test cities' purchases during the test, before it, and the control cities'; "Expected without the campaign: …. Lift: … (95% range … to …)". | | |
| 3.4 | Press **New lift test**: brand Lotus Home, name "Holdout check", kind **Audience holdout**, outcome Purchases, list "Sample M28 lift audience", holdout 60. Save. | The holdout field says the value is not valid (5 to 50). Change to 20 and save: "Lift test saved."; the test is a **Draft**. | | |
| 3.5 | Row menu → **Start (split the groups)**. | "Started. Send the campaign to the treatment list only." Status **Running**. In **Contacts → Lists**, two new static lists "Holdout check · treatment" (about 80% of the people) and "Holdout check · holdout" (about 20%). | | |
| 3.6 | Open its results right away. | **Not enough data yet** with the missing items, e.g. "People in the holdout group: 48 of the 100 needed" and "People who converted (both groups): 0 of the 10 needed". | | |
| 3.7 | Try to delete it while running; then **End** it and delete it. | Deleting a running test says "End the lift test before deleting it." After ending, delete works ("Lift test deleted."); its two lists stay. | | |
| 3.8 | New lift test, kind **Geo (cities)**: tick **Mumbai** in both test and control cities, save. | The control cities show "A city cannot be both a test city and a control city." | | |
| 3.9 | Settings → Audit log, record type `lift_test`. | create / update (start, with the group sizes) / update (end) / delete entries. | | |
| 3.10 | Sign in as the Viewer; then as the Agency user. | Viewer sees the tests and results but no **New lift test** or row actions that change them. The Agency user sees only Lotus Home's tests and may create them. | | |
| 3.11 | Arabic and Hindi; 390 px. | Translated; percentages and numbers left to right; the table scrolls on the phone width. | | |

---

## M28-04 · Full funnel including B2B opportunities

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | Analytics → Measure → tab **B2B pipeline** (Lotus Retail, WHIN-CRM not linked). | Figures for open, won, lost and win rate (zero at first); the card **Opportunities** says "WHIN-CRM is not linked: add opportunities here from a lead…" and **No opportunities yet**. | | |
| 4.2 | **Add opportunity**: name "Lotus Home annual supply", lead: one of the "Enquiry from Journey …" leads, account: leave "The lead's account" (or pick an account from Customers → Accounts), amount 250000, stage "proposal". Add. | "Opportunity added." The row shows the person, the account (if the person belongs to one), **Open**, proposal, ₹2,50,000.00, **Added here**. | | |
| 4.3 | Add a second one from another sample lead whose journey came from a campaign, then mark the first **won** (row menu → **Mark as won**). | Figures: 1 open, 1 won, win rate 100%. **By account** lists the accounts with open and won amounts. **By campaign** lists the campaigns that sourced or influenced them (influence: anyone at the account touched the campaign in the 90 days before the opportunity opened). | | |
| 4.4 | Open **Analytics → Funnel**, brand **Lotus Home**, range covering those leads. | A new stage **Opportunities** between SQL and Won, with its count and the rate from SQL. A brand without opportunities shows no such stage. | | |
| 4.5 | Settings → Integrations: connect **WHIN-CRM** in practice mode and test the link. Back on **B2B pipeline**, press **Get deals from WHIN-CRM**. | "Read N stage changes: … new, … updated, … skipped." The practice deals appear with **WHIN-CRM** as their origin and their latest stage; pressing it again reads nothing new. | | |
| 4.6 | On a WHIN-CRM opportunity try **Mark as won** (not offered) — its row menu has no change actions. | WHIN-CRM's deals are changed in WHIN-CRM (the API answers "This opportunity comes from WHIN-CRM…" if forced). | | |
| 4.7 | Settings → Audit log, record type `opportunity`. | create / update / delete entries for hand-made ones, and one entry per "Get deals" with the counts. | | |
| 4.8 | As the Viewer. | Sees the pipeline and the list with amounts; no **Add opportunity**, no row actions, no **Get deals**. The **Person** column shows "–" (names need the right to view contacts). | | |
| 4.9 | As the Agency user (Lotus Home only). | Sees only Lotus Home's opportunities; may add one from a Lotus Home lead; no **Get deals** button. | | |
| 4.10 | Arabic and Hindi; 390 px. | Translated; amounts left to right; the tables become cards. | | |

---

## M28-05 · Ad platform cost, ROAS, CAC and payback

Practice ad accounts (M20) stand in for live ads; their daily spend counts like real spend.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | Analytics → Measure → tab **Costs and payback** (Owner of Lotus Retail). | Range from / to (last 90 days). Figures: spend, cost per lead (with the lead count), cost per customer (CAC, with the customer count), return on spend (ROAS, e.g. "3.20×") and payback in months with "No gross margin set: payback is on revenue". A line under the channel table says payback takes a new customer's won amount as 12 months of revenue (so it does not change with the range's length). | | |
| 5.2 | Look at **By channel**. | One row per channel: spend from the ad accounts (Google → paid search, Meta / LinkedIn / TikTok → paid social) and from the spend entries (email, WhatsApp, SMS, social; other channels such as events show as **Other**), with **Spend from** (Ad sync / Entered), leads, customers (leads won in the range), revenue (their won amount in INR), cost per lead, CAC, ROAS. A figure that cannot be worked out shows "–" with its reason (e.g. "– no customers"). Below: **By ad platform** and **By ad campaign** (practice ad campaigns with their spend and the leads from their lead forms or linked campaign). | | |
| 5.3 | In **Gross margin** type 40 and press **Save margin**. | "Gross margin saved."; the payback figure becomes "… months" with "At 40% gross margin", and each channel with customers and revenue gets a payback. Type 150 → "not valid". Empty it and save → payback goes back to revenue ("No gross margin set: payback is on revenue"). Change the range from 90 to 365 days: the payback of a channel with the same deal sizes and cost per customer stays the same. | | |
| 5.4a | Choose a **Brand** (e.g. Lotus Home), then **All brands** again. | The figures narrow to that brand's leads, its ad accounts and the entered spend tied to its campaigns; then back to all. | | |
| 5.4 | Change the range to a quiet month long ago. | **No spend or leads in this range**. A range longer than two years or with "from" after "to" is refused. | | |
| 5.5 | **Export CSV**. | `marketing-costs-<from>-<to>.csv`: level, key, name, currency, spend, spend_source, leads, customers, revenue, cost_per_lead, cac, roas, payback_months — channel lines, ad platform lines, ad campaign lines, then the total; opens in a spreadsheet. | | |
| 5.6 | Settings → Audit log, record types `attribution_settings` and `attribution_costs`. | update with before / after margin; export with the range. | | |
| 5.7 | As the Viewer. | Sees the figures and can export; the margin shows as text with no **Save margin**. | | |
| 5.8 | As the Agency user (Lotus Home only). | "Costs need budget access for every brand"; the API answers 403. | | |
| 5.9 | Arabic and Hindi; 390 px. | Translated; amounts left to right; the table becomes cards. | | |

---

## M28-06 · Offline conversions

Offline sales are recorded only for people who have given **profiling consent** (latest record). Before the test, on each Lotus contact you use, set Consent → Profiling → Given (Contacts → the person → Consent). Make a small file `shop.csv` first (UTF-8):

```
order id,email,phone,amount,currency,date
POS-1001,<the email of a Lotus contact>,,2500,INR,<a date last week>
POS-1002,,<the mobile of another Lotus contact, without +91>,1200,,<yesterday>
POS-1003,nobody@example.com,,900,INR,<yesterday>
POS-1001,<same email as the first row>,,2500,INR,<a date last week>
POS-1004,someone@example.com,,lots,INR,<yesterday>
```

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | Analytics → Measure → tab **Offline sales** (Owner). | The upload card with the columns line and the privacy note (emails and phones become SHA-256 hashes and are never stored); **No offline sales yet**. | | |
| 6.2 | Choose `shop.csv` (the name fills in as "shop") and press **Upload and match**. | "Matched 2 of 5 rows." The table: rows 5, matched 2, not matched 1, repeats 1, not usable 1. Card **Rows that could not be used**: "Row 5: amount is not a number". | | |
| 6.3 | Open the first contact (Contacts → the person → timeline). | A **purchase** of ₹2,500.00 on the date of the file, channel offline. The second contact has ₹1,200.00. | | |
| 6.4 | Upload the same file again. | "Matched 0 of 5 rows."; repeats 4 (each order id counts once, ever). No second purchase on the timelines. | | |
| 6.5 | Add a contact with the email `nobody@example.com` and give it profiling consent; back on **Offline sales** press **Match again (1 waiting)**. | "Matched 1 of 1 waiting sales."; the first upload now shows matched 3, not matched 0; the new contact has the ₹900.00 purchase. | | |
| 6.5a | Withdraw profiling consent from another Lotus contact and upload a one-row file with a new order id and that contact's email. | The upload shows **No consent** 1 and matched 0; nothing is added to that person's timeline and nothing is sent to ads. | | |
| 6.5b | Erase a contact who has an offline sale (Privacy → rights request → erasure). Database check (developer): that order's row in `attribution.offline_conversions`. | Status `erased`, no contact, no email or phone hash; the order still counts once (uploading it again is a repeat). | | |
| 6.6 | Ads (practice): on a Google Ads practice account turn on conversions with **Paid**; make a lead for a contact with UTM source google (or a gclid), then upload a sale for that contact's email. | The upload shows **Sent to ads** 1; Ads → the account's conversions show a **Paid** conversion waiting; it goes out only when the person's consent allows it (otherwise "No consent"). Live ads stay off. | | |
| 6.7 | A file without an "order id" or "amount" column; a file over 2 MB. | "The file needs a header line with at least the columns …"; the bigger file is refused before upload. | | |
| 6.8 | API: `POST /v1/attribution/offline/uploads` with `{ "rows": [{ "orderId": "API-1", "emailSha256": "<sha256 of a lower-case email>", "amount": 4100 }] }` (signed in as Owner). | 201 with the counts; the upload shows **Via API**. | | |
| 6.9 | Database check (developer): `SELECT * FROM attribution.offline_conversions`. | Only hashes, order ids, amounts and dates: no email, no phone. | | |
| 6.10 | Settings → Audit log, record type `offline_upload`. | One create entry per upload and an update per **Match again**, with counts only. | | |
| 6.11 | As the Viewer; as the Agency user. | Viewer sees the uploads, no upload card or **Match again**; Agency gets "You do not have permission". | | |
| 6.12 | Arabic and Hindi; 390 px. | Translated; numbers left to right; the table becomes cards. | | |

---

## M28-07 · One-click CFO report

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Analytics → Measure → tab **CFO report** (Owner, WHIN-Finance not linked). | Period (last 90 days) and the line "Revenue: won deals and purchases recorded in WHIN-MKT, offline sales included (WHIN-Finance is not linked)." and a line "Won deals ₹… + purchases less refunds ₹…" (a purchase that is a won deal's own sale counted once) Figures: spend, marketing revenue, ROAS, CAC (with customers), payback; the channel table; **How sure we are** with the latest mix model's return per channel and its 90% range (or "No mix model yet"), and lift tests that ended in the period with their verdict and range. | | |
| 7.2 | Change the period to cover the sample lift tests (about 60 to 30 days ago). | The two sample lift tests appear with **Lift proven** and their ranges. | | |
| 7.3 | Settings → Integrations: link **WHIN-Finance** (practice). Back on the CFO report. | "Revenue: paid invoices from WHIN-Finance in the period…"; marketing revenue with "…% of <all paid invoices>" under it. | | |
| 7.4 | Type a title "Board pack December" and press **Save a copy**. | "Copy saved. Its figures will not change." It is listed under **Saved copies**. | | |
| 7.5 | Open the copy. | The title, "saved by …", the same figures; **Back to the live report**; **Delete copy**. | | |
| 7.6 | **Export CSV** on the copy and on the live report. | `cfo-report-<from>-<to>.csv` with the headline lines (period, revenue source, spend, revenue, ROAS, CAC, payback), the channel table, the mix model and the lift tests. | | |
| 7.7 | **Print**. | The browser print preview shows the report without the menu, header and tabs. | | |
| 7.8 | Turn WHIN-Finance off again; open the saved copy. | The copy still shows the Finance figures it was saved with. | | |
| 7.9 | Settings → Audit log, record type `cfo_report`. | create, export and delete entries. | | |
| 7.10 | As the Viewer; as the Agency user. | Viewer sees the report and copies, can export and print, cannot save or delete. Agency: "The CFO report needs budget access for every brand". | | |
| 7.11 | Arabic and Hindi; 390 px. | Translated; amounts and ranges left to right; the channel table becomes cards. | | |
