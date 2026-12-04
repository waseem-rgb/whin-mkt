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
| 3.14 | As Rohan (Viewer) open `/checkin/e7e00000-0000-4000-8000-110000000003`. | "Not found" (no check-in permission). | | |
| 3.15 | As Layla (Arabic) open **Ramadan design evening** → **Open check-in app** at 390 wide. | Right to left; all texts in Arabic; the code box stays left to right. | | |
| 3.16 | Audit log (Settings → Audit log). | "Exported check-in roster" each time a device loads the guest list; each check-in with the device name and whether it was made offline; walk-ins with consent purposes; no emails or phone numbers. | | |

---

## Matrix checks (UI stories)

| # | Check | Result | Notes |
| --- | --- | --- | --- |
| M.1 | Events list, event page, public page, ticket page and check-in app at 1440, 834 and 390 wide (phone: lists become cards). | | |
| M.2 | The same in English, العربية (right to left) and हिन्दी. | | |
| M.3 | Light and dark appearance (the QR keeps its white background). | | |

## Sign-off

| | |
| --- | --- |
| Result | Pending / Passed / Failed |
| Notes | |
