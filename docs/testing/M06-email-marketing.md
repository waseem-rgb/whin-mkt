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

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. (A review copy uses its own ports: copy B is http://localhost:3220 with its API on :4220.) Nothing in this module contacts a real email provider or a real domain's DNS: every sample domain ends in `.example`, and a **mock DNS** on this computer answers for them.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm install`, `pnpm db:reset` (ends with "Database whinmkt is fresh: …") and `pnpm start:all`.
2. **Test mailbox (Mailpit):** http://localhost:8026, for the main copy and the review copies alike. Every email WHIN-MKT sends on this computer lands there (sign-in codes and the test emails of this module).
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
| 11 | Simulate **Unsubscribe** for `aarav.sharma@example.in` again. | Outcome **Already suppressed** (the first reason is kept); his email consent shows a **Withdrawn** entry. | | |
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

## Later M06 stories

M06-03 (send and schedule email; every email passes the sending gate above), M06-04 (bounces, complaints and unsubscribes) and M06-05 (email reports): their sections are added here when they are built.

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Settings → Channels | | | | | | | | |
| Content → Templates → Email builder | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
