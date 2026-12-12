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
| 1.5 | Change the brand to one with few leads (e.g. **Lotus Fashion**), or a range of one week. | No **Data-driven** column; the card says **Not enough data** and lists what is missing, e.g. "Paths that reached the stage: 3 of the 30 needed". | | |
| 1.6 | Switch to **By campaign** on Lotus Home. | The sample journeys have no campaigns, so the card says "Different campaigns or channels in the paths: 1 of the 2 needed". | | |
| 1.7 | Reload the page twice. | The same numbers each time. | | |
| 1.8 | Sign in as the Viewer (`viewer@lotusretail.test`) and open the same page; then switch to Arabic and Hindi. | Viewer sees the same model (read-only). All texts of the card are translated; Arabic reads right to left with numbers left to right. | | |
