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
