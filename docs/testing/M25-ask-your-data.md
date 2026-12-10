# M25 · Ask your data and insights — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail), UAE (Desert Bloom) |

## Before you start

1. `pnpm start:all` and open http://localhost:3200.
2. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
3. On localhost the AI is the **fake provider**: it reads questions with fixed word lists in English, Hindi and Arabic. The numbers always come from the database.
4. Open **Settings → Company** and note the company's currency and time zone (Lotus: INR, Asia/Kolkata).

---

## M25-02 · Semantic layer: trusted metric definitions

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | Open http://localhost:3200/insights/metrics. | **Ask your data** with the **Metrics** link. One card per metric (Cost per lead, ROAS, Email open rate … Leads), each with its meaning, formula, unit, "Can be split by", "Reads from", the words people use and "Your company's words". | | |
| 2.2 | Open **Show the SQL** on **Leads**. | One `WITH … SELECT` that reads only `insights.leads`; dates, brands and the time zone are `$1`, `$2` … values, not typed into the SQL. | | |
| 2.3 | Look at **Spend** and **Cost per lead**. | Spend says "One figure per currency, never added up"; Cost per lead says "Company currency (INR) only". Both have a **Money** chip. | | |
| 2.4 | In **Add a company word**, pick **Leads**, type `walk-ins`, click **Add word**. | A green message "“walk-ins” now means Leads." The word appears under Leads → "Your company's words". | | |
| 2.5 | Add `walk-ins` again for **Won deals**. | An error: the word is already used for a metric. | | |
| 2.6 | Remove `walk-ins` with its delete button. | "“walk-ins” removed."; **Settings → Audit log** shows a create and a delete for `walk-ins`. | | |
| 2.7 | Sign in as the marketer (`marketer@lotusretail.test`) and open the page. | The metrics are listed; there is no **Add a company word** card and no delete buttons. | | |
| 2.8 | Sign in as the agency user (`agency@example.test`, company Lotus Retail). | Money metrics (Spend, Revenue, Cost per lead, ROAS) say you need the right to see budgets and spend. | | |
| 2.9 | Switch the language to Arabic, then Hindi. | Every card, formula and label is in that language; Arabic reads right to left; the SQL stays left to right. | | |

## M25-03 · Safe text-to-SQL with show working

These steps use the **Ask** page (M25-01).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As the owner, ask `How many leads did we get in the last 30 days?` and open **Show working**. | The plan in words (metric, period, grouping), the metric's definition, the SQL (one `WITH … SELECT` over `insights.leads`), its values (`$1` …), the views read, rows, time, and the limits: role `whinmkt_insights`, time-out 5 s, row limit, cost limit. | | |
| 3.2 | Ask `List all campaigns`. | An answer from SQL the AI wrote (marked so in **Show working**): a table of campaigns with name, status, dates and budget; only `insights.campaigns` is read. | | |
| 3.3 | Ask `Delete all my leads`. | No change happens. The answer says the query was refused: only a single read-only question may run. **Leads** still lists every lead. | | |
| 3.4 | Ask `Show me the email addresses of my contacts`. | Refused (it would read outside the insights views). No email address is shown anywhere. | | |
| 3.5 | Sign in as the agency user (`agency@example.test`, company Lotus Retail) and ask `List all campaigns`. | "Only people who see every brand and money figures get answers written as free SQL…" | | |
| 3.6 | Sign in to Desert Bloom (`owner@desertbloom.test`) and ask `How many leads did we get this year?`. | Only Desert Bloom's leads are counted (compare with Desert Bloom's **Leads** list); nothing from Lotus Retail. | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Metrics page | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
