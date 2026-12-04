# M14 · Events and webinars — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

Wave 1 covers **M14-01** (events and registration: in person, online and hybrid; a registration form with consent; capacity and waitlist; calendar invites) and **M14-03** (a QR ticket on the confirmation; a check-in app that works offline; walk-ins; live attendance). Everything is in the **Events** app (Menu → Automate → Events). Emails go only to the test mailbox (Mailpit); nothing leaves this Mac.

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. A review copy uses its own ports: **copy B** is http://localhost:3220 (API :4220, folder `whin-mkt-b`). Replace 3200 with the copy's port everywhere below.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt` (or the review copy's folder), then `pnpm install`, `pnpm db:reset` and `pnpm start:all`.
2. **Test mailbox (Mailpit):** http://localhost:8026. It holds the sign-in codes and every event email.
3. **Signing in.** The password is `Whin-Mkt-Local-2026`. The 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. Sample data (from `pnpm db:reset`; dates are counted from today):
   - **Diwali showroom evening** (Lotus Home, in person, in 3 days 18:00–21:00 India time, Bandra showroom, tied to the **Diwali offer** campaign): capacity **30**, **full** with **30** confirmed and **3** on the waitlist. Arjun is on its check-in staff.
   - **Webinar: making the most of small spaces** (Lotus Home, online, in 14 days): **8** confirmed. The join link is `https://meet.lotus-home.example/small-spaces` (a made-up address).
   - **Small spaces design day** (Lotus Home, **hybrid**, started an hour ago): 12 in person (**5 checked in**), **1 walk-in** (checked in) and 5 online. Arjun is on its check-in staff.
   - **Ramadan design evening** (Desert Bloom, in person, Arabic and English, in 10 days, capacity 40): **6** confirmed. Layla is on its check-in staff. Desert Bloom's email is in **sandbox**, so its event emails are **blocked by the Compliance guard** (shown on each registration).
   - **M14-02 tickets:** the Diwali evening sells two tickets: **VIP preview** (paid, INR 1,499.00 including 18% GST, 10 places) and **Showroom entry** (free). Promo code **DIWALI10** (10% off VIP, 2 of 20 used). Seven guests paid by the test gateway (two with the promo: INR 1,349.10); one of them, **Ritika Sood**, was refunded in full and her place cancelled. Lotus Retail's receipts carry the GSTIN `27AAACL1234F1Z5`.
   - **M14-04 follow-up:** **Webinar: festive lighting** (online) ended two days ago with a recording and a survey link. Aditi Kaur, Bhavesh Patel and Chitra Sen came; Deepak Nanda, Ekta Sharma and Faisal Ahmed are no-shows. The thank-you / missed-you emails went out, and the live journey **Webinar thank-you** (starts when someone came to this webinar) has the three who came.
   - The sample registrants are made-up people at `@lotus-guests.example` and `@desert-guests.example`.

## M14-01 · Events and registration

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Sign in as Priya. Open **Events**. | Four cards at the top: upcoming events (30 days), registrations, people on waitlists, and the check-in rate of the last event. The list shows the three Lotus Home events (not Desert Bloom's) with type, start, registration state (**Waitlist only** for Diwali), places taken (**30 of 30**), waitlist and check-ins. | | |
| 1.2 | Press **New event**. Choose Lotus Home, name it "Test workshop", type **In person**, a start tomorrow 11:00 and an end 13:00. Press **Create draft**. | The event opens as a **Draft**. The help text names the time zone. Leaving the start empty, or an end before the start, shows a message under the field. | | |
| 1.3 | On **Details**: set Venue "Lotus Home showroom", Capacity **2**, tick **Waitlist when full**, tick the **WhatsApp** consent box, add a Hindi title. Press **Save changes**. Then **Publish** and confirm. | "Event saved", then "Event published". The state becomes **Open**. **Open event page** appears. Unticking "Ask for a phone number" while WhatsApp is ticked is refused (WhatsApp consent needs the phone). | | |
| 1.4 | Press **Open event page**. | A page without the app around it: brand, title, when (with the time zone), where, "2 left", the description and the form. The consent boxes are **not ticked**; each shows the country pack's words and the privacy notice link. Switch to हिन्दी with the language links: the page and the form are in Hindi. | | |
| 1.5 | Fill in first name, a new email (e.g. `you1@example.test`), tick the email box and press **Register** at once (in under 3 seconds). | "That was very quick. Please check your answers and send again." (too fast). Wait a few seconds and press again: "You are registered. Opening your ticket…", then your **ticket page**. | | |
| 1.6 | Look at the ticket page, then Mailpit. | Ticket page: "Your place is confirmed", the QR code with the code letters under it, **Add to your calendar** (Google, Outlook, .ics) and **I can't come**. Mailpit: "Your registration: Test workshop" from `events@…` with the QR inside the email and an **invite.ics** attachment (open it: one event at the right moment). The contact now exists in Audience with email consent from the event form. | | |
| 1.7 | Register a second new address, then a third. | The second gets the last place (2 of 2; the state turns **Waitlist only**). The page now says the event is full and the button says **Join the waitlist**. The third gets "You are on the waitlist" (email in Mailpit; no QR). | | |
| 1.8 | Register again with the first address; then register with an address the company already has (e.g. a contact from Audience). | Both: **Please check your email**. The first gets its ticket link again (no second place). The known address (WD-89) gets "Confirm your registration…": open its link and press **Confirm** to get the place (or the waitlist) and the ticket. | | |
| 1.9 | On the first person's ticket page press **I can't come** and confirm. | The page says "Registration cancelled". Mailpit: a cancellation email with a calendar **cancel** (invite.ics, METHOD:CANCEL), and the waitlisted person gets "A place opened up" with their ticket. In the app the event's **Registrations** tab shows the person **Moved up**. | | |
| 1.10 | Back in the app, open **Webinar: small spaces** → **Details**. Change the start by one hour and save. | "Event saved". Every registrant gets an "updated" email with a new invite (same invite id, higher sequence: calendars move the event instead of adding one). **Registrations** shows the last email of each. | | |
| 1.11 | Open the Webinar's public page (Open event page). | "Online (you get the link once registered)"; **the join link is not on the page** (view the page source: it is not there either). Register (and confirm) as a new address: the ticket page shows **Join the event** with the link; no QR. | | |
| 1.12 | Open the **Test workshop** event → **Cancel event** (type its name to confirm). | All its registrations are cancelled; each person gets an "event cancelled" email with a calendar cancel. The public page says Cancelled and takes no registrations. | | |
| 1.13 | Open **Campaigns → Calendar** (month view). | The events appear on their start day with their time; clicking one opens the event. | | |
| 1.14 | Sign in as Layla (Desert Bloom), switch to **العربية**. Open **Events** → **Ramadan design evening** → **Registrations**. | Right to left. Six registrations; their last email shows **Blocked by the Compliance guard** (sandbox). Open the event page: Arabic first, with English as the other language. | | |
| 1.15 | Sign in as Rohan (Viewer). Open Events and the Diwali event. | He sees the list, the live numbers and the details read-only (no New event, Publish, Cancel or Save; the join link shows "Set (hidden)" on the Webinar). No **Registrations** tab (names need contacts access). | | |
| 1.16 | Sign in as Sam (Agency). | Only Lotus Home events. Opening a Desert Bloom event's address (e.g. `/events/e7e00000-0000-4000-8000-210000000001`) shows "not found". | | |
| 1.17 | Open a contact who registered (Audience → the contact → Timeline). | "Registered for an event" (and "Checked in at an event" after M14-03 steps). The audit log has the event's create, publish, update and the registrations, with ids only (no emails). | | |

## M14-03 · QR check-in

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Sign in as Priya. Open **Small spaces design day** → **Live**. | Places taken, **Checked in 6 of 13** (5 + the walk-in), Waitlist, **Walk-ins 1**, the latest check-ins with short names (first name and last initial), arrivals per 15 minutes. The numbers refresh by themselves every few seconds. | | |
| 3.2 | **Check-in staff** tab: tick Kavya too and **Save staff**. | "Check-in staff saved". Only Owner and Marketing manager can choose staff. | | |
| 3.3 | Sign in as Arjun on a phone-sized window (the browser's device mode at 390 wide). Open the design day → **Open check-in app**. | A full-screen page without the app menu: brand, title, **Online**, "6 of 13 arrived", "0 waiting to send", the ticket code box, **Scan with camera**, **Walk-in**, **Refresh guest list**, and "This device keeps 13 tickets: short names and codes only". | | |
| 3.4 | Register a new address for the design day (choose **In person**) as in 1.5 and keep the ticket page open. In the check-in app type the code under the QR (spaces are fine) and press **Check in**. | A green box **Welcome, <name>**. The count goes up by one. On the ticket page (reload) "You are checked in". | | |
| 3.5 | Check the same code again. | An amber box **<name> is already checked in** with the time. | | |
| 3.6 | Type `hello` and Check in; then a code from another event. | "Not a ticket code"; "Ticket not on the list". | | |
| 3.7 | **Offline:** in the browser's developer tools set the network to **Offline** (or turn Wi-Fi off). Reload the check-in page. | The app still opens (from the device), shows **Offline** and "No connection — keep scanning…". | | |
| 3.8 | Register a second person first (online, in another tab), then set the check-in app's tab **Offline** and check their code in (the app keeps the guest list it had: press **Refresh guest list** before going offline). | Green **Welcome** at once; "**1** waiting to send". Walk-in is greyed out (needs a connection). | | |
| 3.9 | Go back online. | Within seconds "0 waiting to send"; the Live tab on the event shows the check-in with the scan time. | | |
| 3.10 | **Two devices:** open the check-in app in a second browser (or a private window, signed in as Kavya). Put the first one offline; in it check in a third person. In the second (online) check in the **same** code. Then put the first one online. | The second device says **Welcome**. When the first one sends its scan it lists under **Checked in on another device first**: "<name> was already checked in at <time> (device-…)". The guest counts once. | | |
| 3.11 | Press **Walk-in**. Enter a first name and an email `walkin1@example.test`, leave the consent box unticked, press **Register and check in**. | "Welcome, <name>" — the walk-in is registered and checked in. **Walk-ins** goes up. The contact exists in Audience with no consent recorded; with the box ticked, the ledger shows the consent with source "manual". | | |
| 3.12 | As Arjun open the **Diwali** check-in app (he is staff there) and add a walk-in. | Refused: "The event is full. A manager can let this guest in above capacity." As Kavya (manager) the same form shows **Let them in above capacity**; with it ticked the walk-in is added and marked **Above capacity**. | | |
| 3.13 | As Arjun open the check-in app of an event where he is **not** staff (e.g. the Webinar: `/checkin/e7e00000-0000-4000-8000-110000000002`). | "Check-in problem: You are not on the check-in staff of this event." No guest list is kept. | | |
| 3.13a | As Kavya take Arjun **off** the design day's check-in staff (Check-in staff tab, **Save staff**). As Arjun reload his open check-in app of the design day; then set the tab **Offline** and reload again. | "Check-in problem: You are not on the check-in staff of this event." The guest list is gone from the device: offline it shows no names and no "This device keeps … tickets". Put Arjun back on the staff afterwards. | | |
| 3.13b | As Arjun open the design day's check-in app (the list loads), then **Sign out** from the app menu on another tab. Sign back in as someone else on the same browser, go offline and open `/checkin/<design day id>`. | No guest list from Arjun's session is shown (sign-out clears every kept list on the device; switching company does too). A kept list is also forgotten 24 hours after its event ended. | | |
| 3.14 | As Rohan (Viewer) open `/checkin/e7e00000-0000-4000-8000-110000000003`. | "Not found" (no check-in permission). | | |
| 3.15 | As Layla (Arabic) open **Ramadan design evening** → **Open check-in app** at 390 wide. | Right to left; all texts in Arabic; the code box stays left to right. | | |
| 3.16 | Audit log (Settings → Audit log). | "Exported check-in roster" each time a device loads the guest list; each check-in with the device name and whether it was made offline; walk-ins with consent purposes; no emails or phone numbers. | | |

---

## M14-02 · Tickets and payments

No real payment provider and no real cards are used: payments go through the **test gateway** page that WHIN-MKT serves itself (or the WHIN-Finance mock when Finance is linked).

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | As Kavya open Events → **Diwali showroom evening** → **Tickets**. | Two ticket types: **VIP preview** INR 1,499.00 (6 of 10 taken, On sale) and **Showroom entry** Free. The line "Prices include GST at 18%." Promo codes: **DIWALI10** 10%, used 2 of 20. A **Receipts** card with Lotus Retail, payments through "Payment gateway connector (local mock)" and the GSTIN. | | |
| 2.2 | **Add ticket type**: name "Family pass", Paid, price `2499`, 4 places, **Save**. Then try a price of `12.345` and `-5`. | Saved; it appears in the list. The bad prices are refused under the price field. A ticket with places above the event's own capacity is refused. | | |
| 2.3 | Open **VIP preview** → change the price. | The price and kind are locked ("Tickets of this type were sold…"); the name and places can still change. | | |
| 2.4 | **Add promo code** `TEST5`, Fixed amount 50, only for Family pass, **Save**. Try the code `DIWALI10` again. | Saved. The duplicate code is refused ("already used for this event"). | | |
| 2.5 | Open the **Orders** tab. | 7 orders. Totals: paid INR 10,193.20, refunded INR 1,499.00, **net INR 8,694.20**. Ritika Sood's order is **Refunded**. | | |
| 2.6 | Sign in as **Arjun** (Marketer) and open the same Orders tab; then as **Rohan** (Viewer). | Arjun sees the orders **and the revenue totals** (Marketers have budget access), but no **Refund** button ("Refunds can be made by owners and marketing managers."). On the Tickets tab his **Receipts** card shows no tax registration or address (only owners and marketing managers see and change them). Rohan does not get the Orders tab. | | |
| 2.7 | Open the Diwali public page (event page → **Open public page**) in a private window. | The form shows **Choose your ticket** with VIP preview (with its price) and Showroom entry (Free); a ticket whose places are taken is greyed with **Sold out**. The event itself is full, so registering puts you on the waitlist (no payment yet). | | |
| 2.8 | Use the **Webinar: making the most of small spaces** for a full paid run: as Kavya add a Paid ticket "Webinar pass" INR 499 and a promo `WEB20` 20%. Open its public page, choose Webinar pass, type `web20` as promo, fill in a new address `paid1@example.test`, tick nothing, **Register**. Confirm the address from Mailpit if asked. | You go to the **Test payment gateway** page: INR 399.20, "no card is asked for and no real money moves". The ticket page says **Pay to confirm your place** with "held until <time>" (15 minutes). | | |
| 2.9 | On the gateway page press **Decline**. | Back on the ticket page: "The last payment did not go through. Nothing was charged." **Pay now** is still there; Mailpit has "Payment not completed". | | |
| 2.10 | **Pay now** → **Pay**. | The ticket page shows **Confirmed**, the Payment card (INR 399.20, receipt number) and **Download the receipt (PDF)**. Mailpit: the confirmation with the calendar invite, and **Payment receipt** with a PDF attached, showing the GST part inside the price (INR 60.89) and the GSTIN. The person cannot cancel the paid ticket themselves. | | |
| 2.11 | Back as Kavya: **Orders** → that order → **Refund** → leave the amount empty (full), reason "Test", **Refund**. | "Refunded in full. The ticket was cancelled." The registration is **Cancelled** (refunded), the seat is free and a waitlisted person moves up (if any). Mailpit: "Refund". The audit log has the refund with the amount and reason. | | |
| 2.12 | Register again (a new address), pay, then refund only `100`. | "Part of the payment was refunded." The order is **Partly refunded**; the ticket stays valid. A refund above what is left is refused. | | |
| 2.13 | Register a paid place and do **not** pay. Wait 15 minutes (the system checks every 15 seconds). | The order is **Expired**, the place is free again and Mailpit has "Time to pay ran out". | | |
| 2.14 | **Linked mode (WHIN-Finance mock):** as Layla (Desert Bloom), Settings → Integrations → WHIN-Finance: Mode **Mock**, address `http://localhost:4000`, key `whk_test_demo_1234`, **Save**, **Test**. On **Ramadan design evening** → Tickets add a Paid ticket AED 105. | The Tickets tab says payments go through **WHIN-Finance payment links**; tax line "Prices include VAT at 5%". | | |
| 2.15 | Register on its public page and pay on the **WHIN-Finance payment link (test)** page. Then refund it as Layla. | The page shows the invoice number after paying; the order lists the Finance invoice. The refund goes back through Finance (a credit note). (Desert Bloom's email is in sandbox, so the receipt email is blocked by the Compliance guard — shown on the registration.) Disconnect Finance afterwards. | | |
| 2.15a | **Free with a promo code:** on the Webinar (Paid ticket "Webinar pass" from 2.8) add a promo `FREE100`, Percent 100, max uses 1. Register a new address with code `free100`. | No payment page: you go straight to **Confirmed** with the QR. Mailpit has the normal confirmation (with the calendar invite) and **no** receipt. Orders: no order for this person. Promo codes: FREE100 used 1 of 1; a second person typing it is refused ("used up"). | | |
| 2.15b | **Cancelled event, partly refunded:** register and pay on a test event with a paid ticket, refund `100` as in 2.12, then **Cancel event**. Wait up to 30 seconds and reload Orders. | The order shows **Refunded** for the whole amount (the 100 plus what was left), and Mailpit has a second "Refund" email. | | |
| 2.16 | Arabic: as Layla at 390 wide, open the Tickets and Orders tabs and the test payment page. | Right to left, all texts in Arabic, amounts in digits left to right. | | |

---

## M14-04 · Event follow-ups

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As Kavya open **Webinar: festive lighting** → **Follow-up**. | The recording and survey links; "Followed up" with the date: **3 came, 3 did not come**. A note that the email counts as **marketing** (it has a survey link). | | |
| 4.2 | Open **Registrations**. | Aditi Kaur, Bhavesh Patel and Chitra Sen are attended; Deepak Nanda, Ekta Sharma and Faisal Ahmed have **No-show**. | | |
| 4.3 | In Mailpit search "festive". | Thank-you emails ("Thank you for coming", with the recording and the survey) to those who came, "Sorry we missed you" (recording) to the no-shows, each in the guest's language with an unsubscribe link. | | |
| 4.4 | Open **Audience** → Aditi Kaur → timeline and score; then Deepak Nanda. | Aditi: "Came to Webinar: festive lighting" and the score's **came to an event (+15)**. Deepak: "Did not come" with **−5**. | | |
| 4.5 | Journeys → **Webinar thank-you**. | Trigger "Came to an event: Webinar: festive lighting"; 3 people enrolled and completed. In the journey editor the trigger list has **Registered for an event, Joined a waitlist, Cancelled a registration, Came to an event, Did not come**, with an event picker (any event or one event). | | |
| 4.6 | On **Webinar: making the most of small spaces** → Follow-up: set the recording link `https://video.lotus-home.example/small-spaces` and clear the survey, **Save**. Try `http://…` or a non-link. | Saved; the note says the email is a **service email** that goes to everyone who registered. Bad links are refused. On an in-person event the recording field is refused ("online and hybrid events only"). | | |
| 4.7 | **Follow up now** on an event that has not ended. | Greyed: "Available once the event has ended." | | |
| 4.8 | **Small spaces design day** ends 4 hours after `pnpm db:reset`. Before it ends, on Registrations mark two **online** guests **Mark as attended** (and undo one). After it ends, wait an hour (or press **Follow up now**). | The 5 checked-in guests, the walk-in and the marked online guest count as came; the rest become **No-show**. Emails go only inside the allowed hours of the event's time zone (India: not at night). Timelines, scores and journeys update as in 4.4–4.5. After the follow-up, **Mark as attended** on a no-show still works: the first change shows on the person's timeline and score at once; changing the same guest again only changes the mark (no second timeline entry, no new journey). A guest scanned offline whose scan reaches the server after the follow-up is no longer a no-show. | | |
| 4.8a | On an ended event with a **survey link** and follow-up emails on, press **Follow up now** at night (outside 10:00–21:00 India time) — or set the computer clock / use an event whose time zone is at night. | The toast says "Followed up: … N emails wait for the promotional window and go out when it opens." No thank-you / missed-you email in Mailpit yet; they arrive once the window opens (the system checks every 15 seconds). | | |
| 4.9 | As Arjun open Follow-up; as Rohan too. | Arjun can save links and mark attendance; Rohan sees read-only. | | |
| 4.10 | Settings → Audit log. | Entries for the follow-up settings change, each attendance mark, and the follow-up run (with its counts). | | |

---

## Matrix checks (UI stories)

| # | Check | Result | Notes |
| --- | --- | --- | --- |
| M.1 | Events list, event page (incl. Tickets, Orders, Follow-up), public page, ticket page, test payment pages and check-in app at 1440, 834 and 390 wide (phone: lists become cards). | | |
| M.2 | The same in English, العربية (right to left) and हिन्दी. | | |
| M.3 | Light and dark appearance (the QR keeps its white background). | | |

## Sign-off

| | |
| --- | --- |
| Result | Pending / Passed / Failed |
| Notes | |
