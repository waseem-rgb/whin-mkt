# M24 · Predictive 2 — hand-testing guide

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
2. Add the sample customers once: `pnpm --filter @whin-mkt/api predict:sample` (300 Lotus Retail customers with two years of purchases; the last 10 have no profiling consent, the people are named "Customer N (Sample M24)"). Running it again adds nothing.
3. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
4. Everything is worked out inside WHIN-MKT from the company's own data: no outside service is called. Predictions run once a day in the background; **Recompute now** runs them at once.

---

## M24-01 · Customer lifetime value (BG/NBD + Gamma-Gamma)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open the Menu → **Insights → Predictions**. | The page explains how predictions are made (own data, profiling consent only, checked on a holdout). The **Lifetime value** tab shows the model as **Ready** or "Not worked out yet". | | |
| 1.2 | Press **Recompute now**. | "Predictions recomputed." The model is **Ready** with a version and time, "Made by" your name, next refit in 30 days, "Learnt from 290+ customers, N bought more than once". | | |
| 1.3 | Read **How accurate it is**. | It says the model was fitted on purchases up to a date 180 days ago and predicted the next 180 days; it shows predicted vs actual purchases, the difference in %, the average miss per customer next to the simple "same rate as before" guess, and predicted vs actual spend in INR. A sentence says whether the model beats the simple guess. | | |
| 1.4 | Look at the KPI row and **Most valuable customers**. | Expected spend for the next 12 months (INR, lakh grouping), and how many people are Top 20%, Middle and Bottom 30%. The table lists 10 people, highest spend first, with purchases, chance still buying and group. | | |
| 1.5 | Click the first person. | Their profile has a **Predictions** card: lifetime value for the next 12 months in INR with the **Top 20%** chip, chance still buying, purchases expected, expected per purchase and when it was worked out. | | |
| 1.6 | Open one of the last 10 sample people (no profiling consent), e.g. search "Customer 300". | The Predictions card says there are no predictions because the person has not given profiling consent. | | |
| 1.7 | On a customer with a value, open **Consent** and withdraw **profiling**. Back on Predictions press **Recompute now**, then reopen the profile. | The card now says there is no profiling consent; the person is no longer in the top list. | | |
| 1.8 | Open **Settings → Audit log**. | Each Recompute shows a `clv vN` entry with the outcome and the holdout figures. | | |
| 1.9 | Sign in as the Desert Bloom owner (`owner@desertbloom.test`), open Predictions and press **Recompute now**. | The model shows **Not enough data** with what is missing, e.g. "Needs purchases from at least 50 customers with profiling consent; there are N." No values and no customer list are shown. Pressing again does not make a new version. | | |
| 1.10 | Sign in as the Lotus **marketer** (`marketer@lotusretail.test`). | Predictions is readable; there is no **Recompute now** button. | | |
| 1.11 | Sign in as the Lotus **viewer**. | Predictions is not in the Menu; opening `/predictions` shows "no access". | | |

## M24-02 · Next purchase date, product affinity, discount sensitivity

The sample customers' purchases name a product (kurtas go with dupattas, sarees with blouses, bedsheets with pillow covers, lamps with bulbs) and every third customer mostly buys with a coupon. If you loaded the samples before this story, run `pnpm db:reset` and `pnpm --filter @whin-mkt/api predict:sample` again.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | On **Predictions** press **Recompute now**, open the **Next purchase** tab. | The model is **Ready**: "N repeat buyers; usual gap X days". **How accurate it is** says how many people were judged and what share bought inside their window, next to "using only the company's usual gap", and the average miss in days. | | |
| 2.2 | Look at the KPI row and **Expected to buy soon**. | How many people are expected in the next 30 days and how many are **Overdue**; up to 10 people with the expected date, the window and **Coming up**. | | |
| 2.3 | Open the **Products and discounts** tab. | **Products bought together** is **Ready** with customers and products learnt from and the holdout sentence ("…in their top 3 for N% (suggesting the best sellers: M%)"). **Strongest pairs** lists pairs such as Cotton Kurta → Dupatta with how much more likely (e.g. "3.1×"). | | |
| 2.4 | Read **Discount sensitivity**. | **Ready**: the company share ("N% (X of Y purchases used a discount)") and the AUC sentence. KPI cards: people who buy mostly / sometimes / rarely on discount. | | |
| 2.5 | Open a sample customer with several purchases (e.g. from **Expected to buy soon**). | The **Predictions** card adds: Next purchase "Around <date> (<from> – <to>)" with **Coming up** or **Overdue**, usual gap in days, the product they buy most, **Likely to want** with up to 3 products and what they were bought with, and Discounts e.g. "Buys mostly on discount: 4 of 5 purchases". | | |
| 2.6 | Open a sample customer with only one purchase. | No next purchase and no discount line (both need two purchases); a product suggestion may show. | | |
| 2.7 | As the Desert Bloom owner press **Recompute now** and open both new tabs. | Each model says **Not enough data** with its own reason (for discounts: "Needs at least 10 purchases that recorded a discount or coupon; there are 0. …"). | | |
| 2.8 | Settings → Connectors → **Shopify** (practice), connect and **Sync now**; open a person who got order #1002. | Their purchase on the timeline carries the discount and coupon `WELCOME10`; order #1001 has none. | | |

---

## M24-03 · Lookalike audiences from top customers

Sign in as the Lotus owner (or a marketer: both have "edit lists" and "see scores"), with the sample customers loaded and **Recompute now** pressed once.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | On **Predictions** open the **Lookalikes** tab. | "No lookalike audiences yet" and a **New lookalike** button. | | |
| 3.2 | Press **New lookalike**, keep **Top 10% of customers by lifetime value**, name it "Like our best", size 200, press **Make the list**. | A message says the list is ready. The detail card shows where it started ("Top 10% … (N people with profiling consent)"), "200 most alike out of M people", **What sets the seed apart** (e.g. "Purchases in a year: higher") and the holdout sentence ("A quarter of the seed … landed in the list, where picking at random would get …% … times better than chance"). **Most alike people** lists up to 50 people with how alike they are and why. | | |
| 3.3 | Click the list name in the table. | It opens as an ordinary list under Audience with 200 members; none of them are in the top 10% themselves. | | |
| 3.4 | Make a list with 10 people and try a lookalike from it. | Refused: "The seed has fewer than 20 people with profiling consent. Choose a bigger seed." No list is made. | | |
| 3.4a | Open "Like our best", note the first person, withdraw their profiling consent on their profile, then open the lookalike again; then press **Recompute now** on **Predictions**. | The person is no longer in the lookalike's list of people at once; after the recompute they are also gone from the saved list under Audience (one fewer member), and the audit log shows the removal on the list. | | |
| 3.5 | Press **Refresh** on "Like our best". | "The lookalike was ranked again …"; the members and the figures are worked out again. | | |
| 3.6 | Open it and press **Delete**. | It leaves the table; its list is archived. Settings → Audit log shows the list created, filled, refreshed, archived and deleted. | | |
| 3.7 | As the Desert Bloom owner open **Lookalikes** and press **New lookalike**. | The top-customer choices are greyed out with "Top customers need lifetime value, which has not been worked out yet…". | | |
| 3.8 | As the Lotus viewer open `/predictions`. | No access (Viewers do not see predictions). | | |

## M24-04 · Revenue forecast for campaigns and quarters

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As the Lotus owner open **Predictions › Forecast**. | **Revenue forecast** shows three cards: this quarter (e.g. "This quarter (2026-Q4)") with "8 in 10 chance between … and …", this quarter so far "plus about … expected", and next quarter with its range. | | |
| 4.2 | Read **Method** and **How accurate it is**. | "Trend and 12-month season (Holt-Winters), from N months" (or "Trend only (Holt)… the season needs 24"), and "The last 3 months … were off by X% on average; 'same as last month' was off by Y%." The **Check on the last 3 months** table shows actual, forecast and "same as last month" per month. | | |
| 4.3 | Read **The next 6 months**. | One row per month from this month on, each with the expected revenue and its likely range; ranges widen further ahead. | | |
| 4.4 | In **Forecast a campaign** choose Email, an audience (a segment or list), press **Forecast**. | If the company has 3 or more past email sends: "About … from N people (likely … – …)", what it is based on, and how far off forecasting each past send was. Otherwise: "Needs at least 3 past sends on this channel …; there are N." | | |
| 4.5 | Choose **Type a number instead**, type 1000, choose WhatsApp, press **Forecast**. | A forecast for 1,000 people or the same plain refusal for WhatsApp. | | |
| 4.6 | As the Desert Bloom owner open **Forecast**. | **Not enough data**: "Needs at least 6 complete months of revenue; there are N." No numbers are shown. | | |
| 4.7 | Record a purchase on a person today, then press **Recompute now** and reopen **Forecast**. | "This quarter so far" includes the new purchase (the forecast is kept for an hour otherwise). | | |

## M24-05 · Best channel per person

The sample customers have no messages; to see a fitted model run `pnpm --filter @whin-mkt/api predict:sample` again after this story (it adds 180 days of email, WhatsApp and SMS messages and answers to them).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | On **Predictions** press **Recompute now** and open **Best channel**. | **Ready**: the company response rate per channel ("12% (300 of 2,500 messages)"; a channel with fewer than 50 messages says **Not rated**), and the holdout sentence ("In the last 30 days, the channels picked … were answered X% … always using Email was answered Y%"). | | |
| 5.2 | Read **People by best channel**. | One KPI per channel with how many people it is best for and how many of them come from their own messages. | | |
| 5.3 | Open a sample customer who answers WhatsApp. | The **Predictions** card shows Best channel "WhatsApp — From their own answers" and, per channel, "answered N of M". | | |
| 5.4 | Withdraw that person's WhatsApp consent, press **Recompute now**, reopen them. | WhatsApp is no longer their best channel (they cannot be reached on it). | | |
| 5.5 | Open a person with one or two messages. | Best channel marked "Company's best (too few messages of their own)". | | |
| 5.6 | As Desert Bloom press **Recompute now** and open **Best channel**. | **Not enough data**: "Needs at least 50 messages on one channel in the last 180 days; the most on any channel is N." | | |

## M24-06 · Plain-language explanations (SHAP-style)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | On **Predictions** press **Recompute now** (models fitted before this story need it once). Open a sample customer with a top lifetime value and press **Why?** in the **Predictions** card. | "Next 12 months ₹… (the typical customer: ₹…). What made the difference:" followed by four lines such as "+₹12,400 Repeat purchases: 9 (typical 2)" and "−₹3,100 Weeks since the last purchase: 30 (typical 12)". The amounts add up to the difference. | | |
| 6.1a | Open a lapsed customer with a low lifetime value (bottom of the **Low** band) and press **Why?**. | Value below the typical customer; lines that pull it down show a minus ("−₹…"), and all lines still add up to the (negative) difference. | | |
| 6.2 | Read the next purchase part. | "Next purchase in about N days (the typical repeat buyer: M)" (or "… overdue"), with three lines in days (usual gap, gaps it is based on, days since the last purchase). | | |
| 6.3 | Make sure churn scores exist (Autopilot scores, retrain the churn model), then press **Why?** again. | "Risk of leaving N (the average person: M). What moved it:" with lines such as "+14.2 points Days since the last purchase". | | |
| 6.4 | Switch to Arabic, then Hindi. | The panel is in that language and lays out right to left in Arabic. | | |
| 6.5 | Open a sample customer without profiling consent (the last 10) and press **Why?**. | "No predictions: this person has not given profiling consent." No numbers. | | |
| 6.6 | As Desert Bloom open a person and press **Why?**. | "There is nothing to explain yet…" (its models refused or have no value for the person). | | |

## M24-07 · Predictions as segment filters and journey conditions; accuracy on holdout

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | As the owner or a marketer open **Segments › New segment**, add a condition and pick **Prediction (value, next purchase, channel)**. | A **Prediction** choice (Lifetime value band, Chance still active, Next purchase, Discount sensitivity, Best channel, Likely to want a product) with the matching second field. | | |
| 7.2 | Pick **Lifetime value band › Top** and preview. | The count equals the **Top** band on **Predictions › Lifetime value** (people with profiling consent only). The description reads "lifetime value is top". | | |
| 7.3 | Try **Next purchase › Due within 30 days**, then **Overdue**; **Discount sensitivity › Mostly buys on discount**; **Best channel › WhatsApp**; **Likely to want a product** with a product from **Products and discounts**. | Each preview counts only people whose prediction fits; save one segment. | | |
| 7.4 | Withdraw profiling consent from a member of the saved segment, then press **Recompute now** on **Predictions**. | The person leaves the segment. | | |
| 7.5 | Sign in as a Viewer (or Agency) and open the segment builder. | **Prediction** cannot be picked; opening a saved prediction segment's preview is refused ("Only people who may see scores can use a score rule…"). | | |
| 7.6 | Open a journey, add an **If / else** (or a goal) and pick **Prediction**: **Lifetime value band › Top**. | The step summary reads "Lifetime value band is Top?". People who reach the step go down **Yes** only when their band is Top at that moment and profiling consent is given. | | |
| 7.6a | Sign in as the agency (switch to Lotus Retail), open a journey on Lotus Home and add an **If / else**. | **Prediction** is greyed out in the condition list. (Through the API, saving a journey with a prediction condition is refused: "Only people who may see scores can use a prediction condition in a journey. Nothing was saved.") | | |
| 7.7 | Open **Predictions › Accuracy**. | One row per model (conversion and churn scores, lifetime value, next purchase, product affinity, discount, best channel, revenue forecast, each lookalike) with the holdout figure, the simple guess it is compared with, **Better than the simple guess** or **Not better than the simple guess**, the data used and when it was fitted. A score checked on training data says so. | | |
| 7.8 | As Desert Bloom open **Predictions › Accuracy**. | Each model shows **Not enough data** with the reason, or **Not run yet**. No figures. | | |
| 7.9 | Switch to Arabic, then Hindi. | The Accuracy tab, the segment condition and the journey condition are in that language; Arabic lays out right to left. | | |

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Predictions page | | | | | | | | |
| Profile › Predictions card | | | | | | | | |
| Predictions › Next purchase, Products and discounts tabs | | | | | | | | |
| Predictions › Lookalikes tab and New lookalike dialog | | | | | | | | |
| Predictions › Forecast tab (revenue and campaign) | | | | | | | | |
| Predictions › Best channel tab; Profile › best channel line | | | | | | | | |
| Profile › Predictions card › Why? panel | | | | | | | | |
| Predictions › Accuracy tab | | | | | | | | |
| Segment builder › Prediction condition | | | | | | | | |
| Journey editor › Prediction condition | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
