# M18 · Lead engine — hand-testing guide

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
2. On localhost there is no Google key, so the finder runs in **practice mode**: the businesses are made up, the phone numbers are fake (+91 99999 …, +971 50 000 …) and the websites end in `.example`.
3. Sign in as the Lotus Retail marketer (`marketer@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).

---

## M18-01 · Business finder: Google Maps search

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open **Leads**. | The page header has **Find businesses** and **Prospects** buttons. | | |
| 1.2 | Click **Find businesses**. | The page shows a yellow **Practice mode** banner, the rule line ("Only businesses are found here…"), the two fields, **Search**, "Searches in the last 24 hours: 0 of 100" and an empty state. | | |
| 1.3 | Click **Search** with both fields empty. | Both fields show "required" messages. No search is counted. | | |
| 1.4 | Type `dental clinic` and `Dubai Marina`, click **Search**. | 20 businesses appear with type, address, phone, website and rating. "Results from Google Maps" is under the list. The count goes up by 1. | | |
| 1.5 | Click **Show more results**. | 8 more businesses are added under the first 20 (no repeats). The count goes up by 1 and the button goes away. | | |
| 1.6 | Tick 3 businesses. | A bar shows "3 selected", **Choose a brand**, **No campaign**, the owner (you) and **Save 3 as prospects**, which stays off until a brand is chosen. | | |
| 1.7 | Choose **Lotus Home**, click **Save 3 as prospects**. | Toast "3 saved as prospects." The 3 rows now show **Saved** and can't be ticked again. | | |
| 1.8 | Search the same words again, tick one saved and one new business, save. | Only the new one can be ticked; the toast says 1 saved. | | |
| 1.9 | Click **Prospects**. | The saved businesses are listed with status **New**, phone, address, website, rating, owner, brand and the date. The practice banner shows. | | |
| 1.10 | Filter by status **Contacted**. | No rows; clear the filter and they come back. | | |
| 1.11 | On one row open **…** › **Remove**, confirm. | Toast "Prospect removed."; the row goes. It can be saved again from the finder. | | |
| 1.12 | Sign in as the Viewer (`viewer@lotusretail.test`) and open **Leads › Find businesses**. | The page opens but **Search** is off. **Prospects** lists the businesses with no **Remove**. | | |
| 1.13 | Sign in as the Agency user. | Only their own brands can be chosen; prospects of other brands are not listed. | | |
| 1.14 | Sign in as the Desert Bloom owner and open **Prospects**. | None of Lotus Retail's prospects show (each company sees only its own). | | |
| 1.15 | Daily limit: set `BUSINESS_FINDER_DAILY_CAP=2` in `.env`, restart the API, run 3 searches. | The 3rd search is refused: "Your company has used all its searches…"; **Search** turns off. Set the value back afterwards. | | |
| 1.16 | Settings › Audit log. | "prospect" entries show for the save and the remove. | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Find businesses (with results) | | | | | | | | |
| Prospects list | | | | | | | | |
