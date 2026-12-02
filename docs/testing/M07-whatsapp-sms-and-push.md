# M07 · WhatsApp, SMS and push — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. (A review copy uses its own ports: copy B is http://localhost:3220 with its API on :4220; copy C is http://localhost:3230 with its API on :4230.) Nothing in this module contacts a real WhatsApp or SMS provider or a real do-not-disturb register: the sample set-ups use the **mock provider** on this computer, and a **mock DND list** answers for the sample numbers. All phone numbers are fake sample numbers.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm install`, `pnpm db:reset` (ends with "Database whinmkt is fresh: …") and `pnpm start:all`.
2. **Test mailbox (Mailpit):** http://localhost:8026 (sign-in codes).
3. **Signing in.** Password `Whin-Mkt-Local-2026`; the 6-digit code is in Mailpit. Use a private window for a second person.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. To change the language: avatar (top right) → **Language**. Phone width: make the window about 390 px wide.
5. Sample set-ups (from `pnpm db:reset`):
   - **Lotus Home WhatsApp**: mock provider, number `+912255550100`, rates (INR): marketing 0.8631, utility 0.1150, authentication 0.1150.
   - **Lotus Home SMS (India)**: mock provider, sender `LOTUSH`, DLT entity id `1101000000000012345`, DLT header id `1105000000000067890`; rates (INR): promotional 0.1800, service-explicit 0.1600, service-implicit 0.1400, transactional 0.1400. The sample DLT **template** id to type is `1107000000000011111`.
   - **Desert Bloom SMS (UAE)**: mock provider, sender `AD-DESERT`; rates (AED): promotional 0.1450, transactional 0.1100.
   - **Lotus Kids**: nothing set up (used for the failover steps).
   - Sample numbers (all fake): Lotus Home SMS consent `+919820079190` (allowed) and `+919820174218` (on the mock NCPR do-not-disturb list); Lotus Home WhatsApp consent `+919820023757`; Lotus Kids SMS consent `+919820031676`; Desert Bloom `+971501031676` (allowed), `+971501079190` (on the mock DNCR list), `+971501126704` (never checked against DNCR).
6. **Clock.** Promotional messages have quiet hours (India 10:00–21:00 IST, UAE 09:00–18:00 Dubai time). Outside those hours every promotional test is blocked for that reason too: the steps say what to expect at any hour.
7. Write `Pass` or `Fail` (with what you saw) for each step.

## M07-08 · Compliance guard on every send

The guard is one check that every channel uses. It answers **Allowed**, **Allowed with warnings** or **Blocked**, with reasons in your language. It runs at schedule time over the whole audience and again for every single message.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Sign in as Priya. Open **Settings → Channels → SMS**. Brand **Lotus Home**. In **Send a test message** type phone `+919820079190`, category **Transactional**, DLT template id `1107000000000011111`, message `Your order is on its way`. Click **Send test**. | "Sent through Mock provider (this computer)." with a green **Allowed** chip and "Cost: 0.1400 INR". **Recent messages** shows the number, **Sent**, guard **Allowed**, cost 0.1400 INR. | | |
| 2 | Same, but leave the **DLT template id** empty. | "Blocked by the Compliance guard. Nothing was sent." with the reason "Registered DLT details are missing: dltTemplateId." Recent messages shows **Blocked**, no provider, no cost. | | |
| 3 | Phone `+919820174218`, category **Promotional**, DLT template id `1107000000000011111`, message `Sale this weekend`. Send. | Blocked, with "This number is on the NCPR do-not-disturb list, so promotional messages cannot be sent to it." (and, outside 10:00–21:00, the quiet-hours reason with the next allowed time). | | |
| 4 | Phone `+919820079190`, **Promotional**, same template id and text. | Between 10:00 and 21:00 IST: **Sent** (0.1800 INR). Outside those hours: blocked with only the quiet-hours reason ("Promotional messages may only go out between 10:00 and 21:00 (Asia/Kolkata) … Next allowed time …"). | | |
| 5 | Open **WhatsApp** tab. Phone `+919820023757`, category **Utility**, template name `order_update`, keep **The template is approved by Meta** ticked. Send. | **Sent**, Allowed, cost 0.1150 INR. | | |
| 6 | Same, but untick **approved**. Send. | Blocked: "The template is not approved yet (waiting for approval). Only approved templates can be sent." | | |
| 7 | Phone `+919820079190` (no WhatsApp consent), category **Marketing**, template `diwali_sale`, approved, no "Stop" button. Send. | Blocked with "There is no consent from this person for marketing messages." The list also says "WhatsApp marketing templates must have an opt-out button." (a warning on its own; the message is blocked because of the missing consent). | | |
| 8 | Sign out; sign in as Layla. **Settings → Channels → SMS** (Desert Bloom). Phone `+971501079190`, **Promotional**, message `Sale. To stop, send B to 7726`. Send. | Blocked: "This number is on the DNCR do-not-disturb list …" (and the UAE quiet hours outside 09:00–18:00). | | |
| 9 | Phone `+971501126704`, **Promotional**, message `Sale`. Send. | Blocked with three reasons: no opt-out text (with the 7726 example in English and Arabic), "This number has not been checked against the DNCR do-not-disturb list yet." and (outside 09:00–18:00) quiet hours. A number never checked is treated as blocked (WD-41). | | |
| 10 | **Edit sender** → sender `DESERTBLOOM` → Save. Send phone `+971501031676`, **Promotional**, message `Sale. To stop, send B to 7726`. Then put the sender back to `AD-DESERT`. | Blocked with 'Promotional SMS sender names must start with "AD-".' After you restore `AD-DESERT`, a **Transactional** test to `+971501031676` is **Sent** (0.1100 AED). | | |
| 11 | Email uses the same guard. As Priya, open **Campaigns → (a campaign with an email send) → its email send** and **Schedule** it (as in M06-03). | Scheduling works as before. (Developer check, optional: `GET /v1/email/sends/<id>` now has `compliance` with allowed / warned / blocked counts, and each sent recipient row keeps its own guard result.) The page does not show the summary yet (known gap). | | |
| 12 | **Settings → Audit log**. | A **Send** entry for each WhatsApp / SMS test (blocked ones too), with the guard's decision. | | |
| 13 | Switch to **Arabic**, then **Hindi**, and repeat step 2. | The block reason is in Arabic / Hindi; the page reads right to left in Arabic; phone numbers and ids stay left to right. | | |

## M07-09 · WhatsApp and SMS providers (bring your own)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open **Settings → Channels**. | Tabs **Email · WhatsApp · SMS**. Email is the M06 page, unchanged. Clicking a tab changes the address (`?tab=whatsapp`, `?tab=sms`); reloading keeps the tab. | | |
| 2 | **WhatsApp** tab, Lotus Home. | **Sender**: WhatsApp number `+912255550100`. **Providers**: Main provider "Mock provider (this computer)", Mode Mock, **Connected**, a webhook address ending in `/v1/messaging/webhooks/…` with a copy button; Backup provider "Not set up." **Rates**: Main provider, IN, Marketing 0.8631 INR, Utility 0.1150 INR, Authentication 0.1150 INR. | | |
| 3 | **SMS** tab, Lotus Home. | Sender `LOTUSH` with DLT entity and header ids; mock provider **Connected**; four rates in INR with 4 decimals. | | |
| 4 | Main provider → **Test connection**. | "Connected (mock provider: nothing leaves this computer)." Audit log has a "check" entry. | | |
| 5 | Main provider → **Edit** → Provider **Twilio-style SMS gateway**, Mode **Live**. Type Account SID `AC` followed by 32 characters `0123456789abcdef0123456789abcdef`, Auth token `fake-token-9876`. **Save**, then **Test connection**. | Saved. The card shows Twilio-style, Live, key "•••• 9876" (only the last 4). The test says "Saved. The live test is switched off on this computer, so the provider was not called." Status **Not connected**. No request leaves the computer. | | |
| 6 | **Edit** again. | The Auth token box is empty with "Leave empty to keep the saved key ending in 9876." Put the provider back to **Mock provider (this computer)**, save, **Test connection** → Connected. | | |
| 7 | WhatsApp tab → Main provider → **Edit** → **WhatsApp Cloud API (Meta)**, mode Live. Fill phone number id `106540352242922`, access token `fake-meta-token-1111`, app secret `fake-secret-2222`, verify token `fake-verify-3333`. Save. Then put it back to the mock. | Saved; key "•••• 1111"; nothing is sent while live calls are off. Back on the mock: Connected. | | |
| 8 | Switch brand to **Lotus Kids**, SMS tab. | Sender fields show "Not set"; Main provider "Not set up." with a **Set up** button; no Backup, Rates or test card yet (a backup needs a main provider first). | | |
| 9 | Lotus Kids: **Edit sender**: `LOTUSK`, DLT entity `1101000000000012345`, DLT header `1105000000000067891`. Main provider **Set up** → Mock, tick **Answer every message with a provider error** → Save. Backup provider **Set up** → Mock → Save. | Both providers listed. A **Rates** card appears with one **Edit rates** button per provider. | | |
| 10 | **Rates: Main provider** → **Add rate**: IN, Transactional, price `0.1400`, currency INR → Save. **Rates: Backup provider** → IN, Transactional, `0.2000`, INR → Save. Then try a price `0.12345` or `abc`. | Rates listed per provider. A price with more than 4 decimals or letters is refused next to the field ("This value is not valid."). The same country and category twice is refused. | | |
| 11 | Send a test: phone `+919820031676`, Transactional, DLT template id `1107000000000011111`, message `Your order is on its way`. | "The main provider failed: sent through the backup provider (Mock provider (this computer))." Cost **0.2000 INR** (the backup's rate). Recent messages: provider "Mock provider (this computer) (backup)". | | |
| 12 | Send a test that the guard blocks (empty DLT template id). | Blocked; **neither** provider is tried (the backup is never used for a compliance block). | | |
| 13 | In Recent messages, click the **Simulate** button of the sent message → **Delivered** → **Send event**; then again → **Read**. | "Event received." The row's status becomes **Delivered**, then **Read**. Simulating **Delivered** after **Read** does not move it back. | | |
| 14 | **Simulate a reply or STOP** → **STOP (opt out)**, from number `+919820031676` → **Send event**. | "STOP received: the person's consent for this channel is withdrawn." Open **Contacts** → that contact → **Consent**: SMS consent **Withdrawn**. A **Promotional** test to that number is now blocked with "This person has withdrawn consent for marketing messages." (Transactional messages may still go.) | | |
| 15 | Lotus Kids main provider: **Edit** → untick the error option → Save. Backup → **Remove** → confirm. | Removed. A new test goes through the main provider at 0.1400 INR. | | |
| 16 | Sign in as Arjun (Marketer). | He sees the WhatsApp and SMS tabs, can **Send test**, but has no **Edit**, **Set up**, **Remove** or **Edit rates** buttons. | | |
| 17 | Sign in as Rohan (Viewer). | Read-only: "You can see how each brand sends. Only Owners and Marketing managers change it." No test-send card. No keys shown anywhere. | | |
| 18 | Sign in as Layla. | Only Desert Bloom; SMS sender `AD-DESERT`, rates in AED. She cannot see or change Lotus brands. | | |
| 19 | Switch to **Arabic**, then **Hindi**; make the window 390 px wide. | Translated; Arabic right to left; rates, ids, addresses and phone numbers stay left to right; tables become cards; nothing runs off the screen. | | |
| 20 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- providers` | The provider contract suite passes for the mock, Meta Cloud and Twilio-style adapters (fixtures only, no network). | | |
