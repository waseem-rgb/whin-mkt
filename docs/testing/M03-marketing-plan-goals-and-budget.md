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
6. **Order:** run the sections in the order they appear here (M03-01, M03-02, **M03-04 before M03-03**, M03-05, M03-06). Each section says which earlier steps it relies on; if you run one out of order, `pnpm db:reset` first.

---

## M03-01 · Marketing plan and goals

_Run the sections in order; out of order (or starting here)? `pnpm db:reset` first._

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

_Run the sections in order; out of order (or starting here)? `pnpm db:reset` first._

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

## M03-04 · Spend actuals (entered, imported or from WHIN-Finance)

_Run this section before M03-03 (M03-03 relies on its Finance steps). Out of order? `pnpm db:reset` first; the figures below are for a fresh reset._

Sample files: `docs/testing/samples/m03-spend-import.csv` (4 good rows) and `m03-spend-import-bad.csv` (2 wrong rows). Lotus' plan lines have cost centre codes `mkt-00000000-00000000` (Q3 Diwali offer · Email) … `mkt-00000000-00000005` (Q4 Republic Day sale · Ads).

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Kavya, open the launcher → **Budget & spend**. | The app opens (no longer "Coming soon"). Above the tabs: **Spend: entered in WHIN-MKT**. If another plan is chosen, choose **FY 2026-27 marketing plan** in **Plan** (the newest approved plan is preselected). | | |
| 2 | Look at the four figures. | Budget **INR 12,00,000.00**, Committed **INR 1,80,020.00**, Actual **INR 3,11,730.50**, Remaining **INR 7,08,249.50**. Below: "Untagged spend … committed INR 60000 · actual INR 12999". | | |
| 3 | Look at **By budget line**, row *Diwali offer · Q3 · Ads*. | Budget INR 2,50,000.00 · Committed INR 95,000.00 · Actual INR 1,18,000.00 · Remaining INR 37,000.00 (since M13 the sample's synced ad spend of the Diwali campaign is on this line too, so Actual is higher and Remaining lower by that amount, and the overall totals in step 2 grow by it); its code `mkt-00000000-00000002` is shown. **By quarter** and **By channel** add up to the same totals. No "WHIN-Finance" column (Finance is not connected). | | |
| 4 | Open **Spend entries**. | 8 sample entries (chip "Sample"), newest first, among them Mumbai Print House committed INR 85,020.00 and Meta (WhatsApp Business) actual INR 1,15,000.00; Google Ads shows **Open receipt**; Canva and Delhi Events Co show "Untagged". | | |
| 5 | Click **Add spend**. Date today, Amount `1000.555`, Vendor empty, **Save**. | Stays open: the amount says it cannot have more decimals than the currency (never rounded); Vendor is required. | | |
| 6 | Amount `12,500.50`, Vendor `Test Vendor`, Status Actual, Channel Ads, Budget line *FY 2026-27 marketing plan · Q4 · Republic Day sale · Ads*; **Attach receipt** with a `.gif` or `.txt` file. | Refused: "A receipt must be a PDF, JPG or PNG file." | | |
| 7 | Attach a small PDF instead, then **Save**. | "Spend entry saved." The row shows INR 12,500.50, tagged to Q4 · Republic Day sale · Ads, with **Open receipt** (downloads the PDF). Overview → that line's Actual is INR 12,500.50. | | |
| 8 | Click the row, change the amount to `12500`, **Save**; then row menu → **Remove** → confirm. | The amount changes, then the row disappears. Settings → Audit log shows Created, Changed and Deleted for "Test Vendor". | | |
| 9 | **Import** → choose `m03-spend-import-bad.csv` → **Check rows**. | "0 of 2 rows are ready"; "2 rows need fixing. Nothing is imported…"; Row 2 · Amount (decimals), Row 3 · Date. No import button. | | |
| 10 | **Import** → `m03-spend-import.csv` → columns are matched automatically → **Check rows** → **Import 4 entries**. | "4 spend entries imported." Each row has the chip "Imported"; total imported INR 1,53,950.25; the Mailchimp date is 4 Nov 2026; Mumbai Print House is Untagged. | | |
| 11 | Open **Untagged** (it lists Canva, Delhi Events Co and Mumbai Print House). On Mumbai Print House: row menu → **Tag to a line** → pick *Q3 · Diwali offer · Email* → **Tag to a line**. | "Tagged." Mumbai Print House leaves the list; Overview → Diwali offer · Email actual grows by INR 2,450.75. | | |
| 12 | Open the plan (Plan → FY 2026-27 marketing plan) → **Budget** tab. | Under the split: **Spent against this budget** with the same figures per line and "Spend: entered in WHIN-MKT". The Goals tab: an ROI goal now shows a value from this spend (no longer "no spend yet"). | | |
| 13 | **Switch the mock Finance link on**: as Priya, Settings → Integrations → WHIN-Finance: Mode **Mock**, address `http://localhost:4000`, key `whk_test_demo_1234`, **Save**, **Test**. | Status **Connected**. | | |
| 14 | As Priya, Budget & spend → **Use WHIN-Finance for spend** (the Owner and the Marketing manager may switch the source; others do not see the button) → read the dialog → confirm. | The badge says **Spend: from WHIN-Finance · refreshed <time>**. Committed **INR 1,32,000.00**, Actual **INR 2,60,400.50**; Diwali offer · Ads: actual INR 1,63,000.00, committed INR 1,32,000.00. Spend entries shows a note that they are kept but **Not counted**. | | |
| 15 | **Untagged** tab. | WHIN-Finance documents without a line code: e.g. EXP-IN-0303 (Canva, INR 12,999.00), BILL-IN-0204, PO-IN-0102 (committed INR 1,15,100.00 = PO less its bill). Tag EXP-IN-0303 to *Q4 · Republic Day sale · Email*: it leaves the list, and stays tagged after **Refresh now**. | | |
| 16 | **Use spend entered in WHIN-MKT** → confirm. Then Settings → Audit log, filter type "spend_source". | The figures are the built-in ones again (step 2 plus your entries), never both added. The audit log shows both switches, who and when. | | |

## M03-03 · Budgets in WHIN-MKT, sent to WHIN-Finance when linked

_Run this after M03-04 (step 1 refers to its Finance link). Out of order? `pnpm db:reset` first._

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | With WHIN-Finance **not** connected (if you did M03-04 step 13: Settings → Integrations → WHIN-Finance, change the key to `whk_test_other_5678`, **Save**, and do **not** click **Test** (the mock accepts any key); status Not connected). As Kavya, create a plan `Sync test` (year 2026-27, total `30000`, a goal, lines Q3 Email `10000.50` and Q4 Ads `19999.50`), submit. As Priya, approve it in the Inbox. | Approved and locked, exactly as before: budgets work with no other app. | | |
| 2 | Budget & spend → in **Plan** choose **Sync test**. | Budget INR 30,000.00, nothing spent; no WHIN-Finance column, no "Send budget" button. | | |
| 3 | Switch the mock Finance link on (key `whk_test_demo_1234`, Save, Test → Connected). Reload Budget & spend, plan Sync test. | A **WHIN-Finance** column shows **Not synced** for both lines and a **Send budget to WHIN-Finance** button. | | |
| 4 | Click **Send budget to WHIN-Finance**. | "Budget lines sent to WHIN-Finance." Both lines **Synced**. | | |
| 5 | Click it again (or reload and click). | Still Synced; no second budget is made (the mock keeps one budget per line, keyed by the line). | | |
| 6 | Switch the link off (change the key, **Save**, do not click Test → Not connected), then on again (the first key, Save, Test). Click **Send budget to WHIN-Finance**. | Synced; still one Finance budget per line (no duplicates). | | |
| 7 | While the link is off, open Budget & spend for Sync test. | The figures and lines are all there; nothing nags. The send button is hidden. | | |
| 8 | Link on. As Kavya, on the plan **Request a change**; edit the budget: rename the Q4 line to `Ads FAIL-TEST` and move `1000` from Email to it (Email `9000.50`, Ads `20999.50`); submit. As Priya, approve. | The plan shows v2. Budget & spend (wait a second, reload): Email line **Synced** with the new amount; Ads line **Failed** with "WHIN-Finance refused the budget" (the mock refuses names with FAIL-TEST). | | |
| 9 | The button now reads **Retry**. Click it. | Still Failed with the reason (the name is still refused); the toast says some lines could not be sent. | | |
| 10 | As Kavya, request another change, rename the line back to `Ads`, submit; as Priya approve. Reload Budget & spend. | Both lines **Synced**; the Ads line kept the same Finance budget (its id is unchanged, amount updated). | | |
| 11 | Settings → Audit log, record type "plan". | "sync" entries for Sync test (Budget to WHIN-Finance) with the counts of synced and failed lines. | | |
| 12 | Desert Bloom: sign in as Layla → Budget & spend. | Desert Bloom's own (draft) plan, nothing spent, no Lotus data anywhere. | | |
| 13 | As Sam (Agency) open http://localhost:3200/budget. | "No access": agencies do not see budgets or spend. As Arjun (Marketer): the page opens read-only (no Add spend, Import, Tag or Send buttons). | | |
| 14 | Phone width (390 px), Arabic: open Budget & spend. | Right-to-left, no sideways page scrolling; lines become cards with their figures; amounts keep "INR" and Latin digits; the source badge is in Arabic. | | |

## M03-05 · Strategist agent: draft a plan with AI

_Run the sections in order; out of order (or starting here)? `pnpm db:reset` first._

Steps marked **(real model)** only say something about quality with a real AI provider (`AI_PROVIDER` in `.env`); with the test provider (`fake`) the draft is a fixed test answer that still passes every check. Sign in as the Desert Bloom Owner (owner@desertbloom.test) unless a step says otherwise.

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Open Plan → **Marketing plans**. | Next to **New plan** there is **Draft a plan with AI**. A Viewer (viewer@lotusretail.test) sees neither. | | |
| 2 | Click **Draft a plan with AI**. | A form: Goal (Leads), Target, Budget (AED), period choice (Quarter chosen: "next quarter of your fiscal year"), Country **AE** (read only), Notes. | | |
| 3 | Target `300`, Budget `60000`, Notes `300 leads for the Dubai showroom this quarter`, **Draft the plan**. | "The Strategist agent is drafting your plan…", then **Review the draft**: an AI chip "Plan draft · Strategist agent" with a confidence (words and %) and **Why?** reasons. | | |
| 4 | Look at the review. | Channel mix (percents add up to 100), Expected results (Leads: a range with a reason), Seasons in the period (Dubai Shopping Festival, New Year, Ramadan, Eid al-Fitr), each marked **Planned around** or **Not used**; Ramadan and Eid al-Fitr 2027 say **Approximate date**. Campaigns with dates inside 1 Jan – 31 Mar 2027, Budget lines, Calendar by week. | | |
| 5 | Add up the Budget lines. | Exactly AED 60,000.00 (no rounding difference). | | |
| 6 | **(real model)** Read the plan name, campaigns, reasons and expected results. | They make sense for a Dubai showroom in Q1: DSF and Ramadan campaigns, reasons that mention past results or seasons, English text. | | |
| 7 | Click **Dismiss**. | "Draft dismissed. Nothing was created." The form is back; Marketing plans has no new plan. | | |
| 8 | Draft again (step 3), then **Use this draft**. | "Draft plan created…"; the new plan opens with status **Draft**, the goal Leads 300, the lines of the draft and "Matches the total". | | |
| 9 | On that plan click **Submit for approval**. | It goes to the Inbox as a normal **Marketing plan approval** (the agent proposes, you submit). | | |
| 10 | Switch the language to **العربية**, draft again with Notes `300 عميل محتمل لمعرض دبي`. | The page is right-to-left; the explanation and reasons are in Arabic; numbers stay exact. | | |
| 11 | As the Lotus manager (manager@lotusretail.test), Hindi, Target `500`, Budget `450000.50`, Custom period 1 Jan – 31 Mar 2027. | The review lists Republic Day, Holi and Eid al-Fitr (approximate), **not** Diwali (outside the period); lines add up to INR 4,50,000.50 exactly. | | |
| 12 | As the Lotus Owner: Settings → AI & agents → switch the **Strategist agent** off. As the manager, draft again. | Refused: the agent is off. Switch it back on. | | |
| 13 | Settings → AI & agents → run log. | Each draft is a Strategist run: model steps plus three tool steps (planning.history, countryPacks.seasons, planning.draft). A draft the checks refused shows a **refused** planning.draft step with the problems (e.g. a campaign shorter than 3 days), followed by a passing one. | | |

## M03-06 · Pacing alerts

Needs the spend source **Spend: entered in WHIN-MKT** (M03-04 step 16 switches it back; or `pnpm db:reset` first, also if you run this section out of order). After `pnpm db:reset` the Lotus plan has a WhatsApp line clearly over pace and an Email line at 85 %. Figures below are for 2 Dec 2026; on other days the forecast changes (it is computed for "today").

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as the Lotus manager (manager@lotusretail.test). Look at the header. | A **bell** next to the Inbox with a red count (4). | | |
| 2 | Click the bell. | Notifications: *Forecast over budget* for Diwali offer · WhatsApp · Q3 (about INR 2,20,873.75 / INR 2,00,000.00) and Diwali offer · Ads · Q3; *80 % used* for Diwali offer · Email · Q3 (INR 1,27,500.00 / INR 1,50,000.00) and Ads · Q3. | | |
| 3 | Click the WhatsApp notice. | The plan opens on its **Budget** tab. Under "Spent against this budget": **Pacing alerts** with "Forecast as of …" and the four alerts. | | |
| 4 | Look at **By budget line**. | A **Pacing** column: Email "80 % used", WhatsApp "Forecast over budget", Ads both, the Q4 lines "On pace". | | |
| 5 | Under the WhatsApp alert, read the AI chip **Suggested fix · Strategist agent**, open **Why?**. | "Move INR 21,000.00 from Republic Day sale · Ads · Q4 to Diwali offer · WhatsApp · Q3", Medium confidence 80 %, reasons: the forecast and shortfall, the Q4 line's room, and that the plan is locked so accepting opens a change request. | | |
| 6 | Click **Accept**. | "A change request was opened on the plan…". The banner says a change request (v2, draft) is open; the approved version is unchanged; the change request has WhatsApp Q3 INR 2,21,000 and Ads Q4 INR 3,29,000. **Undo (30 s)** shows. | | |
| 7 | Click **Undo** within 30 seconds. | "The change request was withdrawn." The banner is back to "Approved and locked"; a new suggestion is offered. | | |
| 8 | On the Ads alert's suggestion click **Dismiss**. | "Suggestion dismissed." It is not offered again. | | |
| 9 | Open **Inbox**. | **Budget pacing alert** items from the Strategist agent on behalf of the plan owner, low risk. Open one: the line, budget, used and forecast; only **Acknowledge** (no Send back or Reject). | | |
| 10 | Click **Acknowledge** on the Email notice. | "Acknowledged." The bell count drops by one; the alert stays listed as **Acknowledged** in the bell and on the plan, and is not raised again while it holds. | | |
| 11 | Open **Budget & spend** (Overview, the FY plan). | The same Pacing alerts and the Pacing column. | | |
| 12 | Spend entries → remove the "Diwali WhatsApp follow-up broadcast" entry (INR 1,15,000). Open the plan's Budget tab again. | The WhatsApp alert is gone (resolved); its Inbox notice is **Withdrawn** ("Back on pace"); the bell no longer lists it. | | |
| 13 | Sign in as viewer@lotusretail.test and as agency@example.test. | The Viewer sees the bell and alerts but no suggested fix; the Agency member (no budget access) has no bell. Desert Bloom's Owner sees none of Lotus's alerts. | | |
| 14 | **Spend on a removed line** (system test fix). As Kavya, open the FY plan → **Request a change** → **Budget** → **Edit change**: delete the line *Q3 · Diwali offer · Ads* and add its amount to *Q4 · Republic Day sale · Ads* (Remaining INR 0.00). **Save**. | A warning above the plan: "This change removes Diwali offer · ads · Q3, which has … of spend tagged to it …" (the committed + actual on that line). | | |
| 15 | **Submit change for approval**; as Priya open the Inbox request. Then **Approve**. As Kavya open **Budget & spend** (FY plan). | The request has a second reason "This change removes … spend tagged to it …". After approval: Committed and Actual of the plan are unchanged; **By quarter** and **By channel** each end with a row **Spend on removed lines** (budget 0) and every column adds up exactly to the plan's figures; a note names that spend. **Untagged** lists those entries with the chip **On a removed line**; tag one to another line and it leaves the list, and the removed-lines row shrinks by its amount. | | |

_Sections for the later M03 stories (M03-07 onwards) are added when those stories are built._
