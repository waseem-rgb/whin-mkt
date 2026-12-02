# M06 · Email marketing — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. (A review copy uses its own ports: copy B is http://localhost:3220 with its API on :4220; copy C is http://localhost:3230 with its API on :4230.) Nothing in this module contacts a real email provider or a real domain's DNS: every sample domain ends in `.example`, and a **mock DNS** on this computer answers for them.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm install`, `pnpm db:reset` (ends with "Database whinmkt is fresh: …") and `pnpm start:all`.
2. **Test mailbox (Mailpit):** http://localhost:8026, for the main copy and the review copies alike. Every email WHIN-MKT sends on this computer lands there (sign-in codes and the test emails of this module). Mailpit is **shared by every copy**, so other copies' sign-in codes and test emails appear there too: search by the recipient's address to find yours.
3. **Signing in.** Password `Whin-Mkt-Local-2026`; the 6-digit code is in Mailpit. Use a private window for a second person.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam Agency | `agency@example.test` | Agency (Lotus Home and Desert Bloom brands only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. To change the language: avatar (top right) → **Language**. Phone width: make the window about 390 px wide.
5. Sample set-ups (from `pnpm db:reset`):
   - **Lotus Home**: the mock provider, domain `mail.lotus-home.example` **verified** 5 days ago (warm-up day 6), sandbox off.
   - **Lotus Kids**: the mock provider, domain `mail.lotus-kids.example` **not verified** (nothing published yet), sandbox on.
   - **Desert Bloom**: an SMTP-type set-up in mock mode, domain `mail.desert-bloom.example` with SPF and DKIM published but **DMARC missing**, sandbox on.
   - Sample contacts: `aarav.sharma@example.in` has email consent; `kabir.singh@example.in` has none.
6. Write `Pass` or `Fail` (with what you saw) for each step.

## M06-06 · Third-party email providers (bring your own)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as Priya. Open **Settings → Channels**. | A brand switch (Lotus Home, Lotus Kids). Lotus Home is shown: **Email provider** card with "Mock provider (this computer)", status **Connected**, mode "Mock (test mailbox)", limits "10 per second · 10,000 per day", today's limit "1,500 (warm-up)", IP "Shared", Sandbox "Off", and an **event address** ending in `/v1/email/webhooks/…` with a copy button. | | |
| 2 | Click **Test**. | A line under the facts: "The mock provider is ready. Emails go to the test mailbox on this computer." The audit log (Settings → Audit log) has a "check" entry for the email provider. | | |
| 3 | Click **Send a test email**. | "Test email sent to owner@lotusretail.test. Open the test mailbox to see it." with a link **Open the test mailbox**. In Mailpit, a message from `…@mail.lotus-home.example` to Priya. | | |
| 4 | Click **Edit**. Change **Provider** to **SendGrid** and **Mode** to **Live**. Look at the form, do not save yet. | The form now asks for an **API key** and the **Event webhook verification key**; a note says the keys are kept encrypted and never shown again. | | |
| 5 | Type any text as API key, e.g. `SG.fake-key-for-testing-1234`, and click **Save**. | "Email provider saved for Lotus Home." The card shows SendGrid, mode Live, key "•••• 1234" (only the last 4), status **Not tested**, with "Live tests are switched off on this computer, so the keys were not tried." No request leaves the computer. | | |
| 6 | Click **Edit** again. | The API key box is empty with "Leave empty to keep the saved key ending in 1234." | | |
| 7 | Set the provider back to **Mock provider (this computer)**, mode **Mock**, save. Then **Edit** → change **IP address** to **Dedicated** and save. | Saved; IP shows "Dedicated" (for the mock it is informational). Try the same with **Brevo** live: the form says "This provider does not offer a dedicated IP here." and saving with Dedicated is refused. Put Lotus Home back to Mock, shared IP. | | |
| 8 | On Lotus Home, click **Simulate an event**. Choose **Hard bounce**, address `kabir.singh@example.in`, **Send event**. | "Event received: …". **Recent provider events** lists the hard bounce, outcome **Suppressed**. | | |
| 9 | Open **Simulate an event** again: **Spam complaint** for `aarav.sharma@example.in`. Then open **Contacts → Aarav Sharma → Consent**. | The event shows **Suppressed**. Aarav's email consent is now **Objected**, source "Email provider (bounce, complaint or unsubscribe)". | | |
| 10 | Back in Channels, in **Check a send** type `aarav.sharma@example.in`, type Promotional, click **Check**. | "Would not be sent:" with "The address is on the suppression list (bounced, complained or unsubscribed)." | | |
| 11 | Simulate **Unsubscribe** for `aarav.sharma@example.in` again. | Outcome **Already suppressed** (the first reason is kept). His email consent **stays Objected** (no Withdrawn entry is added: the spam complaint in step 9 is the stronger state, by design). To see a **Withdrawn** entry, simulate the unsubscribe for an address that has not complained, e.g. `ananya.iyer@example.in`. | | |
| 12 | Replay protection (developer check, optional): in Terminal send the same signed event twice to the event address (format in `docs/integrations/email-providers.md`). | The second time the answer says it was a duplicate; nothing changes. A request with a wrong signature is refused (401). | | |
| 13 | Sign in as Arjun (Marketer). Open **Settings → Channels**. | He sees everything but no **Edit**, **Set up** or **New event secret** buttons; he can use **Check a send** and **Send a test email**. | | |
| 14 | Sign in as Rohan (Viewer). | Read-only: "You can see how each brand sends email. Only Owners and Marketing managers change it." No buttons that change anything; no **Check a send**. | | |
| 15 | Sign in as Sam Agency. | Only **Lotus Home** (Lotus Retail) or **Desert Bloom** is offered; read-only; no keys shown anywhere. | | |
| 16 | Switch to **Arabic**, then **Hindi**. | The page is translated; in Arabic it reads right to left, addresses and DNS values stay left to right. | | |

## M06-01 · Sending domain and deliverability set-up

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, Channels → **Lotus Home**. Look at **Sending domains**. | `mail.lotus-home.example` **Verified**, "Last checked …", a table with SPF (TXT), DKIM (CNAME), Return path (CNAME), DMARC (TXT), each **Found**, each name and value with a copy button. | | |
| 2 | Click the copy button next to the DKIM value. Paste it in any text box. | "Copied." The pasted text is `whin1.dkim.mock-esp.whin-mkt.example`. | | |
| 3 | Look at **Warm-up plan**. | "mail.lotus-home.example · Today is day 6: up to 1,500 emails." The ladder (Day 1: 50 … Day 14: 50,000) marks **Today** on Day 6. The provider card's today's limit is 1,500. | | |
| 4 | Switch to **Lotus Kids**. | A blue **Sandbox** banner: "Only your own team can receive emails from Lotus Kids for now. …". Domain `mail.lotus-kids.example` **Not verified**; every record **Missing**. | | |
| 5 | In **Check a send** type `aarav.sharma@example.in`, click **Check**. | "Would not be sent:" "Sandbox is on: only your team can receive." | | |
| 6 | Type `marketer@lotusretail.test` (a team member), click **Check**. | "Would be sent." | | |
| 7 | Click **Check now** on `mail.lotus-kids.example`. | "mail.lotus-kids.example checked." Records still **Missing**; "Last checked" is now. | | |
| 8 | Click **Add to mock DNS** (stands in for adding the records at your DNS provider), then **Check now**. | Every record **Found**, the domain **Verified**; the warm-up plan says "Today is day 1: up to 50 emails." | | |
| 9 | Click **Edit**, untick **Sandbox: send only to our own team**, save. Check `aarav.sharma@example.in` (if you did M06-06 step 9, use `ananya.iyer@example.in`). | The sandbox banner is gone. "Would be sent." | | |
| 10 | Check `kabir.singh@example.in` (no email consent). | "Would not be sent:" with the country rule's reason (no consent for promotional email) — the same Compliance guard as campaigns. | | |
| 11 | Untick **Warm up this domain**. | "Warm-up switched off."; the ladder disappears and today's limit is the configured per-day limit. Tick it again. | | |
| 12 | **Add domain**: type `not a domain`, then `mail.lotus-kids.example` again. | First: a message under the box that the domain is not valid. Second: it is already in use. Nothing added. | | |
| 13 | Sign in as Layla (Desert Bloom). Open Channels. | "SMTP server" set-up in mock mode; domain `mail.desert-bloom.example` **Not verified**: SPF and DKIM **Found**, **DMARC Missing**. Sandbox banner shown. | | |
| 14 | Edit, untick the sandbox and save. | An orange **Sending blocked** banner: Desert Bloom has no verified domain, so nothing is sent. **Check a send** for any contact says "The sending domain is not verified and the sandbox is off." | | |
| 15 | Click **Add to mock DNS** then **Check now**. | DMARC **Found**, domain **Verified**, the blocked banner is gone. | | |
| 16 | Matrix: Arabic and Hindi, light and dark, widths 1440 / 834 / 390. | DNS tables become cards on a phone; long values wrap and stay left to right; copy buttons still work. | | |

## M06-02 · Drag-and-drop email builder

The seed has two emails built from blocks: **Festive gift guide · email builder (EN)** (Lotus Home, a Draft) and **مجموعة رمضان · منشئ البريد (AR)** (Desert Bloom, a Draft).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as **Arjun** (Lotus Retail). **Content → Templates**, open **Festive gift guide · email builder (EN)**, then **Open in the email builder**. | The builder opens: **Blocks** on one side, **The email** in the middle (heading, text, image, two products side by side in **Columns**, button, divider, social links, and the **Footer** marked **Always included**), the block's settings on the other side, and the **Preview** below with the Lotus Home logo, colours and footer (address and an **Unsubscribe** link). | | |
| 2 | Click **Divider** in **Blocks**. Then drag **Button** from **Blocks** onto the email, between two blocks. | Each new block appears where you put it (after the selected block when clicked); the preview updates after a moment. | | |
| 3 | Select the new button. Change **Button text** to `Book a visit`, set **Link** to **A web address (https)** and type `http://lotus-home.example`. | The card shows **Fix** and the field says to use a full https:// link; **Content checks** list the problem. Change it to `https://lotus-home.example/visit`: the problem goes away. | | |
| 4 | Pick a pale **Button colour** (e.g. `#ffffff`) and a pale text colour (`#eeeeee`). | A **warning** says the button text is hard to read (contrast below 4.5:1). Click **Use the brand colour** twice: the warning goes. | | |
| 5 | Select the first **Text** block. Select a word in **Text**, click **Bold**, then **Link**; add a line starting with `- `. | The markup appears (`**word**`, `[word]({{store_link}})`, `- `); the preview shows bold, a link and a bullet list. Type `<script>alert(1)</script>` in the text: the preview shows it as plain characters and nothing pops up. | | |
| 6 | Use the up and down arrows on a block, and drag a block by its handle to another place. Then click **Undo**. | The order changes in the email and the preview; **Undo** puts back the last change. | | |
| 7 | Select an **Image** block and clear **Alt text**. | **Fix**: alt text is required. Pick another picture under **Asset library** (only Lotus Home's pictures are offered): the alt text fills in from the picture. | | |
| 8 | Select the **Footer**. | There is no remove button; the help says the footer comes from the brand kit and always keeps the unsubscribe link and address. Tick **Also add a link to the email preferences page**: the preview shows **Email preferences**. | | |
| 9 | In **Preview** click **Mobile**, then **Dark**. | The email is shown about 375 px wide with the two products one under the other; in **Dark** the background turns dark and the text light. Clicking links in the preview does nothing. | | |
| 10 | Click **Save as template**. | "Saved as version 2"; the status stays **Draft**. **Template page** → **Versions** shows version 2; **Settings → Audit log** shows the update with the changed blocks. In **Content → Asset library** the Diwali banner's **Used in** lists the template. | | |
| 11 | Approve it: submit the template for approval on its page, then as **Kavya** approve it in the Inbox. Back as Arjun, change any block in the builder and save. | A new **Draft** version is saved; the page says the approved version stays in use until the new one is approved. The **Category** cannot be changed any more. | | |
| 12 | **Templates → New template**: Lotus Home, channel **Email**, language **Arabic**, **How to write it: Email builder (blocks)**, a name, **Continue**. | The builder opens with starter blocks in Arabic; the canvas and settings are right to left. Change **Language** to English: the canvas turns left to right. Save: the template opens in the builder. | | |
| 13 | Sign in as **Rohan** (Viewer) and open the festive gift guide's builder (`/content/templates/7e3a0000-0000-4000-8000-100000000005/builder`). | **Read only**: no palette, no Save, settings cannot be changed; the preview and its toggles work. | | |
| 14 | Sign in as **Sam Agency** in Lotus Retail. Open the gift guide in the builder; try **New template** for **Lotus Kids**. | Lotus Home works as for Arjun; Lotus Kids is not offered. | | |
| 15 | Sign in as **Layla** (Desert Bloom), language **Arabic**. Open **مجموعة رمضان · منشئ البريد (AR)** in the builder. | Everything is right to left; in the preview the text is right aligned, the first product sits on the **right**, prices show as `149.00 د.إ.`, and the footer link reads **لإلغاء الاشتراك في رسائل العروض**. Mobile + Dark work as in step 9. Lotus Retail's templates are not visible. | | |
| 16 | Matrix: English, Arabic and Hindi; light and dark app theme; widths 1440 / 834 / 390. | At 390 the blocks, the email and the settings sit one under the other; buttons stay at least 40 px; nothing overlaps. | | |

## M06-03 · Send and schedule email

The seed has, for **Lotus Home**: an approved block email **Winter sale preview email (EN)**, a list **Winter sale early access** (10 customers with email consent), the **Diwali gift guide email** already sent on 8 November (10 recipients: delivered, opened, clicked, one soft bounce, one hard bounce) and **Winter sale preview** scheduled 7 days ahead at 10:00 India time with best-time sending on. Every email of this story lands in Mailpit (http://localhost:8026).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as **Arjun**. **Campaigns** → **Email sends**. | The list shows **Diwali gift guide email** (**Sent**, 10 of 10) and **Winter sale preview** (**Scheduled**, with its date). | | |
| 2 | Open **Diwali gift guide email**. | **The send** facts (approved email, subject, from `offers@mail.lotus-home.example`, audience, time in Asia/Kolkata); **Recipients 10**, **Sent 10**; **What happened next** shows delivered, opened, clicked and bounced counts; the recipients table shows each address with **Sent** and what happened (one **Soft bounce** with 3 tries, one **Bounced**). Filter **Status** works. | | |
| 3 | Open **Campaigns → Diwali offer → Activities**, open the email activity and click **Set up the email send**. | The Diwali send opens (an activity has one send). | | |
| 4 | **Email sends → New email send**. Name `Hand test`, brand **Lotus Home**, approved email **Winter sale preview email (EN)**, sender `offers`, domain **mail.lotus-home.example · verified**, audience **Winter sale early access · list**, offer code `WINTER20`, store link `https://lotus-home.example/winter`. **Save as draft**. | The draft opens. **Who gets it** shows 10 in the audience, how many will receive it, and how many are left out for no consent, suppression, sandbox or no usable address. Only approved emails are offered in **Approved email**. | | |
| 5 | Type `http://lotus-home.example` as store link and save. | Refused: the field asks for a full https:// address. Put the https link back. | | |
| 6 | In **Test send** tick yourself and **Priya**, then **Send the test**. | "Test sent to 2 of 2"; in Mailpit two emails with a subject starting **[TEST]**, the Lotus Home footer with its postal address and an **Unsubscribe** link. In Mailpit's **Text** tab the footer reads "Unsubscribe: http://…" once (it no longer says "Unsubscribe: Unsubscribe:"). | | |
| 7 | **When it goes out** → **At a date and time**: tomorrow, `10:00`, **Asia/Dubai**, tick **Send at the best time for each person**, **Schedule**. | "Send scheduled"; the status is **Scheduled** and **Goes out** shows tomorrow 10:00 (Asia/Dubai). Try a time in the past first: it is refused. | | |
| 8 | Click **Cancel the schedule** and confirm. | Back to **Draft**; nothing was sent. | | |
| 9 | **When it goes out** → **Now** → **Send now** → confirm. Wait about 10 seconds (the page refreshes itself). | Status **Sending**, then **Sent**; **Sent** equals **Will receive it**; anyone left out shows **Not sent** with the reason (for example **On the suppression list**). In Mailpit each email has the headers `List-Unsubscribe` (an address ending `/eu/…`) and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (Mailpit → the email → **Headers**). **Settings → Audit log** shows the schedule and the start. | | |
| 10 | Sign in as **Priya**, open **Brands → Lotus Home → Brand kit**, clear the footer's postal address and save. As Arjun, make a new draft for Lotus Home and click **Send now** (or **Send the test**). | Refused: "The brand kit footer has no postal address". Put the address back. | | |
| 11 | **Content → Templates**, open **Festive gift guide · email builder (EN)** in the builder and click **Send a test to me**. | A toast says the test was sent; in Mailpit an email to Arjun with **[TEST]** in the subject. With unsaved changes the button is disabled. | | |
| 12 | Try to send a template that is not approved: open **Republic Day sale email** (awaiting approval) — it is not offered in **Approved email**. | Only approved versions can be picked; a send is never made from an unapproved version. | | |
| 13 | Sign in as **Rohan** (Viewer). Open **Email sends** and the Diwali send. | He can read everything; there is no **New email send**, no test, no schedule, no cancel. Addresses are shown in full only if his role can see contacts; otherwise partly hidden with a note. | | |
| 14 | Sign in as **Sam Agency**. Open **Email sends**. | Only Lotus Home sends; Lotus Kids is never offered. | | |
| 15 | Switch the language to **Arabic**, then **Hindi**; make the window 390 px wide. | The pages are translated; in Arabic they read right to left; at 390 px the cards sit one under the other. | | |
| 16 | Optional — a send waits for its campaign. The seed has no campaign send that is still scheduled or sending, so this needs one you made: add an email activity to a Running campaign, set up its send and schedule it for later; then pause the campaign and open the send; then resume the campaign. | While the campaign is paused the send shows an orange **Waiting for the campaign** banner and nothing goes out (people already queued stay **Waiting**, never failed); after resuming the banner is gone and sending continues. Translated in Arabic and Hindi. (Also covered by the automated test `sends.test.ts` › MF-1.) | | |

## M06-04 · Bounces, complaints and unsubscribes

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as **Priya**. **Settings → Channels → Open the suppression list**. | Counts by reason (hard bounce 2, repeated soft bounces 1, spam complaint 1, unsubscribed 1, added by hand 1, plus any from your tests) and the list: `yash.malhotra@example.in` and `old.mailbox@example.in` (**Hard bounce**), `always.full@example.in` (**Repeated soft bounces**), `not.interested@example.in` (**Spam complaint**), `moved.away@example.in` (**Unsubscribed**, from the unsubscribe link), `competitor.watch@example.in` (**Added by hand**, with a note). | | |
| 2 | Search `yash`; filter **Reason → Hard bounce**; **Brand → Lotus Home**; **State → All**. | The list narrows each time. `yash.malhotra@example.in` links to the contact, whose timeline shows **Added to the email suppression list**. | | |
| 3 | **Add an address**: `hand.test@example.in`, every brand, a note. Add it again. | Added (audit log entry). The second time: "already on the suppression list". | | |
| 4 | On `hand.test@example.in` open the row menu → **Lift**. Try with the reason `ok`. Then type `Asked to hear from us again by phone` and **Lift**. | Lift stays disabled until the reason has 5 characters; then the row moves to **Lifted** with who and when (**State → Lifted**). The audit log has a **lift** entry with the reason. | | |
| 5 | **Lift** `not.interested@example.in` (a complaint). | An extra box must be ticked ("I confirm they asked to receive email again") before **Lift** works. The note says lifting does not give consent back. | | |
| 6 | **Export CSV**. Open the file in a spreadsheet. | The rows match the filters; a value starting with `=` shows as text (no formula runs). The audit log shows the export. | | |
| 7 | Sign in as **Arjun** (Marketer). Open the suppression list. | He can read and add; there is no **Lift**. | | |
| 8 | Sign in as **Rohan** (Viewer). Open the suppression list. | Read only; addresses are partly hidden and there is no search if the role cannot see contacts; no export, add or lift. | | |
| 9 | Sign in as **Sam Agency**. | Only Lotus Home suppressions (and the brand must be chosen when adding). | | |
| 10 | One-click unsubscribe: in Mailpit open an email from step 9 of M06-03, click its **Unsubscribe** link. | A page with the Lotus Home name and the partly hidden address asks you to confirm; nothing changes before you press **Unsubscribe**. After pressing: "Done…". The address is now **Unsubscribed** on the suppression list, and the contact's email consent shows **withdrawn** (source: unsubscribe link in an email). | | |
| 11 | In **Terminal**: `curl -i -X POST -d 'List-Unsubscribe=One-Click' '<the /eu/… address from the email's List-Unsubscribe header>'` for another recipient. | `HTTP/1.1 200`; that address is suppressed at once (this is what Gmail or Outlook do with the one-click button). A changed or made-up address answers 404. | | |
| 12 | Bounces and complaints come from the provider's reports. **Settings → Channels → Lotus Home → Simulate an event**: choose the soft bounce event for a recipient of your send from M06-03 step 9 and send it; open the send's recipients. Repeat it twice more for the same address. Then simulate a **Hard bounce** and a **Spam complaint** for two other recipients. | After the first soft bounce the recipient shows **Waiting** with "Soft bounce: tried again later" (tried again after 15 minutes, then 60; at most 3 tries; only while the email was first sent less than 24 hours ago — an older email's bounce is only recorded). After the 3rd soft bounce in 30 days the address is suppressed (**Repeated soft bounces**) and the recipient shows **Bounced** (not Waiting); if a retry was still waiting, once its time comes the recipient stays **Sent** with "Sent; its retry after a soft bounce was cancelled · On the suppression list" (only the retry is cancelled, the report's **Sent** does not drop). A hard bounce or complaint suppresses at once and shows on the contact's timeline and in the audit log. | | |
| 13 | Arabic and Hindi; 390 px. | Translated; Arabic right to left; the filters and table fit at 390 px. | | |

## M06-05 · Email reports

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as **Arjun**. **Campaigns → Email sends → Email reports**. | A list of every send that has started (not drafts or scheduled ones). The **Diwali gift guide email** row: Sent 10, Delivered 8 · 80.0%, Opened (likely real) 5 · 62.5%, Clicked 3 · 37.5%, Revenue **INR 7,148.50**. | | |
| 2 | Tick **Count machine opens (Apple Mail Privacy Protection)**. Untick it. | With the box ticked the Diwali row shows Opened 7 · 87.5%; unticked it goes back to 5. | | |
| 3 | Filter **Brand → Lotus Kids**, then back to all; **Campaign → Diwali offer**; **More filters → Started until** 30 Nov 2026. | The list narrows each time (the Diwali email stays for the campaign and the date). **Export CSV** downloads the rows shown. | | |
| 4 | Open the **Diwali gift guide email** report. | Cards: Delivered 8 (80.0% of sent), Opened (likely real) 5 (62.5% of delivered), Clicked 3 (37.5% of delivered), Revenue INR 7,148.50 (3 orders). **Delivery**: sent 10, bounced 2 (hard 1, soft 1), unsubscribed 0, spam 0, each rate saying what it is "of". **Opens and clicks**: people who opened (likely real) 5, opened only by a machine (Apple) 2, all opens 11, machine opens 4, click-to-open 60.0%, all clicks 5. | | |
| 5 | **Over time**: switch **Hour** / **Day**. | Bars for opens and clicks, by hour (first 48 hours) or by day, in India time; the legend names both. Ticking **Count machine opens** makes the opens bars higher. | | |
| 6 | **Links** table. | Three links in email order: `…/diwali/gifts` (2 people, 3 clicks), `…/diwali/lamps` (1, 1), `…/stores` (1, 1). | | |
| 7 | **Revenue from this email**. | Orders 3, revenue INR 7,148.50, revenue per delivered email INR 893.56, and a sentence explaining the rule (last email click within 7 days; each currency on its own). The sample shop's order from someone who never clicked (INR 3,200) is **not** counted. | | |
| 8 | **Download → Summary (CSV)** and **Links (CSV)**; open them in a spreadsheet. | The figures match the page; the audit log (**Settings → Audit log**) shows an **export** entry for each, without email addresses. | | |
| 9 | **Recipients (CSV)** as Arjun, then the same as **Priya**. | Arjun's file has partly hidden addresses (the note says his role cannot export contacts); Priya's has full addresses. | | |
| 10 | Sign in as **Rohan** (Viewer) and open the same report. | He sees everything read-only; **Recipients (CSV)** is not offered; no simulate button. | | |
| 11 | Sign in as **Sam Agency**: Email reports. | Only Lotus Home sends. Sign in as **Layla**: the Lotus reports are not there (opening a Lotus report address shows "not found"). | | |
| 12 | Tracked links: as Arjun send a new email now (M06-03 step 9) to a small list. In Mailpit open one email and click **See the sale**. | The browser goes to the store link of that send plus `?wmc=…` — with the link typed in M06-03 step 4 that is `https://lotus-home.example/winter?wmc=…` (the page itself does not exist; that is fine). In the email's HTML the button points at `http://localhost:<web port>/r/…` (3200 main copy, 3220 copy B, 3230 copy C), not at the shop. Changing a letter of the `/r/…` address opens a "This link is not valid" page. | | |
| 13 | Open that send: **Results → See the report**. | The link shows 1 person, 1 click; Clicked 1. | | |
| 14 | As **Priya** on the same report press **Simulate opens and clicks (local)**. Press it again. | A message tells how many events, clicks and orders were simulated; the figures fill in (some opens are Apple machine opens, one sample order in INR appears under revenue). The second press adds nothing new. Arjun has no such button. | | |
| 15 | From a campaign: **Campaigns → Diwali offer → Activities**, open the email activity. | An **Email reports** button opens the list filtered to this campaign. | | |
| 16 | Arabic and Hindi; 390 px; dark mode. | Translated; Arabic right to left (the chart runs from the right); amounts keep `INR` and Latin digits; cards and tables fit at 390 px. | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Settings → Channels | | | | | | | | |
| Content → Templates → Email builder | | | | | | | | |
| Campaigns → Email sends (set-up, schedule, progress) | | | | | | | | |
| Settings → Channels → Suppression list | | | | | | | | |
| Unsubscribe page (/unsubscribe/email/…) | | | | | | | | |
| Campaigns → Email sends → Email reports (list and one report) | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
