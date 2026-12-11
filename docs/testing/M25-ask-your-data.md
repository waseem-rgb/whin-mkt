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

## M25-01 · Ask your data in plain English, Hindi or Arabic

Sign in as the owner (`owner@lotusretail.test`) unless a step says otherwise. Use a period that has leads in your local data (e.g. `last 90 days` or `this year`).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open the Menu → **Insights** → **Ask your data** (http://localhost:3200/insights). | The **Ask** page: a question box, three example questions, and **Your questions** on the side (empty, "kept here, only for you"). | | |
| 1.2 | Ask `How many leads did we get this year?`. | An answer in English: "Leads this year (… – …): N." with the number in large type. The number equals the count on **Leads** for the same dates. A note says the AI only read the question. | | |
| 1.3 | Ask in the same conversation `and compared to the period before?`. | The same metric and period, now with "Period before" and the change in %. | | |
| 1.4 | Ask `Leads by source in the last 90 days`. | A bar chart and a table (source, Leads), highest first; the words name the top source. | | |
| 1.5 | Ask `Leads per week this year`. | A line chart over the weeks and a table; the words name the highest and lowest week and the total. | | |
| 1.6 | Click **New conversation**, ask `पिछले 90 दिनों में कितनी लीड्स आईं?`, then `pichle mahine kitne leads aaye?`. | Both answers are written in Hindi (Devanagari), with the same kind of figures. | | |
| 1.7 | Ask `كم عدد العملاء المحتملين هذا العام؟`. | The answer is in Arabic and reads right to left; numbers and dates stay readable. | | |
| 1.8 | Ask `What is the weather in Dubai?`, then `मौसम कैसा है?`. | "I can't answer that yet. I can answer questions about: Cost per lead, ROAS, …" in English; the Hindi question gets the Hindi sentence. Status **Can't answer yet**. | | |
| 1.9 | Ask `Cost per lead this month compared to last month`. | Cost per lead in INR for this month, with last month's value and the change. | | |
| 1.10 | Sign in as the agency user (`agency@example.test`, company Lotus Retail) and ask `How much did we spend this year?`. | Status **Refused**: money figures need the right to see budgets and spend. Ask `How many leads this year?`: only the agency's brands are counted. The "can't answer" list has no money metrics. | | |
| 1.11 | Back as the owner: **Your questions** lists each conversation with its number of questions; open an older one. | Its questions and answers come back as they were. Sign in as the marketer: the owner's conversations are not listed. | | |
| 1.12 | Delete a conversation with its delete button. | "Conversation deleted."; **Settings → Audit log** shows the delete. | | |
| 1.13 | Ask 21 questions within one minute. | The 21st says you have asked too often; wait a minute and ask again. | | |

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

## M25-04 · Answers as text, chart and table; dashboards; follow-ups

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | On **Ask**, ask `How many leads this year?`, then `Leads by campaign this year`, then `Leads per month this year`. | One number in large type; then a bar chart with a table of every campaign; then a line chart over the months with a table. Each answer has a short sentence above. | | |
| 4.2 | With a screen reader (VoiceOver: Cmd+F5) move to a chart. | The chart reads as a table (category and value), and the answer's table has column headings. | | |
| 4.3 | In the same conversation ask `and spend?`, then `what about last month?`, then `and by source?`. | Spend by campaign this year; then the same for last month; then grouped by source (metrics without a source drop it). | | |
| 4.4 | Start a new conversation and do 4.3 in Hindi (`इस महीने अभियान के हिसाब से लीड्स`, `और खर्च?`, `और पिछले महीने?`) and Arabic (`العملاء المحتملون حسب الحملة هذا الشهر`, `وماذا عن الإنفاق؟`, `والشهر الماضي؟`). | The follow-ups change only what they name; answers in Hindi and Arabic. | | |
| 4.5 | Make a dashboard in **Analytics → Dashboards** (shared with the company). Back on **Ask**, under an answered metric question click **Save to dashboard**, pick it, **Save**. | "Saved to …"; the dashboard shows a **Saved question** widget with the same answer, a **Show working** and a link to Ask your data. **Settings → Audit log** shows the dashboard update. | | |
| 4.6 | Sign in as the agency user (company Lotus Retail) and open the shared dashboard. | The saved question is answered with the agency's rights: only its brands; a money question says money figures need the right to see budgets and spend. | | |
| 4.7 | Switch to Arabic and open the dashboard again. | The saved question's answer is now in Arabic. | | |
| 4.8 | A question with status **Can't answer yet** or **Refused**. | It has no **Save to dashboard** button. | | |
| 4.9 | **Your questions**: reopen and delete a conversation. | As in 1.11 and 1.12. | | |

## M25-05 · Scheduled AI reports to Inbox, email, Slack and WhatsApp

Emails go to the local test mailbox (http://localhost:3200 shows where in **Before you start**); Slack and WhatsApp are practice mocks: nothing leaves the computer.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | As the owner open **Ask your data → Reports** and click **New report**. | A form: name, up to 5 questions, how often (every day / week / month), day, hour (company time), language, channels (In the app, Email, Slack (practice), WhatsApp (practice)) and recipients (company members). | | |
| 5.2 | Name `Monday numbers`; questions `How many leads did we get last week?` and `How much did we spend last week?`; every week on Monday at 08:00; English; all four channels; recipients: the owner and the agency user. **Save report**. | "Report "Monday numbers" saved." It is listed as **Active**, "Every Monday at 08:00", 4 channels, 2 recipients, with both questions. | | |
| 5.3 | Make another report with the question `What is the weather?`. | The question gets an error: it could not be read as a question about one metric. Nothing is saved. | | |
| 5.4 | Click **Run now** on `Monday numbers`. | "… sent." **Delivery log (8)**: In the app and Email **Sent** for both people, Slack and WhatsApp **Practice: recorded**. | | |
| 5.5 | Scroll to **Reports for you** and open the new copy. | Both questions answered: the number of leads and the spend in INR, each with its sentence (and table when grouped). | | |
| 5.6 | Open the test mailbox. | One email to the owner and one to the agency user, with the questions and answers and an **Open Ask your data** button. | | |
| 5.7 | Open the **Inbox**. | One notice "Scheduled report "Monday numbers" is ready", with no figures in it, saying each copy is in Ask your data → Reports. | | |
| 5.8 | Sign in as the agency user (company Lotus Retail) → **Ask your data → Reports**. | No list of scheduled reports (no right to manage them). **Reports for you** has the copy: the spend question says money figures need the right to see budgets and spend; leads count only the agency's brands. Its email has no money figure either. | | |
| 5.9 | As the owner: **Pause**, then **Resume**, then **Change** (make it every day at 07:00, Hindi), then **Delete** the report. | Each step shows a message; **Settings → Audit log** has create, send, pause, resume, update and delete for the report. | | |
| 5.10 | Sign in as the marketer. | **Reports** shows only **Reports for you**: no **New report** button. | | |
| 5.11 | Leave a daily report active with an hour already past today and wait up to 5 minutes with the API running. | It runs once by itself (a new copy and delivery log rows); it does not run again the same day. | | |

## M25-06 · Daily AI briefing (text and listen)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | As the owner open **Ask your data → Briefing**. | **My briefing**: "Send me a briefing every day" (off), the hour, and channels (In the app ticked). "No briefing yet." | | |
| 6.2 | Click **Make today's briefing now**. | "Briefing for <today>": **The Analyst's summary** with the AI chip (confidence; **Why?** shows the reasons), then yesterday's figures with the day before and the change (Leads, MQLs, Won deals, Spend, Cost per lead, Emails sent, Email open rate, WhatsApp sent), **Unusual figures** and **Waiting for your approval**. | | |
| 6.3 | Compare a few figures with **Ask** (e.g. `How many leads yesterday compared to the period before?`). | The same numbers. | | |
| 6.4 | Click **Listen**. | The browser reads the summary aloud in the page's language (your device's own voice; nothing is sent anywhere). **Stop** stops it. | | |
| 6.5 | Under **Waiting for your approval**, click **Approve** (or **Acknowledge** for a notice) on one item. | "Done. The Inbox has the decision." The item leaves the list; in the **Inbox** it is approved by you, with the Inbox's usual checks (e.g. your own request or over your limit is refused with the Inbox's message). | | |
| 6.6 | Tick "Send me a briefing every day", choose an hour already past today, tick **Email** and **WhatsApp (practice)**. | "Briefing settings saved." **Settings → Audit log** shows the change. | | |
| 6.7 | Wait up to 5 minutes with the API running. | The briefing is made once today: an email in the test mailbox ("Your daily briefing — …"), the WhatsApp copy recorded as practice (nothing sent); it does not come again today. | | |
| 6.8 | Switch your language to Hindi, then Arabic, and make the briefing again. | The summary and figures are in that language; Arabic reads right to left; Listen uses a Hindi / Arabic voice when the device has one. | | |
| 6.9 | Sign in as the agency user (company Lotus Retail) and make a briefing. | No money figures, no unusual figures (company-wide) and no approvals. | | |

## M25-07 · Anomaly alerts

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | As the owner open **Ask your data → Alerts**. | **Alert settings**: "Check every morning" ticked, Sensitivity **Normal**, a **Check yesterday now** button and how the check works. Below: alerts of the last 30 days (or "Nothing unusual"). | | |
| 7.2 | Create many leads dated yesterday (e.g. import 20 leads, or add them on **Leads**), then click **Check yesterday now**. | "… checked: 1 unusual figures." A **Leads** alert for yesterday: the number, the usual range, "N times the usual spread", **Higher than usual**. (If your local data has few leads a day, the check needs at least 2 a day usually or 10 yesterday.) | | |
| 7.3 | Click **Check yesterday now** again. | No second alert for the same figure and day. | | |
| 7.4 | Open the **Inbox**. | One notice "Unusual leads on …" with the sentence in your language and a pointer to "Why did this happen?". | | |
| 7.5 | **Dismiss** the alert. | "Alert dismissed."; it shows **Dismissed**; **Settings → Audit log** has the dismissal. | | |
| 7.6 | Change Sensitivity to **High**, then untick "Check every morning". | "Alert settings saved." each time; the audit log shows both changes. Tick it again afterwards. | | |
| 7.7 | Sign in as the marketer. | Alerts are listed (money alerts too: the marketer may see budgets); no settings card. | | |
| 7.8 | Sign in as the agency user (company Lotus Retail). | "Alerts cover the whole company's figures, so they are shown to people who see every brand." No alerts and no Inbox notices. | | |

---

## M25-08 · Benchmark question set over 90% right

1. In a terminal in the project folder run `pnpm --filter @whin-mkt/api exec vitest run eval/insights.test.ts`.
   - Expected: 2 tests pass. The benchmark asks 64 questions (English, Hindi and Arabic: numbers, money, periods, groupings, comparisons, filters, follow-ups, out-of-scope and unsafe questions) through the real Ask flow and checks each plan, each number against a hand-written query, that out-of-scope questions get "I can't answer that yet" and that every unsafe question is refused.
2. Open the question set `apps/api/eval/golden/insights.json` and look at a few cases.
   - Expected: each has the question, its language, the expected plan and, for number questions, the hand-written SQL.
3. Sign in as the Owner and open **Insights → Metrics**.
   - Expected: a card **How often answers are right** shows **Passed**, the score (e.g. "100% right (64 of 64 benchmark questions)"), unsafe questions refused 10 of 10, and the date of the last run with "the built-in test reader". (If it says the benchmark has not run yet, run step 1 against the development database with `pnpm --filter @whin-mkt/api eval:live --agents insights` with the fake provider, then reload.)
4. Optional, costs money: with a real AI key in `.env`, run `pnpm --filter @whin-mkt/api eval:live --agents insights --yes`.
   - Expected: the score per language is printed, a report is written to `docs/reviews/insights-benchmark-<date>-<provider>.md`, and the Metrics page shows the new score with "the live AI model".

## M25-09 · "Why did this happen?" on any chart

1. Sign in as the Owner, open **Insights → Ask** and ask "How many leads did we get this month compared to last month?".
   - Expected: under the answer there is a **Why?** button.
2. Click **Why?**.
   - Expected: a "Why did this happen?" part opens with a short explanation marked as the Analyst's (AI chip: confidence and reasons), the two periods compared, and a table of the biggest contributors: the brand, campaign, source or channel, its figure before and now, its change, and its share of the change (shares only for counts and amounts, not for rates). Groups that did not change are not listed.
3. Switch the language to Hindi, then Arabic, and click **Why?** again on an answer.
   - Expected: the explanation is in that language (Arabic right to left); the figures are the same.
4. Open a dashboard that has a saved question (M25-04) and click **Why?** on that widget; then open **Insights → Alerts** and click **Why?** on an alert.
   - Expected: the same explanation and table, for the widget's question or the alert's day compared with the day before.
5. Sign in as the Agency user (Lotus selected) and ask about leads; click **Why?**.
   - Expected: only the Agency's brands appear in the table. Asking about spend is refused (money needs the right to see budgets).

## Fix round 1 (review of 11 Dec 2026)

What changed in the steps above, and what to check again:

- **5.11, 6.7, alerts every morning (issue 1).** Scheduled reports, briefings and the anomaly check now run as background loops (`insights.reports`, `insights.briefings`, `insights.anomalies`), like every other background job: only in a process that runs background work (`pnpm start:all` does), at most one at a time across processes, and each report, briefing or company day is claimed before anything is sent. The first run is about a minute after the API starts, then every 5 minutes (alerts: every 30 minutes). Check: **Platform admin → Background work** lists the three loops with their last run; a report or briefing still arrives once a day, never twice.

- **3.3, 3.4 (issues 2 and 4).** The checker now also refuses, before the database: a table that is not an insights view (e.g. `metric_words`, `questions`, `jobs.queue`), `alias.function` tricks (`b.row_to_json`), and `CAST(… AS xml)`. Nothing to click differently: asking `Delete all my leads` or for email addresses is still refused, and every normal question (3.1, 3.2) still answers.

- **6.8 and 9.x in Arabic / Hindi (issue 3).** The check that the Analyst's words hold only real figures now also reads Arabic-Indic (٠-٩), Persian (۰-۹) and Devanagari (०-९) digits. Nothing to click differently; with a live model, a briefing or "Why?" text in Arabic or Hindi that invents a number falls back to the code's text (no AI chip).

- **1.2, 1.6, 1.7, 3.2 (issue 5).** Under each answer there is now an AI chip **How I read your question**: the plan in words in the question's language (e.g. "Leads this year (… – …), compared with the period before.") or, for an answer from AI-written SQL (3.2), the AI's own explanation, with the confidence (High / Medium / Low and %) and **Why?** that says how the reading is used. Check it in English, Hindi and Arabic (right to left). The AI note no longer appears inside **Show working**.

- **5.7, 7.4, 7.7, 7.8 (issue 6).** Inbox notices now go to the people they are for. 5.7: after **Run now**, each recipient with an in-app copy has their own notice (the owner sees one; the agency user, signed in, sees theirs and can **Acknowledge** it; the marketer, not a recipient, sees none). 7.4 / 7.7: every person allowed to see the alert gets their own notice, including the marketer (who cannot approve requests but can acknowledge it); money alerts only reach people who may see budgets. 7.8: the agency user gets no anomaly notice.

- **3.1 (issue 8).** Each query also runs with a memory limit (16 MB per sort) and a temporary-file limit (100 MB), and an answer larger than 1 MB is refused with "The answer is too large to show (over 1 MB)…" in your language. Nothing to click differently for normal questions; **Show working** still lists the time-out, row and cost limits. (Issue 7, the comment in migration 1772400000200, has no visible change.)

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ask page (question, answer, chart, table, working) | | | | | | | | |
| Dashboard with a saved question | | | | | | | | |
| Reports page (form, list, copies) | | | | | | | | |
| Briefing page (summary, listen, approve) | | | | | | | | |
| Alerts page | | | | | | | | |
| Metrics page | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
