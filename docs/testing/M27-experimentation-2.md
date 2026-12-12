# M27 · Experimentation 2 — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail), UAE (Desert Bloom) |

## Before you start

1. `pnpm start:all` and open http://localhost:3200 (web) — the API is on http://localhost:4200. Emails from practice providers land in the test mailbox http://localhost:8026.
2. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox).
3. Make a small audience once: **Audience → Lists → New list** "AB hand test", brand **Lotus Home**; add 10 contacts of Lotus Home with an email address and **email consent given** (Contacts → a contact → Consent). Use addresses like `ab1@example.in` … `ab10@example.in`.
4. Make a campaign once: **Campaigns → New campaign** "AB hand test", brand **Lotus Home**, channel **Email**, audience the list above, dates from today to 2 weeks ahead. Submit it and approve it (or set the approval rules so it needs none) and press **Start** so it is **Running**.
5. Nothing here calls a paid service: email goes to the practice provider (the test mailbox); SMS and WhatsApp use the practice providers of Settings › Channels.

---

## M27-01 · Real A/B sends with auto-winner

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open the campaign → **A/B tests** → **New test**. Look at **Delivery**. | It says **Send for real** (the default) with help text: each variant really goes through the Compliance guard and the Send Governor; **Practice** sends nothing. | | |
| 1.2 | Change the channel to **Push** (if the campaign has push) and open **Delivery**. | Only **Practice** is offered for push. Saving a real push test through the API is refused: "Push tests cannot send for real yet…". | | |
| 1.3 | Make a test: name "Subject hand test", **Subject**, channel Email, metric **Click**, test group **60**, wait **1** hour, if no clear winner **Pick the best one**, start today 10–15 minutes from now (inside 9:00–21:00). Message: `Hello {{first_name}}, see https://lotus.example/winter`. Variant A subject "Winter offers inside", B "Your winter picks". Save, then **Schedule**. | The card shows **Scheduled**, the chip **Sends for real**, the test group 6 of 10 people and 4 for the rest. | | |
| 1.4 | Try **Schedule** on a test in a campaign without a brand. | Refused: "A test that really sends needs a campaign with a brand…". | | |
| 1.5 | Wait until the start time (the scheduler runs every minute, the sender every 10 seconds); refresh. Open the test mailbox. | The test is **Running**, chip **Measured results**. Six emails arrived: three with "Winter offers inside", three with "Your winter picks", each greeting the person by first name, with an unsubscribe and preferences link at the bottom. | | |
| 1.6 | Before the start of another test, withdraw email consent of one person in its test group, then let it start. | That person gets no email; on the card the variant says "1 skipped by the checks" (the Compliance guard refused it). | | |
| 1.7 | In the test mailbox open one "Your winter picks" email (images on) and click the link. | The link opens https://lotus.example/winter. After a refresh, variant B shows 1 opened and 1 clicked; the card's figures are measured, not typed. | | |
| 1.7b | (Fix round 1) Make a real test whose content has a link with a merge field, e.g. `https://lotus.example/p/{{first_name}}`, and a plain link. After it sends, click both links in one email. | The first opens the address with that person's first name filled in; the second opens the plain address. | | |
| 1.8 | Look for **Enter results** / **Use mock results** on the running real test. | Not offered. (Through the API it is refused: "This test sends for real, so its results are measured…".) | | |
| 1.9 | Wait for the decision (1 hour after the start) and refresh. | The test is **Completed**; with so few people there is no significant winner, so the fallback picks the best one (B). The winner line says it goes to 4 more people, with how many are sent, waiting and skipped. | | |
| 1.10 | Open the test mailbox again. | Four more emails, all with the winner's subject "Your winter picks". The card's rest line says 4 sent. | | |
| 1.11 | Make another real test, schedule it and press **Cancel test** after it started. | Its remaining emails are not sent. | | |
| 1.12 | Open **Settings → Audit log**, filter on the A/B test. | Entries for the start (send, status Running, the people per variant) and for the winner (send, status Completed, the rest count). | | |
| 1.13 | Switch the language to العربية and हिन्दी. | The delivery field, chips and figures are translated; Arabic is right to left. | | |

---

## M27-02 · Multivariate, journey, page and offer tests

Before: in Lotus Home make two **Live** journeys with a manual trigger ("Welcome A", "Welcome B"; one step each, e.g. add a tag); in Lotus Kids publish two landing pages on the same site ("Party page one", "Party page two", each with the same published form); in **Personalise → Offers** make a slot with two **Live** offers ("Ten off", "Free delivery").

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | In the campaign "AB hand test" → **A/B tests** → **New test**, channel Email, choose **Several things at once (multivariate)**. Enter 2 subjects and 2 contents, add a third content. | The sheet shows the subject and content fields and "6 cells, split evenly". The choice is not offered for SMS, WhatsApp or push. | | |
| 2.2 | Save with **Practice** delivery, schedule it; after the start press **Enter results** with different figures per cell. | The card lists cells A–F, each "subject · content", and a table "Each version over the other factor" with each subject and each content's totals and rate. The assessment names the best combination. | | |
| 2.3 | Open **Experiments** → **All tests**. | Every test of the company is listed: the campaign A/B tests (with the campaign, kind "A/B test · 2 versions" or "Multivariate · 6 cells"), status, confidence, lift and the recommended action. Clicking an A/B test opens it on its campaign. | | |
| 2.4 | **New test** → What to test **Journey test**, versions "Welcome A" and "Welcome B", days 7. Save, then **Start the test**. | The test is **Running**. Choosing a journey of another brand as version B is refused. | | |
| 2.5 | Open "Welcome A" → **Enrol a contact** for 6 contacts of Lotus Home, then the same 6 in "Welcome B". | Each contact enters exactly one of the two journeys; the other says "This person is in another version of a running journey test…". The test shows the people per version. | | |
| 2.6 | Make another journey test with "Welcome B" and press Start. | Refused: one of these is already in another running test. | | |
| 2.7 | On the running test choose winner A and **Complete with this winner**, then **Apply: pause the other journeys**. | Completed, winner A, applied. "Welcome B" is now **Paused** (Journeys page); "Welcome A" stays Live. Settings → Audit log shows create, start, complete and apply of the test. | | |
| 2.8 | **New test** → **Landing-page test** with "Party page one" and "Party page two"; start it. Open the first page's public address in two different browsers (or a private window). | Each browser sees one of the two pages and keeps seeing the same one on reload. The test counts visitors per version. | | |
| 2.9 | Fill in the form on the page you were shown. | That version's form answers go up by one. | | |
| 2.9b | (Fix round 1) Reload the first page's address several times in the same browser, then open **Experiments → All tests** and the page test. | Your visits count as one view of your version today. Filling in the form on the other version's own address (where the test did not send you) adds no form answer to that version. | | |
| 2.10 | Complete with the winner and **Apply: serve the winning page**. Open the first page's address again in both browsers. | Both browsers now get the winning page. | | |
| 2.11 | **New test** → **Offer test** with the two offers; start it. In Personalise → the slot → **Try for a person** with a contact who has profiling consent. | The offer shown is the person's test version (the same every time); a person without profiling consent still gets the first offer; the slot's control group still gets none. | | |
| 2.12 | Press **Stop without a winner**. | Stopped; Apply is not offered; the slot goes back to choosing by itself. | | |
| 2.13 | Sign in as the agency user (Lotus Home only). Open Experiments. | Only Lotus Home tests are listed; the Lotus Kids page test is not. A Viewer sees the list but no **New test** or action buttons. | | |
| 2.14 | Switch to العربية and हिन्दी. | All labels translated; Arabic right to left. | | |

---

## M27-03 · Sequential and Bayesian statistics, sample-size calculator, guardrails

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Open **Experiments** from the app menu (Insights group) → tab **How many people?**. Enter current rate 20 %, smallest lift 10 %, variants 2, confidence 95 %, power 80 %, people per day 1000. Press **Work it out**. | About **6,510 people per variant**, 13,020 in all, about **14 days**. | | |
| 3.2 | Change variants to 3 and work it out again. | More people per variant than with 2 (each comparison is stricter). | | |
| 3.3 | Enter baseline 0 and variants 12. | Both fields show an error; nothing is worked out. | | |
| 3.4 | In the campaign "AB hand test" → **A/B tests** → **New test**, choose **Delivery: Practice**, look at **Statistics**. | Three choices: **Fixed** (judged once, at the planned end), **Sequential (look any time)** (may stop early), **Bayesian** (chance to be best), with help text. With Fixed, an optional **People per version planned** field (take the number from the calculator). | | |
| 3.5 | Make a practice **Sequential** test starting in 10 minutes, schedule it; after it starts press **Enter results**: A sent 1000 opened 200, B sent 1000 opened 300. Wait a minute and refresh. | The test is **Completed** before its planned decision time: winner B, with the line **Stopped early: … found a clear winner and every check passed**. | | |
| 3.6 | Make the same test with **Fixed** and the same figures. Refresh before the decision time. | Still **Running**; the card says **Wait for the planned end**, with the confidence (over 99 %) and the lift of B against A (+50 %, with its 95 % range). At the decision time B wins. | | |
| 3.7 | Make a **Bayesian** practice test; enter A 1000/200, B 1000/205. | The card shows the chance B is best (about 60–70 %), **Keep running** and about how many more people are needed. | | |
| 3.8 | Make a **Fixed** practice test with **Pick the best one**, enter A sent 1000 opened 200, B sent 1400 opened 420 (the split was 50/50). Wait for the decision. | The test goes to **Needs decision** (not picked automatically), the card says **Check the set-up** (the split does not match the plan); the Inbox notice names the failed check. | | |
| 3.9 | Make a **Fixed** test with planned people per variant 5000 and enter 1000 per variant with a clear difference. Wait for the decision. | The plan check shows as failed (1000 of 5000); the maths does not decide, the fallback does (here: pick the best). | | |
| 3.9b | (Fix round 1) Make a **Fixed** practice test without a plan, fallback **Ask a person**; after the start enter A 5 sent / 0 opens, B 5 / 5; wait for the decision. | No automatic winner: the test asks a person (Inbox), and the card shows **Enough people** not passed. | | |
| 3.9c | (Fix round 1) On **Experiments → All tests** open a running **Fixed** page test with some views. | Its recommendation is not "Wait for the planned end" (these tests have no planned end): *keep running* with few people, *send the winner* once clear. | | |
| 3.10 | Switch the language to العربية and हिन्दी on the Experiments page and the A/B card. | Everything translated; Arabic is right to left; numbers in the chosen language. | | |

---

## M27-04 · Bandit mode

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | In the campaign "AB hand test" → **A/B tests** → **New test**, keep **Delivery: Send for real**. | A box **Bandit mode: move more people to the better version while it runs**; ticking it shows how the 4 waves work. With **Practice**, or when testing send times, the box is not offered. | | |
| 4.2 | Make a real subject test (2 subjects, test group 80 %, wait 4 hours, Pick the best one) with bandit mode on, starting in 10 minutes; schedule it. | The card shows **Statistics: Bandit (shares move with the results)**. | | |
| 4.3 | After it starts, open the mailbox (or **Outbox**). | Only the first wave has gone (about a quarter of the test group, split evenly). The card's table **Share of each version over time** shows **Wave 1: 50% / 50%**. | | |
| 4.4 | Open and click the link in one B email. Wait for wave 2 (1 hour after the start) and refresh. | Wave 2 has gone; its row gives B more than A, and A keeps at least 10%. | | |
| 4.4b | (Fix round 1) Make another real bandit test; after wave 1 has gone press **Pick the winner now** and pick B. Open the mailbox after the rest's time. | Everyone in the list got exactly one email: wave 1 their test version, all others (later waves and the rest) version B. | | |
| 4.5 | After the wait, refresh the card. | **Completed**, winner the version most likely best, with the line **Bandit: the version most likely to be best after the last wave**; a **Final choice** row; the numbers show each version's chance to be best and expected loss and say **no p-value is shown**. The rest of the audience get the winner. | | |
| 4.6 | Open **Settings → Audit log** and filter on the test. | One entry per wave and the final choice, with the shares. | | |
| 4.7 | On **Experiments → All tests → New test**, choose **Page** (or **Offer**): tick **Bandit mode**; choose **Journey**. | Page and offer tests offer the box with the hourly explanation; journey tests do not (the API refuses a journey bandit with a clear message). | | |
| 4.8 | Start a page bandit and come back after an hour with some views and form answers on one page. | The test sheet shows **Update 2** with more share for the better page, at least 10% for the other; the audit log has the update. | | |
| 4.9 | Switch to العربية and हिन्दी. | The bandit box, help, table and note are translated; Arabic is right to left. | | |

---

## M27-05 · Always-on holdout groups

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | Sign in as the owner (or a marketing manager). Open **Experiments → Holdout groups**. | A **Company-wide holdout** card and one card per brand, each **Off** with 5 % and an explanation of what a holdout is. | | |
| 5.2 | Sign in as a viewer and open the same tab. | The cards and results show, without the switch, share or Save. | | |
| 5.3 | As the owner, tick **Hold this group out of marketing** on the company-wide card, type **25** in the share, Save. | The share shows an error (1–20 %); nothing changes. | | |
| 5.4 | Type **10** and Save. | The card says **On**, "10% of the people held out since …" and a period row **Since … (10% held out)**. | | |
| 5.5 | Send a promotional email campaign (or a broadcast) to a list of 30+ people. Open the send's report or the Outbox. | About 10 % of the people are skipped with the reason **This person is in the holdout group …**. A transactional/service message to the same people still goes. | | |
| 5.6 | Change the share to **5** and Save. | A second period starts; the first one shows its end date. People who were in at 5 % were also in at 10 % (the same people stay in). | | |
| 5.7 | Look at a period's table with few people. | People, buyers, purchase rate and revenue per person for the holdout and for everyone else, and **Not enough data yet** with what is missing (100 people and 10 buyers in each group). | | |
| 5.8 | On a company with enough purchases (or after a while), look again. | The difference in purchase rate with its 95 % range and the lift; **Uplift proven** only when the whole range is above zero, otherwise **Not proven**. | | |
| 5.9 | Switch a brand's holdout on; send a promotional email of that brand and one of another brand. | The brand's held-out people are skipped only for its own brand's messages. | | |
| 5.9b | (Fix round 1) With the company-wide holdout on, send a **WhatsApp marketing** broadcast (and, on Lotus Retail, an SMS with category **service-explicit**) to the same people; then a WhatsApp/SMS **service** or **transactional** message. | The held-out people are skipped on the marketing messages with the holdout reason; the service/transactional ones still go. | | |
| 5.9c | (Fix round 1) Change a holdout's share more than 12 times. | Only the newest 12 periods show, with a line "Older periods not shown: …". | | |
| 5.10 | Open **Settings → Audit log**. | Each change of a holdout (on/off, share) is listed. | | |
| 5.11 | Erase a person who is in the holdout (Privacy requests). | They drop out of the holdout's people count. | | |
| 5.12 | Switch to العربية and हिन्दी. | Everything translated; Arabic right to left. Switch every holdout **off** at the end. | | |

---

## M27-06 · AI test ideas

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | As a marketing manager open **Experiments → All tests** and press **Suggest test ideas**. | Up to 3 idea cards with the AI chip (confidence and **Why?**): what to test, the metric, a hypothesis, versions A/B, about how many people per version (from the calculator) and why. A line says these are suggestions only. | | |
| 6.2 | On a journey or page idea press **Use this idea**. | The **New test** sheet opens with the kind and a name filled in; nothing is saved until you save it. A/B ideas say to make them on a campaign's A/B tab. | | |
| 6.3 | Open a campaign → **A/B tests** → **Suggest test ideas**, then **Use this idea** on one. | Only A/B ideas (subject, content, send time, offer, multivariate). The new-test form opens filled (what is tested, channel, metric, versions); the person saves and starts it. | | |
| 6.4 | Switch the language to العربية and हिन्दी and ask again. | The ideas are written in that language; Arabic right to left. | | |
| 6.5 | Sign in as a viewer. | No **Suggest test ideas** button (the API refuses too). | | |
| 6.6 | Turn the AI off (or set this month's AI budget to 0 in Settings → AI) and ask again. | Ideas still come, labelled **Rule-based ideas** with the reason (AI off / budget used up); no confidence shown. | | |
| 6.7 | Open **Settings → AI** usage. | Each AI request for test ideas is listed (suggest.test_ideas). | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Campaign → A/B tests tab (real test card) | | | | | | | | |
| Experiments → sample-size calculator | | | | | | | | |
| Experiments → All tests, test sheet | | | | | | | | |
| A/B form: multivariate grid; card factor table | | | | | | | | |
| A/B card: what the numbers say (assessment) | | | | | | | | |
| Bandit: toggle, share-over-time table, note | | | | | | | | |
| Experiments → Holdout groups (cards, results table) | | | | | | | | |
| Suggest test ideas (AI chip, rule-based label, Use this idea) | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
