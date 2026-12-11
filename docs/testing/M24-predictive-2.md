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

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Predictions page | | | | | | | | |
| Profile › Predictions card | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
