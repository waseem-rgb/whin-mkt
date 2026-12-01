# M03 · Marketing plan, goals and budget — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm db:reset` (ends with "Database whinmkt is fresh: …") and `pnpm start:all` (leave the window open). Open **http://localhost:3200**.
2. **Signing in.** Password `Whin-Mkt-Local-2026`; the 6-digit code is in the test mailbox http://localhost:8026. Use a private window for a second person.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail (spend limit INR 1,00,000) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Sam Agency | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

3. To change the language: avatar (top right) → **Language**. Phone width: make the window about 390 px wide.
4. The sample data has two plans: Lotus **FY 2026-27 marketing plan** (INR 12,00,000, Approved) and Desert Bloom **300 leads for the Dubai showroom** (Q1 2027, AED 60,000, Draft, AED 15,000 still to allocate).
5. Write `Pass` or `Fail` (with what you saw) for each step.

---

## M03-01 · Marketing plan and goals

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as **Kavya**. Menu → **Plan** → **Marketing plan**. | The app opens (no "Coming soon"). **Marketing plans** lists **FY 2026-27 marketing plan** with a **Sample** chip, status **Approved**, period **1 Apr 2026 – 31 Mar 2027**, total **INR 12,00,000.00**. | | |
| 2 | Open the plan. | Header: **Approved** chip, total, period, tax note **Amounts exclude GST**, owner Kavya Nair, version v1. A note says the plan is approved and locked. Buttons **Request change** and **Close plan**. | | |
| 3 | Look at the **Goals** tab. | Two goals: **Leads** (target 300) and **Revenue** (target INR 25,00,000.00), each with a bar "… of … (… %)" and a line under it: "From contacts created in WHIN-MKT in this period" and "From purchases recorded in WHIN-MKT". | | |
| 4 | In another tab open **Contacts**, add a contact, then on its profile record a **purchase** of INR 1,000. Come back and reload the plan. | Leads went up by 1; Revenue went up by exactly INR 1,000.00. | | |
| 5 | Back on **Marketing plans**, click **New plan**. | A 4-step guide: **Period → Goals → Budget → Review**. **Fiscal year** is chosen and shows **1 Apr 2026 – 31 Mar 2027** (Lotus' fiscal year starts in April). **Next** is greyed out. | | |
| 6 | Name it "Diwali push", choose **Quarter**, total budget `200000`, leave the tax note empty. | The period changes to the current fiscal quarter (**1 Oct 2026 – 31 Dec 2026**). The tax note shows "Amounts exclude GST" in grey. **Next** works. | | |
| 7 | Goals step: keep **Leads**, target `300`. **Add goal** → **Revenue**, target `500000`. **Add goal** → **Return on spend (ROI)**, target `150`. Click **Next**. | Revenue's box is labelled "Target (INR)", ROI's "Target (%)". A target like `1.5` for Leads keeps **Next** greyed out. | | |
| 8 | Budget step: **Add line**, campaign slot "Diwali", channel **Email**, amount `150000`. | "Remaining to allocate INR 50,000.00 — Must reach 0 before approval". The table "Split by quarter and channel" shows Q3 / Email INR 1,50,000.00. | | |
| 9 | Click **Put the remainder on the last line**, then **Next**. | Remaining becomes **INR 0.00 · Matches the total**. Review shows name, period, total, tax note and the goals "Leads: 300 · Revenue: INR 5,00,000.00 · Return on spend (ROI): 150 %". | | |
| 10 | Click **Create and submit for approval**. | The new plan opens with status **Awaiting approval**, a note with **Open the request**. The **Goals** tab shows ROI with "No spend recorded yet". The plan cannot be edited (no **Edit** buttons). | | |
| 11 | Open the request (or Inbox). Click **Approve** as Kavya. | Refused: you cannot approve your own request. | | |
| 12 | Sign in as **Priya** (private window), open the **Inbox** request "Diwali push". | Type **Marketing plan approval**; fields Total budget, Period, Per quarter, Per channel, Goals; reason "A new marketing plan with a budget of INR 2,00,000.00 needs approval before it is locked." Click **Approve**. | | |
| 13 | As Kavya, reload the plan, open the **Hierarchy** tab. | Status **Approved**, locked note. Hierarchy: Company Lotus Retail → Brand All brands → Plan Diwali push · INR 2,00,000.00 → Goals (each with progress or its source) → Budget → Q3 → Diwali · Email … → Campaign "No campaign attached yet". | | |
| 14 | Sign in as **Arjun** (Marketer): open the plan. Then as **Sam Agency**: open Menu. Then as **Layla**: open Marketing plan. | Arjun can see everything but has no **New plan**, **Edit** or **Submit** buttons. Sam has no Marketing plan app ("no access"). Layla sees only Desert Bloom's plan, in **AED**. Switch to **العربية** and **हिन्दी**: every word is translated, Arabic is right to left, amounts keep Latin digits. | | |

## M03-02 · Budget split

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as **Layla**. Open **300 leads for the Dubai showroom** → **Budget** tab. | "All amounts in AED · Amounts exclude VAT". Remaining to allocate **AED 15,000.00 — Must reach 0 before approval**. Grid: Q1 · Email 10,000 · WhatsApp 10,000 · Ads 25,000 · Total AED 45,000.00 (international grouping, no lakh). | | |
| 2 | Click **Submit for approval** without changing anything. | Refused with "The budget lines must add up to exactly the plan total. Allocate the remaining amount first." Status stays **Draft**. | | |
| 3 | **Edit**. Set the tax note to `excl. VAT 5 %`. **Add line**: "Showroom opening", **Events**, `15000.01`. | "Over-allocated by AED 0.01" in red. | | |
| 4 | Change the amount to `14999.99`. | "Remaining to allocate AED 0.01". | | |
| 5 | Change it to `15000`. Click **Save**. | "Saved." Remaining **AED 0.00 · Matches the total**. The header's tax note now reads "excl. VAT 5 %". | | |
| 6 | Click **Submit for approval**. | Status **Awaiting approval**; the Inbox has the request (Layla is the Owner and cannot approve her own plan; it waits for another approver). | | |
| 7 | Sign in as **Priya** (Lotus) and open **FY 2026-27 marketing plan** → **Budget**. | Lines Q3 Diwali offer (Email 1,50,000 · WhatsApp 2,00,000 · Ads 2,50,000) and Q4 Republic Day sale (Email 1,00,000 · WhatsApp 1,50,000 · Ads 3,50,000); totals per quarter INR 6,00,000.00 and overall **INR 12,00,000.00** in lakh grouping. No **Edit** button: the plan is locked. | | |
| 8 | Sign in as **Kavya**, open the same plan, click **Request change**, reason "More for ads", **Start change request**. | A note: "Change request v2 is Draft. The approved version stays in force…". **Submit change for approval** and **Discard change** appear. | | |
| 9 | **Budget** → **Edit change**: total `1300000`, change the last Ads line to `450000`. **Save**, then **Submit change for approval**. | Saves only when you click Save; Remaining reaches **INR 0.00** first. The plan stays **Approved** and the Budget tab still shows the v1 numbers, with "Change request v2" below it. | | |
| 10 | As **Kavya**, open the request in the Inbox and click **Approve**. | Refused (own request). Kavya's limit (INR 1,00,000) is also below INR 13,00,000. | | |
| 11 | As **Priya**, **Reject** the request with a comment. | As Kavya: the change is gone; the plan still shows v1 and **INR 12,00,000.00**. | | |
| 12 | As Kavya, request another change (v3), set total `1300000` and a line to `450000`, submit. As Priya, **Approve** it. | The plan shows **v3**, total **INR 13,00,000.00**, the new lines. | | |
| 13 | Open the **History** tab. | Newest first, each with who and when: Approved · v3 (Priya), Submitted, Changed the plan (Total INR 1200000 → INR 1300000 · Budget lines…), Requested a change, Rejected · v2, …, Created the plan. | | |
| 14 | Phone width (390 px), Arabic: open the Budget tab. | No sideways scrolling of the page (the grid scrolls inside its card); budget lines show as stacked cards with labels; amounts keep "INR" and Latin digits. | | |

_Sections for M03-03 (spend actuals), M03-04 (budget vs actual, ROI from recorded spend) and the later M03 stories are added when those stories are built._
