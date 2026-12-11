# M20 · Real channels and Send Governor — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail), UAE (Desert Bloom) |

## Before you start

1. `pnpm start:all` and open http://localhost:3200 (web) — the API is on http://localhost:4200.
2. Sign in as the Lotus Retail owner (`owner@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
3. **Nothing in this guide reaches a real person or a paid account.** Every channel uses its **practice (mock)** provider. Live adapters exist behind configuration, but no live provider is called while the company's **Live sending** switch is off (the default), and the hand test never needs it on.

---

## M20-01 · Live email: Resend, SES and SendGrid behind the Owner's live-sending switch

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open **Settings → Sending**. | The **Live sending** card says **Off**: providers set to Live are never called, practice providers work as usual. An Owner sees **Switch live sending on**. | | |
| 1.2 | Sign in as the Lotus **marketing manager** (`manager@lotusretail.test`) and open Settings → Sending. | The card reads **Off** with "Only an Owner can switch live sending on or off"; no button. | | |
| 1.3 | As the owner press **Switch live sending on**. In the dialog press the confirm button without typing. | Nothing happens: the company name must be typed first. Press **Cancel**. (Leave it off for the rest of the guide.) | | |
| 1.4 | Open **Settings → Channels → Email**, brand Lotus Kids, **Edit provider**. Open the provider list. | **Resend** is offered beside Mock, Amazon SES, SendGrid, Brevo, Mailgun and SMTP. | | |
| 1.5 | Choose **Resend**, mode **Live**, region `us-east-1`, type an API key `re_practice_1234` and signing secret `whsec_cHJhY3RpY2U=`; save. Press **Test**. | Saved; the key shows only its last 4 characters (`1234`). The test answers "Live sending is off for the company, so the keys were not tried"; status **Not connected**. | | |
| 1.6 | Look at the brand's sending domain records. | Resend's records are listed: DKIM `resend._domainkey…` (TXT), MX and SPF on `send.<domain>`, and DMARC. | | |
| 1.7 | Put Lotus Kids back to **Mock** (Edit provider → Mock → save). | Status **Connected**, emails go to the test mailbox. | | |
| 1.8 | Add a contact `bounce.test@example.in` (Audience → New contact). On Settings → Channels → Email, brand Lotus Home, in **Practice tools** simulate **Hard bounce** for `bounce.test@example.in`. | "Event recorded". The address is on **Suppressions** (hard bounce). | | |
| 1.9 | Open the contact's profile → **Timeline**. | An **Email bounced** entry is at the top. | | |
| 1.10 | Simulate **Complaint** for another contact's address, then the same complaint again. | One **Marked as spam** entry on that person's timeline; the address is suppressed (complaint) and the email consent shows **Objected**. The second simulation is a new event (simulations get new ids) but the address stays suppressed once. | | |
| 1.11 | Open **Settings → Audit log**, filter type **Live sending**. | Empty while nobody switched it (or one entry per change, with who and when). | | |

## M20-02 · WhatsApp live: Meta Cloud API, Gupshup and MSG91, with template approval sync

Sign in as the Owner of Lotus Retail. Practice mode only: no account and no real message.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | Open **Settings → Channels → WhatsApp**, brand **Lotus Kids**. Choose provider **Gupshup**, mode **Practice**, save. | Saved; provider **Gupshup**, mode **Practice**. **Test connection** answers OK (practice). | | |
| 2.2 | Set the **failover** provider to **MSG91**, mode **Practice**. | Saved; both shown. | | |
| 2.3 | Change the primary to Gupshup **Live**: app name `LotusKidsApp`, app id `a1b2c3`, the app's WhatsApp number `+918035735000`, API key `gs-demo-key-1234`. Save. | The key shows only as `•••• 1234`. The **Webhook address** ends with `?token=` and 32 characters (this is what you would paste into Gupshup). **Test connection**: "Live sending is off for the company…"; nothing is called. | | |
| 2.4 | Put the primary back to **Practice**. Open **Content → Templates**, a WhatsApp template that was submitted (or submit one), click **Sync now**. | The template's status and category are read from the practice provider; the audit log has a **sync** entry. A template whose category the provider changed is flagged. | | |
| 2.5 | On the WhatsApp channel, **Send a test** with an approved template to a contact with WhatsApp consent. | Sent through the practice provider; the message is in **Recent messages**. (It passed the Send rules and the Compliance guard.) | | |
| 2.6 | In **Practice tools**, simulate **Delivered**, then **Read** for that message; send a second test and simulate **Failed** for it. | The first message moves to Delivered, then Read; the second to Failed. The contact's **Timeline** shows **Delivered**, **Read** and **Failed** on WhatsApp, once each (a replay of the same provider event adds nothing). | | |

---

## M20-03 · India SMS with DLT (MSG91, Gupshup) and UAE sender IDs

Practice mode only. India steps as the Owner of Lotus Retail, UAE steps as the Owner of Desert Bloom.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Lotus Retail: **Settings → Channels → SMS**, brand Lotus Kids. Choose **MSG91**, mode **Practice**, save; then set the failover to **Gupshup** (Practice). | Both saved. Switching MSG91 to **Live** with an auth key shows only the last 4 characters and a webhook address ending in `?token=…`. Put it back to Practice. | | |
| 3.2 | On the SMS channel, **Send a test** to `+91 98200 31676`, category **Promotional**, text "Diwali offer", without a DLT template id. | **Blocked** before any provider: the reasons name the missing DLT template id (and the registered wording). Nothing appears in the practice provider's log. | | |
| 3.3 | Send the same test with a registered DLT template (Content → DLT templates) and its exact wording. | Sent through the practice provider. | | |
| 3.4 | Desert Bloom: **Settings → Channels → SMS**. Edit the sender: add a name `AD-NEWSALE`, type Promotional. Save. | The sender names table has a **Registration** column: `AD-NEWSALE` **Not registered**, `AD-DESERT` **Approved**. | | |
| 3.5 | Send a promotional SMS test from `AD-NEWSALE` to a UAE number (`+971 50 123 4567`) during 07:00–21:00 Dubai time. | **Blocked**: "The sender ID AD-NEWSALE is not approved for promotional SMS in the UAE (registration: not registered)…". | | |
| 3.6 | Click **Register** on `AD-NEWSALE`, then **Record approval**. | Status **Waiting for approval**, then **Approved**. Audit log (type **Sender ID**) has both changes. | | |
| 3.7 | Send the promotional test again. | The sender-ID reason is gone (other UAE rules still apply: AD- prefix, local entity verified, window). | | |
| 3.8 | In **Practice tools**, simulate **Delivered** for one sent SMS and **Failed** for another. | The messages show Delivered / Failed; the contacts' timelines show **Delivered** / **Failed** on SMS, once each. | | |

---

## M20-12 · Channel fallback (WhatsApp → SMS and more)

Sign in as the Owner of Lotus Retail. Practice providers on Lotus Home (WhatsApp and SMS).

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 12.1 | Open **Settings → Sending → Fallback** and click **Add fallback rule**: brand Lotus Home, first channel **WhatsApp**, then **SMS**, Failed ticked, Cannot be reached ticked, minutes empty; WhatsApp template name `order_update`, the DLT template id of an approved DLT template and its exact wording. Save. | The rule is listed: "WhatsApp → SMS · Failed · Cannot be reached on this channel". Audit log (type **Fallback rule**) has a create entry. | | |
| 12.2 | Send a WhatsApp test with the `order_update` template to a contact with WhatsApp and SMS consent. In **Practice tools** simulate **Failed** for that message. | Within a few seconds (the job queue) an **SMS** with the mapped wording is sent to the same person. The SMS in Recent messages shows it stands in for the WhatsApp message. | | |
| 12.3 | Open the contact's **Timeline**. | WhatsApp **Failed**, then SMS **Sent**. | | |
| 12.4 | Simulate **Failed** again for the same WhatsApp message. | No second SMS (one fallback per message). | | |
| 12.5 | Look at the person's **Messages to this person** card. | The SMS did not add a marketing message to the count (same touch, because the WhatsApp message still holds its place: it failed by a delivery report, not at once). | | |
| 12.6 | Withdraw the contact's SMS consent; send another WhatsApp test and simulate Failed. | No SMS goes: the fallback met the Compliance guard (consent). | | |
| 12.6a | (Fix round 1) Set **Settings → Sending → Send rules** to 1 marketing message a day. Send the contact one marketing email, then a **marketing** WhatsApp that the practice provider fails at once. | No fallback SMS goes: the first message's place was released, so the SMS is a new touch and the Governor refuses it (cap of 1). Put the send rules back afterwards. | | |
| 12.6b | (Fix round 1) A marketing WhatsApp whose fallback SMS goes to an Indian number. | The SMS is **promotional**: it is scrubbed against NCPR and waits for 10:00–21:00 India time. | | |
| 12.6c | (Fix round 1) Add an **RCS → SMS** rule with a **Default wording** and **Default DLT template id**; fail an RCS message to an Indian contact. | The SMS goes with the default wording and DLT template id (RCS has no template name). | | |
| 12.7 | Remove the rule. | Gone from the list; audit log has a delete entry. | | |

---

## M20-04 · App push: FCM and APNs beside web push, tokens from the SDKs

Practice mode only, as the Owner of Desert Bloom. You need a Firebase service-account JSON and an Apple .p8 key **for practice only** — the developer team can make throw-away ones (`node -e` with `crypto.generateKeyPairSync`); never paste a real company key on this computer.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | **Settings → Channels → Push**, a Desert Bloom brand. Paste the practice service-account JSON under **Android (FCM) service account**; fill Key ID, Team ID, App bundle ID, choose **Sandbox**, paste the .p8 key. **Save**. | Saved. The facts show the service account "ends with ····" and its e-mail; the iOS key "ends with ····". Reloading the page never shows a key. | | |
| 4.2 | Paste `{"type":"service_account"}` as the service account and save. | Refused: the service-account field is marked invalid. | | |
| 4.3 | Click **Test Android keys**, then **Test iOS keys**. | Both **Passed** with "Practice: signed on this computer, nothing sent to Google or Apple". On a brand with no keys: **Not passed** — "No key is saved for this platform yet." | | |
| 4.4 | (Developer helper) Run the SDK example: `registerPushToken('<an FCM-like token>', 'android')` for a person the server already identified, with push permission given. | Answer `registered: true`. The person's consent shows **Push · Given** from the push prompt. Without push permission the call is refused; for an unknown person the answer is `not_identified` and nothing is kept. | | |
| 4.5 | Register a second token from the **same device**. | The first token is **expired**; the person has one active Android device. | | |
| 4.6 | **Campaigns → Push**: make a transactional push to a list with that person, schedule **Now**. | Sent to the Android and the iOS device through the practice provider; each delivery has a Compliance result (Allowed). | | |
| 4.7 | In the push report click **Simulate app opened**. | One delivery is opened; the person's timeline shows **Opened · Push**, and the event log has `push.opened`. Clicking again opens the next device only. | | |
| 4.8 | Register an Android token starting with `gone`, send a push again. | That delivery **Failed — subscription gone**; the token is expired. | | |
| 4.9 | Switch Arabic, then dark mode, then 390 px width on the Push settings. | Labels in Arabic, right to left; the test results and buttons stay readable. | | |

---

## M20-05 · RCS business messages

Practice mode only, as the Owner of Desert Bloom (UAE), between 09:00 and 18:00 Dubai time.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | **Settings → Channels → RCS**. On a brand, choose **Practice provider (this computer)**, agent name "Desert practice agent", **Save set-up**, then **Test connection**. | Status **Connected**. The facts show the provider, Practice mode and a webhook address ending in `/v1/channels/webhooks/<id>`. | | |
| 5.2 | Choose **Google RCS Business Messaging**, mode **Live**, agent id `desert_agent`, no key. Save. | Refused: the key is required. With a (practice) service-account JSON it saves and shows only "ends with ····". **Test connection** → **Test failed** "Live sending is off for this company". Switch back to the practice provider. | | |
| 5.3 | Make (or pick) a contact with a UAE mobile ending in **3** and no RCS consent. **Send a test**: Rich card, Promotional, title, text, image link, one "Open a link" and one "Suggested reply" button. | **Blocked** — "No consent for this channel". | | |
| 5.4 | Give the contact RCS consent (developer helper or consent record) and send again. | **Sent**; the message shows in **Last messages**; the contact timeline shows **Sent · RCS**. | | |
| 5.5 | In **Last messages** click **Delivered**, **Read**, then **Reply**. | The status moves to Delivered, Read, Replied; the timeline shows each once, the event log has `rcs.delivered`, `rcs.read`, `rcs.replied`. | | |
| 5.6 | Click **Reply STOP**. | The contact's RCS consent is **withdrawn** (consent history: STOP keyword). A new promotional RCS to them is blocked. | | |
| 5.7 | **Settings → Sending → Fallback**: add RCS → SMS (on failed and unreachable). Send an RCS test to a contact whose number ends in **9**. | **Failed — This number cannot receive RCS**; a fallback SMS is queued for the contact (Settings → Channels → SMS → Recent messages shows it marked as fallback for RCS, or it is blocked there by the SMS rules). | | |
| 5.8 | After 18:00 Dubai time, send a promotional RCS to the consented contact. | **Blocked** — outside the promotional hours. | | |
| 5.9 | Arabic, dark mode, 390 px. | The RCS tab, the card form and Last messages read right to left and stay usable on a phone. | | |

---

## M20-09 · Voice calls with an IVR menu

Sign in as the Owner of Desert Bloom (UAE). Use a time between 09:00 and 18:00 Dubai time for promotional calls.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 9.1 | Open **Settings → Channels → Voice**. For a brand choose provider **Twilio**, leave the fields empty and save. | Account SID and Caller ID are marked as needed. | | |
| 9.2 | Choose **Practice provider**, caller ID `+97145550101`, save, then **Test connection**. | Status **Connected**. The audit log (type **Channel provider**) has a create and a test entry. | | |
| 9.3 | **Make a test call** to a contact with a UAE mobile and no calls consent; Arabic, a short text. | The call is **Blocked**: consent for calls is missing. | | |
| 9.4 | Give the contact calls consent (contact page → Consent). Call again. | The call shows **Ringing**. | | |
| 9.5 | In the call's row click **Answered**, then **Pressed 1**, then **Pressed 1** again. | One new lead in **Leads** with source "Voice call (key 1)"; the second press makes no second lead. | | |
| 9.6 | Click **Pressed 2**. | The contact's calls consent is now **Withdrawn** (source: stop). A new test call is blocked. | | |
| 9.7 | Click **Call ended**. Open the contact's **Timeline**. | One "call completed" entry with its length. | | |
| 9.8 | Make a promotional test call after 18:00 Dubai time (or to a number on the DNCR list in practice: `+971501079190`). | Blocked: outside calling hours / on the do-not-call registry. | | |
| 9.9 | Switch the language to Hindi and give an https MP3 link instead of text. | The call is accepted; the row shows the recording link. | | |

---

## M20-10 · Direct mail through a print API

Sign in as the Owner of Lotus Retail.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 10.1 | Open **Settings → Channels → Direct mail**. For Lotus Home choose **Practice partner**, return name `Lotus Home`, address `12 MG Road`, city `Pune`, postal code `411001`, country `IN`, price `45`, currency `INR`. Save, then **Test connection**. | Status **Connected**; audit log has the set-up. | | |
| 10.2 | Open a contact (**Audience → a person**). In **Postal address** click **Add postal address**; leave line 1 empty and save. | "Address line 1" is marked as needed. | | |
| 10.3 | Fill line 1 `Flat 4, Lotus Towers`, city `Pune`, postal code `41100` (5 digits), country `IN`. Save. | The address shows on the profile. | | |
| 10.4 | Back in Direct mail, **Send a test piece**: that contact, Postcard, front `Namaste {{firstName}}!`, back `Visit {{brand}}`. Click **Show preview**. | The preview shows the person's first name and the brand name. | | |
| 10.5 | Click **Send a test piece**. | **Blocked**: the partner cannot deliver to this address (the PIN code is 5 digits). | | |
| 10.6 | Correct the postal code to `411001`, send again. | Blocked: consent missing (postal mail). Give the person postal consent (Consent → Postal mail) and send again: **Sent**. | | |
| 10.7 | In the piece's row click **Posted**, then **Delivered**. Open the person's **Timeline**. | "Sent" and "Delivered" entries on the Direct mail channel. | | |
| 10.8 | Send another piece and click **Returned**. Open the profile. | The postal address shows **Undeliverable**; a new piece is refused until the address is changed. | | |
| 10.9 | Pick a contact without any postal address and send a piece. | Refused: "This person has no complete postal address." | | |

---

## M20-06 · In-app messages through the SDKs

Sign in as the Owner of Lotus Retail. You need a **server** data source with a write key for Lotus Home (Settings → Data sources), a person identified through it (M21 guide step 1.7: user id `u-100`) and the SDK example page http://localhost:3200/sdk/in-app-example.html.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | Open **Campaigns → In-app messages** and click **New in-app message**. Brand Lotus Home, name `Diwali banner`, shown as **Pop-up**, kind **Service**, who sees it: every identified person. English title `Diwali offers`, text `20% off this week`, button `Shop`, button link `https://lotus.example/sale`; Arabic title and text too. Save. | The message is listed as **Draft**. Audit log (type **In-app message**) has a create entry. | | |
| 6.2 | Leave the Arabic title empty but fill the Arabic text; save. | "Title" in the Arabic part is marked as needed. Fill it and save again. | | |
| 6.3 | Click **Go live**. | Status **Live**. | | |
| 6.4 | Open the SDK example page, paste the write key and user id `u-100`, choose a language and click **In-app messages**. | The pop-up's text comes back (Arabic right to left when the language is Arabic). Asking again gives nothing: each person gets it once. | | |
| 6.5 | On the example page click **shown**, then **clicked** twice. | The message's numbers show 1 given · 1 shown · 1 clicked; the second click is not counted. The person's **Timeline** has "shown" and "clicked" on In-app. | | |
| 6.6 | Change the kind to **Promotional** for a new message and ask as a person without in-app consent. | Nothing is given (consent for in-app messages is missing). | | |
| 6.7 | **Pause** and then **End** the message. | Paused, then Ended; an ended message can no longer be edited. | | |

---

## M20-07 · Social publishing: TikTok and live connections

Sign in as the Owner of Lotus Retail. A short MP4 video is in the asset library for Lotus Home (Content → Assets → Upload).

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Open **Social media → Accounts → Connect account**. Brand Lotus Home, network **TikTok**, connection **Practice account**. | The scopes shown are `user.info.basic`, `video.publish`, `video.upload`; the note says no real network is contacted. | | |
| 7.2 | Click **Continue to the network**, pick the account, **Allow**. | Back on Accounts: a TikTok account `@lotushome…` (Connected, "renews by itself"); the audit log has the connection, without any token. | | |
| 7.3 | **New post**: choose only the TikTok account, text `Diwali lights for every room #diwali`, no media. | The TikTok version shows "A video is required"; **Send for approval** is refused. | | |
| 7.4 | Paste a caption of more than 2,200 characters. | "Too long" with 2,200 as the limit. Shorten it again. | | |
| 7.5 | Add the MP4 video, schedule it for 5 minutes from now and **Send for approval**. Sign in as the Manager and approve it in the Inbox. | The post shows **Scheduled** on the marketing calendar with the TikTok mark. | | |
| 7.6 | Wait for the time (the publisher runs every 15 seconds). | The post is **Published** with a link on `tiktok.mock.example`; the audit log has *publish*. | | |
| 7.7 | Switch the language to Arabic, then Hindi, and open Accounts and the post. | TikTok is named in each language; Arabic pages read right to left. | | |
| 7.8 | **Connect account** again: TikTok, connection **Live account**. | The window warns that live sending is off (and, on this test site, that only practice accounts can be connected). Click Continue: refused with that reason ("test site" on the pilot site, else "no developer app keys" or "Live sending is switched off"). Nothing opens at TikTok. | | |
| 7.9 | Choose **X** with **Live account** and Continue. | Refused: X has no live connection yet. | | |
| 7.10 | Open **Settings → Audit log**, filter *Social account*. | Each refused live connection is there as *refuse* with its reason. | | |

---

## M20-08 · Paid ads: TikTok Ads, YouTube through Google Ads, live connections

Sign in as the Owner of Lotus Retail.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | Open **Ads → Accounts → Connect account**. Brand Lotus Home, platform **TikTok ads**, connection **Practice account**, Continue. | The stand-in consent page for TikTok ads. | | |
| 8.2 | **Allow**, then pick the one advertiser account and add it. | The account shows **Connected** and the first sync ran: 2 campaigns. | | |
| 8.3 | Open **Ads → Campaigns**. | "Spark ads · Festive reels" and "Lead generation · Instant form" with spend in INR. | | |
| 8.4 | On the TikTok account click **Sync now**. | Last sync is now; the audit log has the sync. | | |
| 8.5 | Connect a **Google Ads** practice account and pick the one ending in "· YouTube". | Its campaign "Video · Festive on YouTube" shows the account as **YouTube (Google Ads)**. | | |
| 8.6 | Switch the language to Arabic, then Hindi. | The platform names and the connect window are translated; Arabic reads right to left. | | |
| 8.7 | **Connect account** → TikTok ads → **Live account**. | The window warns that live sending is off (and, on this test site, that only practice accounts can be connected). Continue: refused with the reason; nothing opens at TikTok. | | |
| 8.8 | Open **Settings → Audit log**, filter *Ad account*. | The refused live connection is there as *refuse* with its reason. | | |

---

## M20-13 · Throughput: 1 million messages an hour through the Governor

On this computer (never the test site's database). Needs the database and Redis running.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 13.1 | Run `pnpm --filter @whin-mkt/api build`, then `pnpm load:test --only channels`. | It makes or tops up `<your database>_load` with "Load Test Co" companies and generated people, then prints the channels line and three Pass/Fail lines. | | |
| 13.2 | Read the three lines. | Messages per hour ≥ 1,000,000 (Pass), Send Governor decision p95 ≤ 100 ms (Pass), correctness 0: over the cap 0, duplicates 0, handed twice 0, ledger = handed (Pass). | | |
| 13.3 | Open the report named on the last line (`qa/load/reports/…md`). | Machine, data size, the table, the rules used, and outcomes per channel (allowed, cap reached, duplicate); WhatsApp, SMS, push, RCS and email all have messages handed over. | | |
| 13.4 | Sign in to Platform admin, open **Background work** and scroll to **Speed tests**. | A section "Sending through the Send Governor" with the run's time and machine and the three measures against their targets (Pass). | | |
| 13.5 | Switch the language to Arabic, then Hindi. | The section and measure names are translated; Arabic reads right to left. | | |
| 13.6 | Run it again with `--workers 1 --messages 20000`. | A new run replaces the one shown; all three still Pass. | | |
| 13.7 | Run `pnpm --filter @whin-mkt/api exec vitest run src/modules/channels/governor-concurrency.test.ts`. | 2 tests pass (concurrent admissions never exceed the cap; one key goes once). | | |

---

## M20-14 · Deliverability: warm-up, rates, the promotional pause

Sign in as the Owner of Lotus Retail.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 14.1 | Open **Settings → Channels → Email** for Lotus Kids; choose **Dedicated IP**, save. Add a sending domain and verify it (the practice DNS check). | The domain shows a warm-up: day 1 of 14, **50** emails today. | | |
| 14.2 | Send a promotional email to a segment of more than 50 people from Lotus Kids today. | 50 go out today; the rest show **Waiting** and go out tomorrow (none are dropped). | | |
| 14.3 | Open **Settings → Sending → Deliverability**. | Each brand with an email set-up: sent, delivered, hard bounces and complaints for 7 days, the IP (Dedicated for Lotus Kids), the domain's warm-up day and today's cap, Google and Microsoft reputation (practice feed), WhatsApp quality and SMS delivered. | | |
| 14.4 | For Lotus Kids type the pool name `whin-lotus-1` and **Save IP**. | "IP saved"; the IP line reads "Dedicated: whin-lotus-1"; the audit log has it. | | |
| 14.5 | For a practice set-up click **Simulate 1,000 emails with 5 complaints**. | Complaints 0.5 % "over the pause line"; the brand shows **Promotional email paused: complaints**; reputation turns Bad / Red. | | |
| 14.6 | Open the **Inbox** (as the Owner, then as the Marketing manager). | "Promotional email paused" with the rate and the pause line. A Marketer does not see it. | | |
| 14.7 | Try to send a promotional email from that brand. Then send a transactional one. | The promotional send is refused ("paused for its complaint or bounce rate"); the transactional one goes. | | |
| 14.8 | Back in Deliverability click **Resume promotional email**. | "Promotional email resumed"; the counts start afresh; the Inbox alert is closed; the audit log has *pause* (system) and *resume* (you). | | |
| 14.9 | Switch to Arabic, then Hindi. | The card is translated; Arabic reads right to left; numbers keep the company's grouping. | | |

---

## M20-11 · Send Governor: one frequency cap across all channels, quiet hours in the person's own time, dedup

Sign in as the Owner of Lotus Retail. Use contacts with email and SMS consent (for example the sample contacts). Practice providers only.

| # | Step | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 11.1 | Open **Settings → Sending**. | Under **Live sending** there is a **Send rules** card, status **Off**, with the recommended rules (3 in 24 hours, 10 in 7 days, quiet hours 21:00–09:00, no duplicates within 24 hours) and "Decisions in the last 7 days". | | |
| 11.2 | Tick **Use the caps and quiet hours**, set **Marketing messages per person in 24 hours** to `1`, untick **Quiet hours**, click **Save send rules**. | "Send rules saved"; status **On**. Settings → Audit log has a **Send rules** entry with before and after. | | |
| 11.3 | Make a list with one contact (e.g. Priya). Send a promotional **email** to that list (Campaigns → Email → new send → Send now). | The email arrives in the test mailbox. Priya's profile → **Messages to this person** shows **1 of 10** this week and **1 of 1** in 24 hours. | | |
| 11.4 | Now send a promotional **SMS broadcast** to the same list. | The broadcast finishes with Priya **skipped / blocked**: "This person already got 1 marketing messages in the last 24 hours, across all channels (the company's limit is 1)." | | |
| 11.5 | Send a **transactional / service** message to Priya (e.g. an SMS test send with category Service). | It goes: service messages are not capped. | | |
| 11.6 | Open another contact's profile. In **Messages to this person**, type `Asia/Dubai` in **Their time zone** and click **Save time zone**. Then type `Mars/Base` and save. | First: "Time zone saved", the time zone shows Asia/Dubai (audit log: contact change). Second: "This is not a time zone name". | | |
| 11.7 | In Send rules, set the 24-hour cap back to `3`, tick **Quiet hours** and set them so that **now in Dubai** is inside them (e.g. Dubai time now 14:10 → quiet 14:00 to 15:00). Save. Send a promotional email to a list holding only the Dubai contact. | The email does **not** go now: the message waits (status queued, reason "governor_quiet_hours") and goes out after the quiet hours end in Dubai. A contact without a time zone (India) in the same send goes at once. | | |
| 11.8 | Start the same SMS broadcast twice to the same list within a few minutes (or re-run it). | The second time each person is refused: "The same message already went to this person in the last 24 hours. It is not sent twice." | | |
| 11.9 | Back on Settings → Sending. | **Decisions in the last 7 days** counts allowed, waiting and blocked messages, with one line per reason (Over the 24-hour cap, Quiet hours, Duplicate). | | |
| 11.10 | Sign in as the Viewer. Open Settings → Sending. | The rules are shown read-only ("Only people who may change company settings can change these rules"). | | |
| 11.10a | (Fix round 1) With the rules on, open a journey with an email and a push step and use **Test with a contact** for a person. Then open the person's **Messages to this person** card. | The test shows what would happen; the card's counts do not change (a test only looks). | | |
| 11.10b | (Fix round 1) Let a journey push step run for a person while it cannot go out (for example: the brand's push set-up is **Live** while the company's **Live sending** switch is off). | The step shows **Failed** and the person's **Messages to this person** count does not go up. | | |
| 11.11 | As Owner, untick **Use the caps and quiet hours** and save (leave the rules off after the test). | Status **Off**. | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Settings → Sending | | | | | | | | |
| Contact profile → Messages to this person | | | | | | | | |
