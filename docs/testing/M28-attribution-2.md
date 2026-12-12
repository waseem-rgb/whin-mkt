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
2. Add the M28 sample data once: `pnpm --filter @whin-mkt/api attribution:sample` (Lotus Retail, brand **Lotus Home**: 240 people with journeys and leads; running it again changes nothing).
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
| 2.8 | Sign in as the Viewer (`viewer@lotusretail.test`) and open Measure. | The Viewer sees the same results but no run buttons (starting a run needs the right to change the plan). | | |
| 2.9 | Sign in as the Agency user (`agency@example.test`, Lotus Home only). | The tab says "The mix model needs budget access for every brand" — spend and revenue are company-wide. | | |
| 2.10 | Switch to Arabic, then Hindi, and narrow the window to 390 px. | All texts translated; Arabic right to left with numbers left to right; the table becomes cards on the phone width. | | |
