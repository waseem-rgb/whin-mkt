# M26 · Personalisation engine — hand-testing guide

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
2. Add the M24 sample customers once (they have predictions and profiling consent; the last 10 do not): `pnpm --filter @whin-mkt/api predict:sample`, then sign in as the Lotus Retail owner and press **Recompute now** on **Insights → Predictions**.
3. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
4. Everything is decided inside WHIN-MKT from the company's own data; no outside service is called. Only people with **profiling consent** are personalised; everyone else gets the default. A **control group** always gets the default so the difference can be measured (M26-07 shows it).
5. For the SDK steps you need a data source with a brand: **Settings → Data sources → Add**, platform *Server* (or *JavaScript* for a website), brand **Lotus Home**; copy its write key.

---

## M26-01 · Per-person content blocks at send and open time

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open the Menu → **Create → Personalise**. | The page explains how personalisation works (own data, profiling consent only, control group, Compliance guard). The **Content blocks** tab says "No content blocks yet". | | |
| 1.2 | Press **New content block**. Brand **Lotus Home**, name "Home hero", key `hero`, control group 10. Press **Add a version**: name "Top customers", *Who gets it* **Lifetime value group**, value **Top 20%**, English title "Thank you for being one of our best customers". In the **Default version** write the name "Everyone" and the title "New this week". Press **Save**. | "Saved." The list shows Home hero with `{{block_hero}}`, "Top customers · Everyone", "10% see the default", status **Draft**. | | |
| 1.3 | Edit it and make the first version's title empty but keep a button "Shop" without a link; save. | Save refused; the title and link fields say what is wrong. Put the title back, clear the button. | | |
| 1.4 | Try key `Hero!` on a new block, or move the default up (only possible through the API). | Refused: the key must be lower-case letters, digits and _; the default must be last. | | |
| 1.5 | Press **Go live** on Home hero. Press **Preview for a person**, type the email of a "Customer N (Sample M24)" whose Predictions card shows **Top 20%**, press **Show what they get**. | "Version: Top customers", **Personalised**, "Chosen because this rule fits them: Lifetime value group: Top 20%." (or **Control group** with the default for about 1 person in 10). | | |
| 1.6 | Preview one of the last 10 sample customers (no profiling consent). | "Version: Everyone", **Not personalised**, "No profiling consent: they get the default and nothing about them is used." | | |
| 1.7 | Sign in as the Viewer (`viewer@lotusretail.test`). | The page opens read-only: no New, Change or status buttons and no preview (it needs contacts). | | |
| 1.8 | As the owner: **Content → Templates → New email template** for Lotus Home with the body `Hello {{first_name}}. {{block_hero|Our picks}} Unsubscribe: {{unsubscribe_link}}`; the preview shows "Our picks". Have it approved and send it (**Campaigns → Sends**) to a list with a top customer and a customer without profiling consent (both with email consent). | In the test mailbox (http://localhost:8026) the top customer's email says "Thank you for being one of our best customers"; the other says "New this week". | | |
| 1.9 | Try `{{block_hero}}` in an SMS or WhatsApp template. | Refused: personal variables are for emails only. | | |
| 1.10 | SDK (open time): `curl -s -X POST http://localhost:4200/v1/public/cdp/block -H "Authorization: Bearer <server key>" -H 'Content-Type: application/json' -d '{"key":"hero","userId":"<a known user id>","language":"ar"}'` | `{"block":{…"dir":"rtl"…}}` with the version for that person (Arabic when written, else English) and a `decisionId`; nothing else about the person. | | |
| 1.11 | The same with a **JavaScript** (public) key and the same `userId`. | The default ("New this week"): a public key finds people only from their own visitor id and can never ask for someone else. A wrong key gives 401. | | |
| 1.12 | **Settings → Audit log**, filter *personal_block*. | Create, change and each status change, with who and when. | | |

---

## M26-02 · Next-best-offer with a contextual bandit

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | **Personalise → Offers**. Press **New offer**: brand **Lotus Home**, slot `checkout`, name "10% off", kind **Discount**, cost 10, code `SAVE10`, English title "10% off today". Save. Make a second offer in the same slot: "Free delivery", kind **Free delivery**, cost 4, title "Free delivery today". | Both show under **Slot: checkout** with `{{offer_checkout}}` and "10% see the default" (here: no offer); status **Draft**. | | |
| 2.2 | Try slot `code` or a cost of 150 or a code with spaces. | Refused, with the field marked. | | |
| 2.3 | **Go live** on both. Press **Try for a person** and type a top customer's email (profiling consent). | One of the two offers, **Personalised**, and their context (e.g. "Top 20% · Buys mostly on discount"); or **Control group** with "No offer" for about 1 in 10. The same person gets the same answer on the same day. | | |
| 2.4 | Try one of the last 10 sample customers (no profiling consent). | The slot's first offer (lowest **Order**), **Not personalised**, no context. | | |
| 2.5 | Press **What it has learnt**. | Before any results: "No measured results yet…"; each offer "0 people measured" with **Still learning** (fewer than 30). After outcomes exist (7 days after decisions; the API tests fake this), each context lists shown, bought, rate and how often each offer is now chosen; the better offer is chosen more. | | |
| 2.6 | Change the slot's control group to 20%. | "Saved."; the slot says "20% see the default". | | |
| 2.7 | Email: a Lotus Home template with `{{offer_checkout|No offer today}}`, approved and sent to a list. | Personalised people get their offer's title, text and "Code: SAVE10" (when the 10% offer was chosen); the control group gets "No offer today". | | |
| 2.8 | SDK: `curl -s -X POST http://localhost:4200/v1/public/cdp/offer -H "Authorization: Bearer <server key>" -H 'Content-Type: application/json' -d '{"slot":"checkout","userId":"<a known user id>"}'` | `{"offer":{…}}` with a `decisionId`, the kind, code and text; with a **JavaScript** key and a `userId` the visitor is not found, so no personal offer. | | |
| 2.9 | **Settings → Audit log**, filter *personal_offer*. | Create, change, status and slot control-group changes. | | |

---

## M26-03 · Recommendations: collaborative filtering, item embeddings, margin and stock rules

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | **Personalise → Recommendations**. Press **Bring in products**. | "N new products." The list shows the brand catalogue's items (From: Catalogue) and the product names on purchases (From: Purchases); margin and stock "–" / "Not known". | | |
| 3.2 | Press **Load practice stock and margins**. | Every product gets a margin and a stock, marked **Practice**; about one in ten shows **Sold out**. | | |
| 3.3 | **Change** a product: stock -1. Then stock 0 and margin 40. | -1 refused. 0 shows **Sold out**; the Practice mark goes (typed by a person); **Settings → Audit log** (*personal_product*) shows the change. | | |
| 3.4 | Press **Never recommend** on a product. | It shows **Never recommended**; **Allow again** undoes it. | | |
| 3.5 | Press **Recompute now** (owner; the Viewer has no button and the API answers 403). With the M24 sample data (fewer than 30 buyers with profiling consent who bought named products). | **Not enough data**: "N buyers with profiling consent; at least 30 are needed. Nothing was changed." (or the products message). | | |
| 3.6 | Add more purchases with product names (or run the API test data), then **Recompute now**. | "Version N: learnt from … buyers and … products" and the holdout line: how often the top 3 contained each customer's hidden last purchase, beside the best-seller figure, both measured. A later refusal keeps the fitted version in use and says so. | | |
| 3.7 | Change **Margin weight** to 75% and the control group to 20%. | "Saved."; audited (*personal_reco_settings*). | | |
| 3.8 | **Recommendations for a person**: type a buyer's email. | **Personalised** (or **Control group** / **Not personalised** with the best sellers), up to 3 products never already bought, never sold out or switched off, each with "because they bought …". | | |
| 3.9 | Email: a Lotus Home template with `{{reco_top|Our best sellers}}`, approved and sent. | Each person gets their 3 product names (with links when set). | | |
| 3.10 | SDK: `curl -s -X POST http://localhost:4200/v1/public/cdp/recommendations -H "Authorization: Bearer <server key>" -H 'Content-Type: application/json' -d '{"userId":"<a known user id>","limit":3}'` | `{"decisionId":…,"items":[…]}` without the "because" part; `limit` 50 is refused. With a JavaScript key and a `userId` you get the best sellers (the visitor is not that person). | | |
| 3.11 | Wait for the hourly loop (or **Platform admin → Background work**): it queues one job a day per company. | The jobs list shows `personal.reco` once a day per company; the model version goes up. | | |

---

## M26-04 · Website and app personalisation: banners, product sort, pop-ups

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | **Personalise → Website and app → New placement**: name "Home banner", kind **Banner**, pages `/`, content block **Home hero** (live). Save and **Go live**. Make a second: "Welcome pop-up", kind **Pop-up**, pages `*`, block Home hero, message type **Promotional**, at most once every 7 days. Make a third: "Shop sort", kind **Product sort**, pages `/shop*`. | Three placements; Seen "0 people · 0 in the control group (10%)". | | |
| 4.2 | Try pages `shop` (no slash) or a pop-up without a block. | Refused, with the field marked. | | |
| 4.3 | Press **Test page snippet** on Home banner. | A short `<script type="module">` with `createBrowserClient` and `whin.personalise('/', …)`; paste it into a test page with a JavaScript key. | | |
| 4.4 | Between 9 am and 9 pm India time (pop-ups respect quiet hours), server call for a person with profiling and in-app consent: `curl -s -X POST http://localhost:4200/v1/public/cdp/personalise -H "Authorization: Bearer <server key>" -H 'Content-Type: application/json' -d '{"page":"/shop/pans","products":["<a sold-out product>","<another product>"],"userId":"<their user id>"}'` | `banners` (Home hero for them), `products` re-ordered with the sold-out one last (the control group keeps your order), and `popup` with the pop-up text. | | |
| 4.5 | Repeat the same call. | `popup` is `null`: at most once in 7 days. | | |
| 4.6 | The same for a person **without in-app consent**. | No pop-up: the Compliance guard blocks a promotional in-app message. | | |
| 4.7 | With the **JavaScript** key and someone's `userId`. | Defaults only and no pop-up: a public key never names a person. | | |
| 4.8 | Back on the screen. | Seen shows the people counted and how many were in the control group. **Settings → Audit log** (*personal_placement*) shows each change. | | |
| 4.9 | Developers: `pnpm --filter @whin-mkt/cdp-sdk test`. | Passes, including `personalise()`; the README has the example. | | |

---

## M26-05 · Smallest discount that still converts (uplift and holdout)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | **Personalise → Discounts → New discount ladder**: brand Lotus Home, slot `sale`, name "Winter sale", levels `0, 5, 10, 15`, code for 10% `SAVE10`, level without profiling consent **10%**. Keep explore 20, tolerance 90, holdout 10. Save, then **Go live**. | The ladder shows `{{discount_sale}}`, "0% · 5% · 10% · 15%" and "10% · 20% · 90%". | | |
| 5.2 | Try levels `5, 10` (no 0%) or `0, 10, 5`, or tolerance 20. | Refused: levels must start with 0 and rise; tolerance 50–100. | | |
| 5.3 | Press **Results**. | Each group (Buys mostly on discount, Sometimes, Rarely, Not known) says **Still learning** and "Still needed: 0%: 0 of 30 people; …". No invented figures. | | |
| 5.4 | (After outcomes exist — 7 days after emails, or the API test data.) **Results** again. | Per level: people, bought and rate, and "against 0%: … points (95% interval … to …)"; a group with 30+ people on every level shows **Chosen: N%** (the smallest within 90% of the best level's rate) and the margin kept compared with always giving the highest level. | | |
| 5.5 | **Try for a person** with a customer who has profiling consent; then one without. | With consent: a level and why (holdout always 0%, exploring, or their group's choice). Without: "They get 10%", **Not personalised**, "Code: SAVE10". | | |
| 5.6 | Email: a Lotus Home template with `{{discount_sale|No discount this time}}`, approved and sent. | People get e.g. "10% off (Code: SAVE10)" (Arabic/Hindi in those languages); people at 0% (the holdout) get the fallback text. | | |
| 5.7 | SDK: `curl -s -X POST http://localhost:4200/v1/public/cdp/discount -H "Authorization: Bearer <JavaScript key>" -H 'Content-Type: text/plain' -d '{"slot":"sale","anonymousId":"visitor-1"}'` | `{"discount":{"level":10,"code":"SAVE10","text":"10% off (Code: SAVE10)",…}}` — an unknown visitor gets the default level. | | |
| 5.8 | **Settings → Audit log**, filter *discount_ladder*. | Create, change and status changes. | | |

---

## M26-06 · Live email content: countdown, stock and weather at open time

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | **Personalise → Live content**. | The tab says weather is **Practice** data (seasonal values for Indian and UAE cities; no weather service is called). | | |
| 6.2 | **New live item**: brand Lotus Home, key `sale_ends`, name "Sale ends", kind **Countdown**, ends in 2 days, captions EN "The sale ends soon", AR and HI too. Save, **Go live**. Make a **Stock** item (`pan_stock`, a product from the Recommendations tab, low at 10) and a **Weather** item (`weather`, city **Mumbai**). | Three items with `{{live_…}}`, "Drawn 0" times. | | |
| 6.3 | Try a countdown without a date, a weather city "Atlantis", or no caption. | Refused, with the field marked. | | |
| 6.4 | Press **Preview now** on each. | A picture drawn now: "02:23:59 / DAYS HRS MIN" style countdown; "N LEFT" (with HURRY at or below 10), "SOLD OUT" or "IN STOCK"; the temperature with a sun, cloud or rain icon and the city. | | |
| 6.5 | Email: a Lotus Home template with `{{live_sale_ends}}`, approved and sent to a list. Open the email in the test mailbox (http://localhost:8026). | The picture shows the time left **at the moment of opening**; reopen a minute later: it has changed. The plain-text version shows the caption. Its address ends with a long signed token and `.png`; a second email to the same person has a different token, and the address never contains the person's id. | | |
| 6.6 | Copy the picture address and change one letter of the token; open it. | **404**: a changed signature is refused. Reloading the right address many times within a minute raises *opens* by one only. | | |
| 6.7 | Back on the tab. | "Drawn" counts the openings. **Pause** the item and reopen the email: a neutral (blank) frame, not counted. | | |
| 6.8 | A person with profiling consent and a city of Dubai gets the weather email. | Dubai's practice weather; a person without profiling consent gets the item's city (Mumbai). | | |
| 6.9 | **Settings → Audit log**, filter *live_item*. | Create, change and status changes. | | |

---

## M26-07 · Decisions under 100 ms; uplift against control shown

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | **Personalise → Results** (any role with campaigns:view, e.g. the Viewer). | "How fast decisions are (last 7 days)": per kind (content blocks, offers, recommendations, website and app, discounts) the number of decisions, the median, 95th and 99th percentile in ms and the share under 100 ms (after the earlier sections' tries). | | |
| 7.2 | Look at "Uplift against the control group". | One row per block, offer slot, recommendations, placement and ladder that has measured decisions; each with personalised and control people, buyers and rate. With fewer than 100 people in a group or fewer than 10 buyers: **Not enough data yet** and what is missing. | | |
| 7.3 | (With enough measured data, e.g. the API test data.) | The difference with its 95% interval and revenue per person; **Uplift proven** only when the whole interval is above zero, otherwise **Not proven**. No figure is shown that was not measured. | | |
| 7.4 | Switch the language to Arabic. | The tab is right to left and in Arabic; Hindi likewise. | | |
| 7.5 | Developers: `pnpm --filter @whin-mkt/api exec vitest run src/modules/personal/speed.test.ts`. | 300 decisions of each kind against the database; it prints each kind's 95th percentile (all under 100 ms) and passes. | | |
| 7.6 | Developers: `pnpm --filter @whin-mkt/api build && pnpm load:test --only decisions --companies 1 --people 20000 --samples 500`. | The report (qa/load/reports/…) has "Personalisation decisions p95" per kind with Pass against 100 ms; **Platform admin → Background work → Speed tests** shows it. | | |
