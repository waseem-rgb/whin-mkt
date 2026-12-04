# M15 · Loyalty and referrals — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

M15 covers **M15-01** (the loyalty programme: earn rules, points from purchases recorded in WHIN-MKT or from WHIN-Finance invoices when linked — never both — expiry and the balance on the contact), **M15-02** (rewards and tiers: the reward catalogue, codes or Finance credit notes, tiers with benefits, member messages) and **M15-03** (referral codes: a code and link per member, both rewarded on the friend's first paid purchase, fraud checks, the report). Everything is in the **Loyalty & referrals** app (Menu → Automate). Emails go only to the test mailbox (Mailpit); nothing leaves this Mac. Working decisions: WD-205 to WD-212 (`docs/compliance/working-decisions.md`).

## Before you start

You test the main copy at http://localhost:3200. A review copy uses its own ports: **copy B** is http://localhost:3220 (API :4220, folder `whin-mkt-b`, Mailpit http://localhost:8026). Replace 3200 with the copy's port everywhere below.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt` (or the review copy's folder), then `pnpm install`, `pnpm db:reset` and `pnpm start:all`.
2. **Signing in.** The password is `Whin-Mkt-Local-2026`; the 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

3. Sample data (from `pnpm db:reset`; dates are counted from today):
   - **Lotus Rewards** (Lotus Retail; messages from **Lotus Home**): points from purchases recorded in WHIN-MKT; **1 point per ₹100** and **+500 points on the category "Sofas"**; points expire **12 months** after they were earned (warning 30 days before). Tiers **Silver** (from 0) and **Gold** (from 2,000 points in 12 months, × 1.5 points). Every sample customer with a store purchase is a member (25).
   - **Aarav Sharma** and **Meera Joshi** bought sofas (**Gold**). **Ananya Iyer**, **Diya Reddy** and **Pooja Menon** have points from last year that **expire in about two weeks**.
   - Rewards: **₹500 voucher** (1,000 points), **Free cushion set** (2,000, 40 in stock), **10% off your next order** (3,500). Aarav has an unused code **LOY-7HQ2KD9M**; Meera used her cushion set code.
   - Referrals: Aarav → **Rohan Das** (rewarded on Rohan's first purchase), Kabir Singh → **Riya Kapoor** (**flagged**: same device and network as another friend, waiting for review), Aarav → **Neha Agarwal** (signed up, no purchase yet).
   - **مكافآت ديزرت بلوم** (Desert Bloom, Arabic first): 1 point per AED 10, +50 on "Majlis", rolling expiry (12 months without activity), tiers فضي / ذهبي (from 500), two Arabic rewards. Desert Bloom's email is in **sandbox**: its member emails are **blocked** by the Compliance guard (shown on the member).
4. The loyalty worker counts new purchases about **once a minute**. To see a result at once, an Owner or Marketing manager presses **Run now** at the top of the Loyalty page.

## M15-01 · Loyalty programme and points

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Sign in as Priya. Open **Loyalty & referrals**. | The title **Lotus Rewards**, "Points from purchases recorded in WHIN-MKT · since …". Four cards: Members **25** (with how many were active in 90 days), points outstanding, points issued in 30 days, referrals rewarded. Tabs Members, Rewards, Earn rules & tiers, Referrals (1), Settings. | | |
| 1.2 | **Members** tab. | Members with tier, balance, points expiring in 30 days and last activity, highest balance first. Aarav Sharma is **Gold**; Ananya Iyer, Diya Reddy and Pooja Menon show points in **Expiring in 30 days** (orange). Type "pooja" in the search: only Pooja. | | |
| 1.3 | **Earn rules & tiers** tab. Press **New rule**: name "Lamps", kind **By product or category**, Match **Item name contains**, text `lamp`, points 0, multiplier **2**. Save. | "Saved". The rule appears with "Item name contains “lamp” · +0 points, × 2". Saving an amount rule without "For every" or with 0 points shows a message under the field. | | |
| 1.4 | Open **Audience**, create a contact "Test Loyal" with a new email and phone. On its page, look at the **Loyalty** card. | "Not a member of Lotus Rewards." with **Enrol** and a referral code field. | | |
| 1.5 | Record two purchases for this contact. Purchases come from shops and tills through the API, so ask a developer (or use 1.5a) to send: `POST /v1/contacts/<id>/events` with `{"type":"purchase","summary":{"order":"T-1"},"amount":{"amount":"2550.75","currency":"INR"}}` and `{"type":"purchase","summary":{"order":"T-2","item":"Brass lamp"},"amount":{"amount":"1000.00","currency":"INR"}}`. Then on Loyalty press **Run now**. | "Done: 2 purchases …". The contact's Loyalty card shows balance **45** (25 + 10 × 2 for the lamp), tier **Silver**, and a referral code. On the Members tab the person is listed. | | |
| 1.5a | (Alternative to 1.5 for a non-developer) Buy a paid **event ticket** (M14 guide, steps 2.x) with a new address, then press **Run now**. | The ticket buyer becomes a member with 1 point per ₹100 of the ticket price (a VIP ticket ₹1,499 → **14** points). | | |
| 1.6 | Send the same order **T-1** again (same request as 1.5), then **Run now**. | The balance does **not** change (each order earns once). | | |
| 1.7 | Record a refund: `POST /v1/contacts/<id>/events` with `{"type":"purchase_refunded","summary":{"order":"T-2"},"amount":{"amount":"500.00","currency":"INR"}}`, then **Run now**. (For a ticket from 1.5a: refund half of it on the event's **Orders** tab.) | The balance drops by **10** (half of the lamp order's 20). The member's **Points history** shows **Taken back · Refund −10**. The contact's timeline shows "Purchase refunded". | | |
| 1.7a | **Same order number, another customer:** record a purchase with order **T-2** for a *different* contact (same request as 1.5 with their id), then a refund of **T-2** for a third contact who never bought it; **Run now**. | The second contact earns their own points for T-2 (an order number belongs to its contact). The third contact's refund changes **nobody's** balance. | | |
| 1.8 | A purchase in **USD** for the same contact, then **Run now**. | Nothing is added (only the company currency earns, WD-206). | | |
| 1.9 | Open the member (Members tab → the name). | A side panel: balance, tier, points in the tier period, points to the next tier, joined date, referral code and link; **Points history** with each earn (amount and **expires** date about 12 months on), reversal and redemption. | | |
| 1.10 | **Settings** tab: change "Warn members (days before)" to 20 and **Save**. | "Saved". As **Arjun** (Marketer) the Settings tab is read-only ("Only an Owner or Marketing manager can change these settings") and there is no **Run now**. | | |
| 1.11 | **Expiry (needs a developer or patience):** the three members with points expiring in about two weeks get the warning email once the daily run passes. Ask a developer to set `loyalty.programmes.daily_run_on` to yesterday, then press **Run now**. | Mailpit: "Your points expire soon" to Ananya Iyer, Diya Reddy and Pooja Menon (from `rewards@…`, transactional). Their member panel lists the message under **Messages**. When the date passes, a **Expired** line takes the points (first in, first out). | | |
| 1.12 | **WHIN-Finance (never both):** sign in as Layla. In **Settings → Integrations** connect WHIN-Finance in **mock** mode (any key without the word "invalid"). On Loyalty → **Settings** press **Use WHIN-Finance invoices**. | The title line becomes "Points from paid WHIN-Finance invoices · since <now>". From now on a WHIN-MKT purchase recorded for a contact earns **nothing**; a paid Finance invoice for a contact's email (dated today or later) earns on **Run now**; a Finance credit note on such an invoice takes the points back in proportion. Invoices dated before the switch never earn. Press **Use WHIN-MKT purchases** again and add a Finance credit note on that invoice: on **Run now** the points are **still taken back** (credit notes and void invoices count whichever source is active, WD-206). | | |
| 1.13 | Disconnect WHIN-Finance (Settings → Integrations), then open Loyalty. | A warning: WHIN-Finance is the points source but is not connected; no points are added. Press **Use WHIN-MKT purchases** in Settings to go back (a new cut-over time). | | |
| 1.14 | Sign in as Rohan (Viewer). Open Loyalty. | He sees the programme, rules, tiers, rewards and the referral report, but **Members** says names and balances need permission to see contacts; referral names show "Hidden". No buttons change anything. | | |
| 1.15 | Sign in as Sam (Agency). | Loyalty is not in the menu; `/loyalty` says no access (WD-205: the programme is company-wide). | | |
| 1.16 | Open **Settings → Audit log**. | Entries for loyalty rules, tiers, rewards, the programme and points (ids and numbers only, no names or emails). | | |

## M15-02 · Rewards and tiers

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | As Priya, **Rewards** tab. | The three rewards with points, value (₹500.00, ₹1,500.00, "10% off"), stock ("No limit" / "39 of 40 left"), redeemed count and status. | | |
| 2.2 | **New reward**: name "Mug" (English), points **30**, gives **An amount off**, value 250, stock 5, code valid 30 days. Save. | "Saved"; the Mug is listed as **Active**. A value of 0 or a percentage above 100 shows a message. | | |
| 2.3 | Open the test member from 1.5 (balance 35). **Redeem a reward** → Mug → **Redeem a reward**. | "Reward redeemed: LOY-XXXXXXXX". The balance drops by 30; **Rewards** lists the code as **Issued** with its expiry. Mailpit: "Your reward from Lotus Rewards" with the code (transactional — sent even without email consent). The timeline shows "Loyalty reward redeemed". | | |
| 2.4 | Try to redeem the Mug again with too few points. | "The member does not have enough points for this reward." Nothing changes. | | |
| 2.5 | **Rewards** tab → **Check or use a code**: type the code, **Check**. Type an order number and **Mark as used**. Then check it again and try to use it again. | First: the reward and **Issued**. After: "The code is marked as used"; checking again shows **Used**; using it again is refused ("not known, already used or expired"). | | |
| 2.6 | Redeem another reward, then press **Cancel code** next to it in the member panel. | The code becomes **Cancelled** and the points come back (WD-210). A used code has no Cancel, and neither has a code past its date (the API refuses it too: an expired code gives nothing back). | | |
| 2.7 | **Earn rules & tiers** → **New tier** "Platinum" from 5,000 points, × 2, benefits "Private showroom evenings". Save. | "Saved"; three tier cards with member counts. Rewards can be limited to a tier ("Only for tier"): a Gold-only reward is refused for a Silver member ("not available now"). | | |
| 2.8 | Record a big purchase (e.g. ₹2,10,000, see 1.5) for a contact who has **email consent**, then **Run now**. | The member moves to **Gold**: the timeline shows "Loyalty tier changed" and the member's **Messages** show **New tier** — sent if the time is inside India's promotional hours (it is marketing, WD-209), else **Not sent** with the reason. A Gold member's next purchase earns × 1.5. | | |
| 2.9 | Sign in as Layla, switch to **العربية**. Open Loyalty. | Right to left: **مكافآت ديزرت بلوم**, the tiers فضي / ذهبي and Arabic rewards. Redeem the AED 50 voucher for Fatima Al Mansoori: the code is made; her **Messages** show **لم تُرسل** (blocked: sandbox). | | |
| 2.10 | Layla with WHIN-Finance connected and the source on Finance (1.12): redeem the AED 50 voucher for a member with points; then try the 10% reward. | The voucher becomes a **credit note** in Finance (CN-MOCK-…) instead of a code. The percentage reward is refused: "…needs a fixed amount, not a percentage" (WD-210). If Finance does not answer, the reward stays **Waiting for WHIN-Finance**; it then has **Cancel, give points back**, which cancels it and returns the points. | | |

## M15-03 · Referral codes

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As Priya open member **Aarav Sharma**. | His **Referral code** (10 letters and digits) and **Referral link** (the referral page). Press **Make short link**: the link becomes a short `/l/…` link (also listed in Website → Links with medium "referral"). Pressing it again keeps the same link. | | |
| 3.2 | In a private window open the referral page (`/ref/<Aarav's code>`). | A page without the app: "Lotus Home", "You're invited to Lotus Rewards", 250 points after the first purchase, a form (first name, last name, email, optional mobile) and an **unticked** offers box with the country pack's words. **Aarav's name is not on the page.** `/ref/AAAAAAAAAA` says the link is not valid. | | |
| 3.3 | Fill in a new name and email and press **Join** (wait 3 seconds after opening the page). | "Thank you. Your points arrive after your first purchase." In the app the new contact exists **without any consent** (the box was not ticked). **Referrals** tab: the friend with **Waiting for first purchase**. | | |
| 3.4 | Join again from the referral page with **Aarav's own email**. | The same thank-you (nothing is learnt), but no referral is made; the audit log has a **refuse** entry. | | |
| 3.5 | Record a purchase for the friend from 3.3 (see 1.5), **Run now**. | The referral becomes **Rewarded**: Aarav gets **+500**, the friend **+250** (and their purchase points). Both get "Thanks for your referral" in Mailpit. A second purchase by the friend rewards nothing more. | | |
| 3.6 | **Referrals** tab. | Cards: signed up (with flagged), bought (with conversion %), referrals rewarded, the **first purchases of rewarded friends** in INR; top referrers; the list with checks. Riya Kapoor is **Flagged** ("Same device as another friend · Same network as another friend"). | | |
| 3.7 | As Arjun (Marketer): no **Approve** / **Reject** buttons. As Priya: **Approve and reward** on Riya. | Riya becomes **Rewarded**; Kabir Singh gets +500 and Riya +250. Rejecting another flagged referral marks it **Rejected** with no points. | | |
| 3.8 | Same device: from the same browser, join twice through one member's page with two new emails; record a purchase for each; **Run now**. | The first is rewarded; the second is **Flagged** (same device) and waits for review. | | |
| 3.9 | Refund the first friend's purchase in full within 14 days (see 1.7), **Run now**. | The referral becomes **Reversed (refunded)**; both rewards are taken back (WD-208). | | |
| 3.10 | **Staff referral**: open a new contact with no purchases; on its **Loyalty** card type a member's code in "Referred by code" and press **Record referral**. Try the same with a contact who already bought. | First: "Referral recorded…" and the Referrals tab lists it (via staff). Second: "This person cannot be referred…". | | |
| 3.11 | As Rohan (Viewer) open the Referrals tab. | The totals and statuses; names show "Hidden"; no first-purchase amounts if he cannot see money (he can: Viewer has budget view). | | |
| 3.12 | As Layla in Arabic open `/ref/<a Desert Bloom member's code>`. | The page is in Arabic, right to left, with the Desert Bloom brand and the Arabic programme name. | | |

## Screens

Screenshots (EN Lotus, AR Desert Bloom; 1440 and 390): `~/Projects/whinora-marketing/screens/m15/` — members, member panel, rewards, earn rules & tiers, referrals, the contact card and the referral page.
