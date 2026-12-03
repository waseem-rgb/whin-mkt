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
   - **Lotus Kids**: nothing set up (used for the failover steps and to connect a new WhatsApp number).
   - **WhatsApp numbers (M07-01)**: Lotus Home `+912255550100` "Lotus Home" (sending number, quality high/green, 10,000 people a day) and `+912255550101` "Lotus Home Care" (quality medium/yellow, 1,000 a day); Desert Bloom `+97145550100` (green). All mock.
   - **Templates at Meta (M07-02)**: Lotus Home "Diwali WhatsApp greeting (EN)" → `diwali_whatsapp_greeting_en`, marketing, **approved by Meta**, with the opt-out button; "Order shipped (EN)" → `order_shipped_en`, utility, **in review at Meta**; "Payment reminder (EN)" → `payment_reminder_en`, utility, **rejected by Meta** (INCORRECT_CATEGORY …). Desert Bloom "عيد مبارك · واتساب" → `eid_greeting_ar`, marketing, Arabic, **approved by Meta**. "Holi WhatsApp (EN)" is a Draft (used to submit one yourself).
   - Sample numbers (all fake): Lotus Home SMS consent `+919820079190` (allowed) and `+919820174218` (on the mock NCPR do-not-disturb list); Lotus Home WhatsApp consent `+919820023757`; Lotus Kids SMS consent `+919820031676`; Desert Bloom `+971501031676` (allowed), `+971501079190` (on the mock DNCR list), `+971501126704` (never checked against DNCR).
   - **Broadcasts (M07-03, M07-05, M07-06)**: Lotus Home SMS sender names `LOTUSH` (transactional, DLT header `1105000000000067890`) and `LOTUSH-P` (promotional, DLT header `1105000000000067891`); SMS template "Diwali sale SMS (EN)" (approved) with DLT template id `1107000000000022222` and registered wording `Hi {#var#}, Diwali sale at Lotus Home: 20% off with code {#var#}. Shop {#var#} -LOTUSH`. The WhatsApp **rate card** is synced (sample card). A list "Diwali SMS guests" (Isha Kulkarni `+919820079190` and Sneha Banerjee `+919820174218`, on the mock NCPR list). Broadcasts: "Diwali greeting broadcast" (WhatsApp, **Sent** three days ago, Diwali offer campaign), "Diwali sale SMS to showroom guests" (India SMS to that list, **Scheduled** tomorrow 11:00 IST). Desert Bloom SMS sender names `AD-DESERT` (promotional) and `DESERTBLOOM` (transactional), local entity "Desert Bloom Trading LLC" / `DED-1234567` **Verified**, template "Weekend offer SMS (EN)" (approved, no opt-out words), and "Weekend offer SMS" asked for tomorrow 19:30 Dubai time, **Scheduled** for 09:00 the day after.
   - **Conversations (M07-04)**, Lotus Home: Rahul Chatterjee `+919820102947` (WhatsApp, wrote **2 hours ago**: inside the 24-hour window, 1 new), Yash Malhotra `+919820134623` (**SMS**, 5 hours ago), Siddharth Rao `+919820118785` (WhatsApp, wrote **30 hours ago**: window closed; **assigned to Arjun Mehta**, tag `complaint`, an internal note and our earlier reply), Aarav Sharma `+919820007919` (reply to the Diwali broadcast three days ago, tag `delivery`, with a **built-in lead** "Delivery to Pune before Diwali") and Arjun Nair `+919820039595` (pressed "Stop offers").
   - **Push (M07-07)**, Lotus Home: web push keys made when the samples were loaded (test push service), sign-up page http://localhost:3200/push-subscribe/pk_lotushome_sample_0001; subscribers Aarav Sharma, Vihaan Patel, Arjun Nair (active) and Kabir Singh (unsubscribed: push consent withdrawn); a list "Lotus Home web visitors"; a **Sent** push "Diwali lights are back" two days ago (3 sent, 2 delivered, 1 clicked).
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
| 5 | Open **WhatsApp** tab. Phone `+919820023757`, category **Marketing**, template **Diwali WhatsApp greeting (EN) · diwali_whatsapp_greeting_en · EN · Approved by Meta** (since M07-02 the template is picked from the brand's templates at Meta, not typed). Send. | Between 10:00 and 21:00 IST: **Sent**, cost 0.8631 INR. Outside those hours: blocked with only the quiet-hours reason. | | |
| 6 | Same phone, category **Utility**, template **Order shipped (EN) · order_shipped_en · … In review at Meta**. Send. | Blocked: "The template is not approved yet (waiting for approval). Only approved templates can be sent." (Meta's stored status decides, not anything typed.) | | |
| 7 | Phone `+919820079190` (no WhatsApp consent), category **Marketing**, template **Diwali WhatsApp greeting**. Send. | Blocked with "There is no consent from this person for marketing messages." | | |
| 8 | Sign out; sign in as Layla. **Settings → Channels → SMS** (Desert Bloom). Phone `+971501079190`, **Promotional**, message `Sale. To stop, send B to 7726`. Send. | Blocked: "This number is on the DNCR do-not-disturb list …" (and the UAE quiet hours outside 09:00–18:00). | | |
| 9 | Phone `+971501126704`, **Promotional**, message `Sale`. Send. | Blocked with three reasons: no opt-out text (with the 7726 example in English and Arabic), "This number has not been checked against the DNCR do-not-disturb list yet." and (outside 09:00–18:00) quiet hours. A number never checked is treated as blocked (WD-41). | | |
| 10 | **Edit sender** → sender `DESERTBLOOM` → Save. Send phone `+971501031676`, **Promotional**, message `Sale. To stop, send B to 7726`. Then put the sender back to `AD-DESERT`. | Blocked with 'Promotional SMS sender names must start with "AD-".' After you restore `AD-DESERT`, a **Transactional** test to `+971501031676` is **Sent** (0.1100 AED). | | |
| 11 | Email uses the same guard. As Priya, open **Campaigns → (a campaign with an email send) → its email send** and **Schedule** it (as in M06-03). | Scheduling works as before. (Developer check, optional: `GET /v1/email/sends/<id>` now has `compliance` with allowed / warned / blocked counts, and each sent recipient row keeps its own guard result.) The page does not show the summary yet (known gap). | | |
| 12 | **Settings → Audit log**. | A **Send** entry for each WhatsApp / SMS test (blocked ones too), with the guard's decision. | | |
| 13 | Switch to **Arabic**, then **Hindi**, and repeat step 2. | The block reason is in Arabic / Hindi; the page reads right to left in Arabic; phone numbers and ids stay left to right. | | |

## M07-01 · WhatsApp Business numbers and their health

Nothing here talks to Meta: "Connect with Meta" is a mock signup on this computer that walks the same steps (business, number and display name, a 6-digit code) and shows the code on screen. Meta's later updates (quality rating, display name review) are simulated with signed webhooks through the same webhook address a real one uses.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Settings → Channels → WhatsApp**, brand **Lotus Home**. | A **WhatsApp numbers** card above the sender: `+912255550100` with **Healthy**, **Sending number**, "Mock (this computer)"; display name "Lotus Home" **Approved**; quality **High (green)**; messaging limit "10,000 people a day"; access key **Working (ends ….)** (only the last 4 characters); last update from Meta about an hour ago. `+912255550101` "Lotus Home Care" with **Needs attention**: "Quality is medium: people block or report some messages." | | |
| 2 | On `+912255550101` click **Check now**. | "Checked." The last-checked time updates. Audit log: a **Check** entry on the WhatsApp number. | | |
| 3 | On `+912255550101` click **Make sending number**. Then make `+912255550100` the sending number again. | The star chip **Sending number** moves; the **Sender** card's WhatsApp number follows it. Only one number per brand is the sending number. | | |
| 4 | On `+912255550100`, **Simulate an update from Meta** → "Quality becomes low" → **Simulate**. | "Meta's update came in." Quality **Low (red)**, health **Not working**, "Quality is low: Meta may limit or block this number …". Then simulate "Quality becomes high" to put it back (**Healthy**). | | |
| 5 | Simulate "Display name declined" on `+912255550101`, then "Display name approved". | **Declined** with Meta's reason and health **Not working**; then **Approved** again. | | |
| 6 | Switch brand to **Lotus Kids** → **Connect with Meta**. Business name `Lotus Retail Pvt Ltd` → **Next**. Number `+912255550177`, display name `Lotus Kids` → **Next**. | Step 3 "Code": "A 6-digit code went to +912255550177." and "Code on this computer: ……" (nothing is sent). | | |
| 7 | Type a wrong code (e.g. `000000`, or `111111` if the shown code is 000000) → **Verify and connect**. Then type the shown code. | Wrong code: refused next to the field. Right code: "The number is connected." It is listed **Needs attention** ("Meta is reviewing the display name.", "No update from Meta yet."), quality high, and is the **Sending number** (first number of the brand). A mock **Main provider** now shows for Lotus Kids WhatsApp. | | |
| 8 | Connect `+912255550100` to Lotus Kids. | Refused: that number is already connected. | | |
| 9 | Lotus Kids: **Disconnect** the new number → confirm. | "Disconnected." The list says "No WhatsApp number yet." The access key is deleted; the audit log keeps the connect and disconnect entries. | | |
| 10 | Lotus Home: **Replies** card at the bottom. In **Recent messages → Simulate a reply or STOP**, choose **Button reply: “Stop promotions”**, from number `+919820023757` → Send event. | The **Replies** card (reload the page) shows the number, "Stop promotions" and **Opted out**. **Contacts** → that contact → Consent: WhatsApp **Withdrawn** (the opt-out button works like STOP). Put the consent back afterwards if you need it for other steps. | | |
| 11 | Sign in as Arjun (Marketer). | He sees the numbers and their health but no **Connect with Meta**, **Check now**, **Make sending number** or **Disconnect**. | | |
| 12 | Sign in as Rohan (Viewer). | Read only. The Replies card shows masked numbers and "A text reply" / "A button reply" instead of the words (he may not see contacts). | | |
| 13 | Sign in as Layla. | Only Desert Bloom's `+97145550100`; no Lotus numbers. | | |
| 14 | Arabic, Hindi, and 390 px wide. | Translated; Arabic right to left; phone numbers and the account id stay left to right; nothing runs off the screen. | | |

## M07-02 · WhatsApp templates at Meta

The templates are the M05 templates (Content → Templates). A WhatsApp template has Meta's category (Marketing, Utility, Authentication); an approved version can be submitted to Meta in its language; Meta's answer (approved, or rejected with a reason) comes back by webhook or with **Sync now**. On this computer "Meta" is a mock: you decide its review with the **Simulate** buttons.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Content → Templates** → "Diwali WhatsApp greeting (EN)". | The category field is **WhatsApp category (Meta)**: Marketing, locked ("The category is fixed …"). Side card **At Meta**: "Goes to the account of Lotus Home · +912255550100 · Mock", one line `diwali_whatsapp_greeting_en` · English · version 1 · **Approved by Meta**. | | |
| 2 | Open "Payment reminder (EN)". | **At Meta**: `payment_reminder_en` **Rejected by Meta**, "Reason: INCORRECT_CATEGORY: the message offers a discount code …". **Submit to Meta** is offered again (a rejected name can be reused). | | |
| 3 | Open "Order shipped (EN)". | **In review at Meta**, with **Simulate: Meta approves** / **Simulate: Meta rejects**. No Submit button while it is in review. | | |
| 4 | Click **Simulate: Meta approves**. | **Approved by Meta**. Audit log: an **Update** entry by the system on the WhatsApp template. | | |
| 5 | Open "Holi WhatsApp (EN)" (a Draft). Click **Suggest a category**. | An AI chip "Suggested category: Marketing" with a confidence and **Why?** reasons (offer words …). **Accept** fills the field; **Save** keeps it. (The AI is the fake provider on this computer.) | | |
| 6 | In **Buttons** click **Add the opt-out button**; add a **Call a phone number** button `Call us`, `+912255550199`; try adding a third link button after two links. | The quick reply "Stop promotions" appears. The phone button needs a valid number. More than 2 links, more than 1 phone button or more than 10 buttons are refused on Save, as are quick replies that are not side by side. | | |
| 7 | **Header picture, video or file** → Picture → choose an image of the library. Save. | Saved as a new version; the text header must be empty when a picture is chosen. | | |
| 8 | Remove the opt-out button, Save, **Submit for approval**; as Priya approve it in the **Inbox**; back on the template. | **At Meta**: red note "A marketing template needs an opt-out quick reply …"; no **Submit to Meta** (blocked by product policy, WD-43). | | |
| 9 | Add the opt-out button again, save, submit, approve in the Inbox. Then **Submit to Meta**. | A sheet: **Name at Meta** (`holi_whatsapp`, small letters, digits and _), and an example for every variable (prefilled). Clear one example → **Submit to Meta** → refused next to the field. Fill it → submitted: **In review at Meta**. | | |
| 10 | **Simulate: Meta rejects**. | **Rejected by Meta**, reason INVALID_FORMAT. **Submit to Meta** is offered again under the same name. | | |
| 11 | Submit again, then **Simulate: Meta approves**, then **Sync now**. | **Approved by Meta**; Sync now says "Synced: 0 changed." and shows the synced time. | | |
| 12 | **Settings → Channels → WhatsApp** → **Send a test message**: the template list now has `holi_whatsapp`. | Only templates approved by Meta in that language pass the template check; the others are blocked with "The template is not approved yet …". | | |
| 13 | Sign in as Layla → Content → Templates → "عيد مبارك · واتساب". | Arabic template, right to left; **At Meta**: `eid_greeting_ar` · Arabic · **Approved by Meta** (in Arabic when the app is in Arabic). | | |
| 14 | Sign in as Rohan (Viewer). | He sees the **At Meta** card with statuses, but no Submit, Sync or Simulate, and no Suggest a category. | | |
| 15 | Arabic, Hindi, 390 px wide. | Translated; the Meta names and phone numbers stay left to right. | | |

## M07-09 · WhatsApp and SMS providers (bring your own)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open **Settings → Channels**. | Tabs **Email · WhatsApp · SMS**. Email is the M06 page, unchanged. Clicking a tab changes the address (`?tab=whatsapp`, `?tab=sms`); reloading keeps the tab. | | |
| 2 | **WhatsApp** tab, Lotus Home. | **Sender**: WhatsApp number `+912255550100`. **Providers**: Main provider "Mock provider (this computer)", Mode Mock, **Connected**, a webhook address ending in `/v1/messaging/webhooks/…` with a copy button; Backup provider "Not set up." **Rates**: Main provider, IN, Marketing 0.8631 INR, Utility 0.1150 INR, Authentication 0.1150 INR. | | |
| 3 | **SMS** tab, Lotus Home. | Sender: DLT entity id and the sender names `LOTUSH` (Transactional) and `LOTUSH-P` (Promotional) with their DLT header ids; mock provider **Connected**; four rates in INR with 4 decimals. | | |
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

## M07-03 · WhatsApp broadcast and cost estimate

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Campaigns** → **WhatsApp and SMS**. | A list with "Diwali greeting broadcast" (WhatsApp, **Sent**, 5 of 6), "Diwali sale SMS to showroom guests" (SMS, **Scheduled**) with cost estimates in INR. A channel filter; **New WhatsApp broadcast** and **New SMS campaign** buttons. Desert Bloom's broadcast is not listed. | | |
| 2 | Open **Diwali greeting broadcast**. | Facts (WhatsApp · Marketing, template, number `+912255550100`, audience, start time), **Cost when scheduled** INR 5.1786 from the Meta rate card with the campaign budget and what is left. Progress: 6 recipients, Sent 5, Delivered 4, Read 2, Failed 1. Report: skipped 1, clicked 2, replied 2, opted out 1; **Estimated cost** INR 5.1786, **Actual cost** INR 4.3155, **Charged to the campaign** INR 4.3155 in the spend of "Diwali offer". Reasons: "Consent withdrawn" (1), "The provider could not deliver it" (1). | | |
| 3 | **Download CSV**. | A CSV with one row per person: number, country, status, reason, times, moved, delivery, clicked, replied, opted out, parts, cost, currency. The Audit log has an "export" entry. | | |
| 4 | **Spend** (plan/spend page of Diwali offer, or Spend list). | An actual spend entry "WhatsApp messages" of INR 4.3155 dated three days ago for the Diwali offer campaign. | | |
| 5 | **Settings → Channels → WhatsApp**, Lotus Home. | A **Meta rate card** card: "Source: sample card on this computer · synced …", rows IN/AE/SA/GB by category with prices like INR 0.8631. **Sync now** → "Rate card synced" and a new time; the Audit log has an update of "WhatsApp rate card". | | |
| 6 | **Campaigns → WhatsApp and SMS → New WhatsApp broadcast**. Name `Weekend greeting`, brand Lotus Home, number `+912255550100`, template "Diwali WhatsApp greeting (EN)", audience "Hindi speakers with WhatsApp consent", offer code `FEST20`, ends `15 December`. **Create draft**. | The draft opens. **Who gets it**: in the audience, will get it, and the people left out by reason (no consent for this channel, …). **Cost estimate**: will get it × INR 0.8631, "Prices from: Meta rate card (country × category)", the rate card sync time, "Not part of a campaign: no budget to check, no spend posted." The message preview shows the greeting with the offer code. | | |
| 7 | **Send** → **At a time**: tomorrow 11:00, Asia/Kolkata → **Schedule**. | "Scheduled". Status **Scheduled**, start tomorrow 11:00 (Asia/Kolkata). **Cancel schedule** → confirm → back to **Draft**. | | |
| 8 | Budget check (with a campaign): open a campaign with a small budget that is Scheduled or Running, add a **WhatsApp** activity, open it and click **Set up the broadcast**; choose a large audience. | When the estimate is more than what is left of the budget: **Over the campaign budget** and **Schedule** is not possible ("The cost estimate is more than what is left of the campaign budget."). | | |
| 9 | As Rohan (Viewer). | He opens broadcasts and the report read-only; numbers are partly hidden; no New, Schedule or Cancel buttons. As Layla (Desert Bloom), the Lotus broadcasts cannot be opened. | | |
| 10 | Arabic, Hindi, 390 px wide. | Translated, Arabic right to left; amounts, numbers and ids stay left to right; tables become cards. | | |

## M07-05 · SMS India (DLT)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | **Settings → Channels → SMS**, Lotus Home. | **Sender**: DLT entity id, sender names `LOTUSH` Transactional and `LOTUSH-P` Promotional, each with its DLT header id. A **DLT content templates** card lists "Diwali sale SMS (EN)" with id `1107000000000022222`, the registered wording with `{#var#}`, "Approved text fits: Yes". | | |
| 2 | **Edit sender** → **Add a sender name** `LOTUSH-S`, type Service, leave the DLT header id empty → Save. | Refused next to the field: a DLT header id is needed in India. Remove the row again. | | |
| 3 | In **DLT content templates**, edit "Diwali sale SMS (EN)": change the wording to `Hi {#var#}, sale: 30% off. -LOTUSH` → Save. | "Saved, but the approved text does not fit this wording: sends will be blocked"; Approved text fits **No**. Put the original wording back (step 1) → **Yes**. | | |
| 4 | Open **Diwali sale SMS to showroom guests** (Scheduled). | SMS · Promotional, sender `LOTUSH-P · Promotional`, DLT template id, start tomorrow 11:00 (Asia/Kolkata); the message with the registered DLT wording under it; who gets it (the NCPR number `+919820174218`, if in the list, is counted under "Do-not-disturb register"). | | |
| 5 | **New SMS campaign**: brand Lotus Home, type **Promotional**, sender `LOTUSH` (Transactional), template "Diwali sale SMS (EN)", any list with SMS consent → **Create draft**. | Refused: the sender name is of the wrong type for a promotional message. Choose `LOTUSH-P` → the draft is made. | | |
| 6 | On the draft, offer code `TEST10`, store link `https://lotus.example/diwali` → Save. | Cost estimate = people × parts × INR 0.18 ("Provider rate per part"). People on the NCPR list are left out ("Do-not-disturb register"). | | |
| 7 | **Send** → **At a time**: tomorrow **22:30**, Asia/Kolkata → **Schedule**. | "Scheduled: it starts when the promotional window opens …"; a banner "… people wait for the promotional window: promotional messages go only between 10:00 and 21:00 (Asia/Kolkata)"; start the day after tomorrow 10:00. Cancel it again. | | |
| 8 | Change the DLT wording so it does not match (step 3), reopen the draft. | Everyone is under "Template or wording" with "The message does not match the wording registered at DLT …"; scheduling is refused. Put the wording back. | | |

## M07-06 · SMS UAE (TDRA)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Layla, **Settings → Channels → SMS**. | Sender names `AD-DESERT` Promotional and `DESERTBLOOM` Transactional; **no** DLT fields anywhere; **Local entity (UAE)**: "Desert Bloom Trading LLC · DED-1234567" **Verified** with **Check licence**. No DLT content templates card. | | |
| 2 | **Edit sender** → add a name `DESERTPROMO`, type Promotional → Save. Then `AD-DESERTBLOOM1`. | Refused: promotional names start with AD- ("…must start with AD-"); then refused as longer than 11 characters. | | |
| 3 | **Edit sender** → trade licence `0000999` → Save → **Check licence**. | Saving makes it "Not checked yet"; the check answers "The licence was not found in the register" (sample register: licences starting 0000 are not found) → **Not found in the register** and the note "Promotional SMS are blocked until the local entity is verified." | | |
| 4 | Open a new SMS campaign draft (promotional, `AD-DESERT`, "Weekend offer SMS (EN)", a list with SMS consent). | Everyone is under "Sender not allowed" (local entity not verified). Set the licence back to `DED-1234567` → **Check licence** → **Verified**; the draft's audience is back. | | |
| 5 | On the draft, look at **The message**. | The text ends with **"To stop, send B to 7726"** and "The opt-out line was added at the end (UAE promotional SMS)". Numbers on the DNCR list (`+971501079190`) are under "Do-not-disturb register". Cost estimate in **AED** (0.1450 per part). | | |
| 6 | **Send** → **At a time**: tomorrow **19:30**, Asia/Dubai → **Schedule**. | A banner: people wait for the promotional window, 09:00–18:00 (Asia/Dubai); **Asked for** tomorrow 19:30, **Starts** the day after at **09:00**. The seeded "Weekend offer SMS" shows the same (asked 19:30, starts 09:00). | | |
| 7 | Switch to Arabic. | The page and the opt-out note are in Arabic; an Arabic message gets the Arabic line "للإلغاء أرسل B إلى 7726". | | |
| 8 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- broadcast` | Broadcast rules and API tests pass (window moves use a fixed clock). | | |

## M07-04 · Conversations: the shared inbox for WhatsApp and SMS replies

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, open the app menu → **WhatsApp, SMS & push** (or go to http://localhost:3200/messaging). | **Conversations** lists the open conversations, newest first: Rahul Chatterjee (WhatsApp, "1 new", a green chip "Window open: 21 h … left"), Yash Malhotra (SMS, "No window (SMS)"), Siddharth Rao ("Window closed: templates only", assigned to Arjun Mehta, tag `complaint`), Aarav Sharma and Arjun Nair. The last message is shown in a few words. | | |
| 2 | Use **Show**: *Unassigned*, then *Mine*; the filters **State** (Closed), **Channel** (SMS), **Tag** (`complaint`), **Brand** (Lotus Kids). | Unassigned hides Siddharth; Mine is empty for Priya; Closed is empty; SMS shows only Yash; tag `complaint` shows only Siddharth; Lotus Kids shows nothing. | | |
| 3 | Open **Rahul Chatterjee**. | A banner "Window open: 21 h … min left" with the time it closes; the thread shows his question; the **1 new** mark is gone when you go back to the list. **Reply** has a text box. | | |
| 4 | Pick **Draft language** English → **Draft a reply**. | An AI chip "Suggested reply by the Content agent" with **Medium confidence** (78 %), **Why?** (answers the customer's question, written in the brand voice, the 24-hour window is open) and "A draft only: nothing is sent until you press Send." Nothing new appears in the thread. **Use this reply** puts the words in the text box. Try Arabic: an Arabic draft. | | |
| 5 | Change the words, press **Send reply**. | "Reply sent"; the reply shows on the right of the thread with "Sent" (mock provider). The **Audit log** has the message. | | |
| 6 | Open **Siddharth Rao**. | A warning banner "The 24-hour window is closed"; the thread has his two messages, our earlier reply and the internal note by Arjun Mehta (dashed, centred). **Reply** has **no text box**: only **Approved template** with "Diwali WhatsApp greeting (EN)". Pick it → its text shows → **Send template** sends it through the guard (outside 10:00–21:00 IST it is refused for the promotional window; the reason is shown). | | |
| 7 | On Siddharth: **Assigned to** → Priya Sharma; **Tags** `complaint, vip` → **Save tags**; write a note "Called him, replacement on Monday" → **Add note**; **Close conversation**; then **Reopen**. | Each says it is saved; the note appears in the thread; the state chip switches Closed / Open. The **Audit log** shows assign, a note (without its words), tags, close and reopen. | | |
| 8 | On Siddharth: **Create lead or task** → Task, title `Send replacement table top`, due next Monday → **Create task**. Then open **Aarav Sharma**. | "Saved in WHIN-MKT"; the task shows with "Open · In WHIN-MKT · Priya Sharma · due …". Aarav shows the sample lead "Delivery to Pune before Diwali · New · In WHIN-MKT". (With **Settings → Integrations → WHIN-CRM** connected in mock mode, a new lead or task says "Created in WHIN-CRM" and shows "In WHIN-CRM".) | | |
| 9 | Open **Yash Malhotra** (SMS) and type `Yes, the code works on cushions.` → **Send reply** without a DLT template. | The reply is refused by the Compliance guard (India SMS needs a registered DLT template): "Not sent: …" and the thread shows it as "Not sent (blocked)" with the reason. | | |
| 10 | As Rohan (Viewer), open Conversations and Rahul's conversation. | A note "Message text is hidden for your role"; numbers are partly hidden, the thread says "Text hidden"; no reply box, note box, assign, tags, close or create buttons. | | |
| 11 | As Layla (Desert Bloom), go to http://localhost:3200/messaging. | Only Desert Bloom conversations (none in the samples); opening a Lotus conversation's address shows "not found". | | |
| 12 | Developer check (optional): in **Settings → Channels → WhatsApp** (Lotus Home) use **Simulate → Reply** from a new number `+919820555123`. | A new conversation "Unknown number" appears at the top of Conversations with 1 new. | | |
| 13 | Erasure: in **Audience** open Siddharth Rao → **Privacy** → new **Erasure** request → confirm → **Erase** (type ERASE). | His conversation, notes and replies are gone from Conversations; the task made from it remains only as "erased". | | |
| 14 | Arabic, Hindi, 390 px wide. | Translated; Arabic right to left (our replies on the left, the customer's on the right); numbers and times stay left to right; the list becomes cards and the details move under the thread. | | |

## M07-07 · Push notifications

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Settings → Channels → Push**. | One card per brand. **Lotus Home: Ready** — subscribers "3 active · 1 stopped", sending "Test push service (this computer)", the **public key** (long text), when the keys were made, the **sign-up page** link, Android / iOS keys "Not saved". The private key is never shown. Lotus Kids: **Not set up**. | | |
| 2 | Lotus Kids: **Contact for push services** `mailto:push@lotus-kids.example` → **Make keys**. | "Keys made": **Ready**, a public key and a sign-up link appear. **Make new keys** asks first ("… active web subscribers stop receiving pushes and must subscribe again"). | | |
| 3 | Lotus Kids: Android FCM project ID `lotus-kids-app`, server key `AAAAfake-server-key-for-testing-9876`; iOS key ID `ABC123DEFG`, team ID `TEAM123456`, bundle `example.lotus.kids`, key `-----BEGIN PRIVATE KEY-----` / `MIGTfakekeyWXYZ` / `-----END PRIVATE KEY-----` (three lines) → **Save push settings**. | "Push settings saved"; the facts show "Saved, ends with 9876" and "Saved, ends with WXYZ"; the key boxes are empty again (the keys are never sent back). The Audit log has the change without the keys. Choose **Live push services** → a warning that live sending is off on this server. | | |
| 4 | Open the Lotus Home sign-up link (private window, not signed in): http://localhost:3200/push-subscribe/pk_lotushome_sample_0001. | A page with the brand's question "Get our offers as notifications?" and **Yes, notify me** / **No thanks**. No sign-in. Add `?lang=ar` → Arabic, right to left; `?lang=hi` → Hindi. | | |
| 5 | **Yes, notify me** → email `push.tester@lotus-home.example`, tick "I agree to get notifications from Lotus Home on this device" → **Turn on notifications**. | A "Test mode" note (no real push service contacted); then "Done. Lotus Home can now send you notifications on this device." | | |
| 6 | As Priya, **Audience** → find `push.tester@lotus-home.example` → **Consent**. | A new contact (source: push sign-up prompt) with a consent record **Push notifications · Given · Push sign-up prompt**, with the page and the words shown as proof. | | |
| 7 | Back on the sign-up page: **Turn off notifications**. | "Notifications from Lotus Home are off." The contact's consent history now has **Withdrawn**. Settings → Channels → Push shows one more "stopped". | | |
| 8 | **Campaigns → Push notifications**. | "Diwali lights are back" (Sent, 3 sent, 2 delivered, 1 clicked). Open it: **Results** Sent 3, Delivered 2 (66.7 %), Clicked 1 (50 %); the deliveries table; **Download CSV** gives one row per device and the totals. | | |
| 9 | **New push**: name `Weekend lamps`, brand Lotus Home, list "Lotus Home web visitors", title `Weekend lamp sale`, text `Brass lamps 15% off this weekend.`, link `https://lotus-home.example/lamps` → **Create push**. | The draft opens with a preview and **Who gets it**: in the list 5, subscribed 3 (or 2 after step 7 if the tester was added), not subscribed, no push consent, will get it. | | |
| 10 | **Send** → **At a time**: tomorrow 11:00, Asia/Kolkata → **Schedule**. Then **Cancel push**. Make another draft and **Send now** (between 10:00 and 21:00 IST; outside those hours it waits for 10:00 and says so). | Scheduled with the time in Asia/Kolkata; cancelled. Send now: within a few seconds **Sent** with "Sent 3". | | |
| 11 | On the sent push: **Mark sent ones delivered**, then **Record a click**. | Delivered and Clicked go up; the rates update. | | |
| 12 | As Rohan (Viewer): Campaigns → Push notifications and Settings → Channels → Push. | He reads pushes, results and CSV (contacts partly hidden); no New push, Send, Cancel or test buttons; the push settings are read-only. As Layla, the Lotus pushes cannot be opened. | | |
| 13 | Arabic, Hindi, 390 px wide. | Translated, Arabic right to left; keys, links and numbers stay left to right; tables become cards. | | |
| 14 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- push conversations` | Push crypto (VAPID JWT, encrypted payload), push and conversation tests pass (fixed clocks). | | |
