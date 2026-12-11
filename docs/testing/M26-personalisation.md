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
