# M21 · Customer data platform — hand-testing guide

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
3. You need a terminal for `curl` (the Events API is called by servers and apps, not by people). In the commands below replace `KEY` with the write key you copied.

---

## M21-01 · Events API with write keys

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open **Settings → Data sources**. | The page explains the Events API, says website and app keys are public, shows **Send events to** `http://localhost:4200/v1/public/cdp/batch` and the limits (100 events, 500 KB, 1200 requests a minute). The list is empty. | | |
| 1.2 | **Add a source**: name `Shop backend`, platform **Server**, **New people belong to** = Lotus Home. Add. | A window shows the key `whcdp_…` once, with the address and the header `Authorization: Bearer whcdp_…`. After **I have copied it** the list shows the source, its key's first letters and **Secret key**, status **Active**. | | |
| 1.3 | **Add a source**: name `Website`, platform **Website (JavaScript)**, allowed websites `https://shop.lotus.example`. Copy its key (call it `JSKEY`). | Listed with **Public key**. | | |
| 1.4 | In a terminal: `curl -s -X POST http://localhost:4200/v1/public/cdp/events -H "Authorization: Bearer KEY" -H "Content-Type: application/json" -d '{"type":"track","event":"Viewed Pricing","anonymousId":"anon-12345678"}'` | Answer `{"received":1,"kept":0,"counted":1,…}`: without consent the event is only counted (India requires analytics consent). | | |
| 1.5 | Same, adding `"context":{"consent":{"analytics":true}}` and `"properties":{"plan":"pro","email":"asha@example.com"}`. | `"kept":1`. In the app, the source's **Kept today** goes up. Row menu → **Live events** shows `Viewed Pricing · track · Anonymous` with the property names `plan, email` (no values). | | |
| 1.6 | Send 1.5 again with `"messageId":"m-1"` twice. | The first answer says `"kept":1`, the second `"duplicates":1`. | | |
| 1.7 | Identify a new person from the server: `-d '{"type":"identify","userId":"u-100","traits":{"email":"meera.test@example.com","firstName":"Meera"},"context":{"consent":{"analytics":true,"marketing":true}}}'` | `"kept":1`. **Audience** now has **Meera** (source `events_api`, brand Lotus Home). | | |
| 1.8 | Send a page view for her: `-d '{"type":"page","userId":"u-100","properties":{"path":"/pricing"},"context":{"consent":{"analytics":true,"marketing":true}}}'` | Meera's timeline shows a page view of `/pricing` (web). | | |
| 1.9 | With `JSKEY` (body key, website): `curl -s -X POST http://localhost:4200/v1/public/cdp/events -H "Origin: https://shop.lotus.example" -H "Content-Type: text/plain" -d '{"writeKey":"JSKEY","type":"identify","anonymousId":"anon-87654321","traits":{"email":"meera.test@example.com"},"context":{"consent":{"analytics":true,"marketing":true}}}'` | Kept, but **not** linked to Meera: a public key never finds a person by email. | | |
| 1.10 | Same with `-H "Origin: https://evil.example"`. | 403 with "This website is not allowed to send events with this write key." | | |
| 1.11 | Same as 1.9 with `-H "Sec-GPC: 1"`. | `"refused":[{"index":0,"reason":"privacy_signal"}]`; the live list shows **Browser asked not to be tracked: 1** under **Refused today**. | | |
| 1.12 | Send a batch of 101 events, or a body over 500 KB. | 413 with "Too many events in one request: send at most 100." / "The request is too large." | | |
| 1.13 | Row menu → **Revoke** on `Shop backend`, confirm; send 1.4 again. | The source shows **Revoked**; the API answers 401 "This write key is not valid…". **Settings → Audit log** lists the source's create and revoke. | | |
| 1.14 | Sign in as the viewer (`viewer@lotusretail.test`) and open **Settings → Data sources**. | The list is visible, with no **Add a source** and no **Revoke**. | | |

**Fix round 1** (review issues 1, 3, 9, 10, 11). Do these after 1.8 (Meera is joined to `u-100` by the server key) and before 1.13:

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.15 | With `JSKEY` and a **new** browser id, send Meera's user id: `-H "Origin: https://shop.lotus.example" -H "Content-Type: text/plain" -d '{"writeKey":"JSKEY","type":"track","event":"Hijack","userId":"u-100","anonymousId":"anon-stranger1","context":{"consent":{"analytics":true,"marketing":true}}}'` | `"kept":1`, but Meera's timeline, segments and Identity card do **not** change: a website key cannot reach a person by a user id from a browser the server never joined to them. The live list shows the event as **Anonymous** (not known). | | |
| 1.16 | Send 50 batches of 100 events in a minute with `JSKEY` (a small loop), then one event with a server key. | After about 30,000 website / app events in a minute the website key gets 429; the **server** key still answers 200 (each kind of key has its own company budget, counted in events). | | |
| 1.17 | Open the privacy request for Meera, erase her (as in M01-05), then look in the database (`SELECT count(*) FROM cdp.events WHERE user_id = 'u-100'`). | 0: the waiting event from 1.15 went with her. | | |

---

## M21-02 · SDKs: JavaScript, iOS, Android, Flutter, React Native

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | **Settings → Data sources → Add a source**: name `Shop site`, platform **Website (JavaScript)**, allowed websites `http://localhost:3200`. | The key window shows a **website snippet** that loads `http://localhost:3200/sdk/whin-cdp.js` and sends to `http://localhost:3200/api/v1/public/cdp/batch`, with the key filled in. | | |
| 2.2 | Open `http://localhost:3200/sdk/whin-cdp.js` in the browser. | A JavaScript file starting with a "WHIN-MKT CDP SDK" comment; no sign-in page. | | |
| 2.3 | On any page of `http://localhost:3200`, open the browser console and paste: `const { createBrowserClient } = await import('/sdk/whin-cdp.js'); const w = createBrowserClient({ writeKey: 'KEY', endpoint: '/api/v1/public/cdp/batch', flushAt: 1 }); await w.track('No consent yet'); await w.consent({ analytics: true }); await w.page(); await w.track('Added To Cart', { sku: 'A-1' });` | In the source's **Live events** you see the page view and **Added To Cart**; the first event is only counted (the numbers show it, the list does not). Local storage holds `whin_cdp_anonymous_id` only after the consent call. | | |
| 2.4 | Same console: `await w.consent({ analytics: false })`. | `whin_cdp_anonymous_id` and `whin_cdp_consent` disappear from local storage. | | |
| 2.5 | Turn on Global Privacy Control in the browser (or a privacy extension) and repeat 2.3. | Nothing new is kept. | | |
| 2.6 | With a **Server** key: `cd packages/cdp-sdk && WHIN_CDP_KEY=KEY node --experimental-strip-types examples/server.ts`. | "Sent." In **Audience → Contacts**, `asha.example@example.com` exists with **Order Placed** on her timeline. | | |
| 2.7 | On a Mac: `cd packages/cdp-sdk/native/ios && swift run WhinCdpChecks`. | "All checks passed." | | |
| 2.8 | Read `packages/cdp-sdk/README.md`. | Usage for website, Node, React Native, iOS, Android and Flutter, and the consent table. Android and Flutter say they are not built here (WD-250). | | |

---

## M21-03 · Identity graph with explainable probabilistic matching

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Signed in as the owner (`owner@lotusretail.test`), **Audience → Add contact**: Neha Verma, `neha.verma@gmail.com`, phone `9800011122`, city Pune, brand Lotus Home. | Saved. | | |
| 3.2 | Add another: first name `Verma`, last name `Neha`, `nehaverma+shop@gmail.com`, phone `9800033344`, WhatsApp `9800011122`, city Pune, brand Lotus Kids. | Saved (no duplicate warning: the email and phone differ). | | |
| 3.3 | Wait a few seconds, then **Audience → Possible matches**. | One pair, **Score 100**, "Found when the profile changed", with the reasons: Same phone or WhatsApp number +60, Same mailbox written differently +40, Same name +25, Same city +5. Neither contact was merged. | | |
| 3.4 | Open Neha Verma. | An **Identity** card lists her email and phone (from, first seen) and, under Linked profiles, "Verma Neha · Possible match · score 100", with **Review possible matches**. | | |
| 3.5 | Sign in as the agency person (`agency@example.test`, company Lotus Retail; Lotus Home only), open Neha Verma. | The linked profile shows a masked email (`n***@gmail.com`) and phone, no link, and "Another brand's profile: details are hidden." **Possible matches** does not list the pair. | | |
| 3.6 | Back as the owner, set **Show matches scoring at least** to `120` and Save. | "Enter a whole number from 50 to 100." Then `60` saves; **Settings → Audit log** shows the threshold change. Set it back to 85. | | |
| 3.7 | On the pair, **Not the same person**. Then **Check now**. | The pair disappears and does not come back. The audit log has the decision. | | |
| 3.8 | Add Imran Sheikh (`imran.s@gmail.com`, phone `9800055566`, Mumbai, Lotus Home) and Imran Shaikh (`imrans@gmail.com`, WhatsApp `9800055566`, Mumbai, Lotus Home). Click **Check now**. | A pair at score 100 with Same phone, Same mailbox, Very similar name, Same city. | | |
| 3.9 | **Keep Imran Sheikh**, confirm **Merge**. | "Merged into Imran Sheikh." Imran Shaikh is archived; Imran Sheikh's Identity card shows Imran Shaikh as "Merged into this profile"; the audit log shows the merge and the decision. | | |
| 3.10 | With a server key (M21-01), identify Neha with a device: `curl -s -X POST http://localhost:4200/v1/public/cdp/events -H "Authorization: Bearer KEY" -H "Content-Type: application/json" -d '{"type":"identify","userId":"u-neha","anonymousId":"anon-neha-0001","traits":{"email":"neha.verma@gmail.com"},"context":{"device":{"id":"device-neha-0001"},"consent":{"analytics":true,"marketing":true}}}'` | Her Identity card adds **User id** `u-neha` (from your source, first seen now), **Browser or app install** and **Device** (each a short code, never the raw id). | | |
| 3.11 | Sign in as the viewer and open `/audience/matches`. | No access (the Viewer role has no contacts:view). | | |

---

## M21-04 · Merge and unmerge, reversible and audited

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | Add Sara (`sara.test@example.in`, WhatsApp `9700011122`, no phone, Pune, tag `vip`) and Sarah (`sarah.test@example.in`, phone `9700011122`, Delhi, tag `webinar`). On Sarah: add a note on the timeline, record email consent **given**, and add her to a static list. | Saved. | | |
| 4.2 | **Audience → Possible duplicates**: the pair is listed (same phone). Click **Keep Sara** and confirm. | Sara has Sarah's phone, both tags, Sarah's note and the list; Sara's email consent shows **given** (copied). Sarah is archived ("Merged into…"). | | |
| 4.3 | Open Sara → **Merge history**. | One entry: "Merged into this profile: Sarah", Merged, how and when, by you, "Moved: … timeline events, … identifiers, 1 lists; 1 consent records copied", and **Undo merge**. Sarah's own page shows "This profile was merged into Sara" with no Undo. Sarah's timeline shows "Merged into another contact". | | |
| 4.4 | Change Sara's city to Mumbai. Record WhatsApp consent **withdrawn** on Sara. | Saved. | | |
| 4.5 | Sign in as the viewer and try to open Sara. | No access (no contacts:view). | | |
| 4.6 | As the owner, Sara → **Undo merge**, read the confirmation, confirm. | "Sarah is a separate contact again." and "Changed since the merge and kept: City". Sara: Mumbai, no phone, tag `vip` only, email consent **withdrawn** (the copied "given" was Sarah's; Sara had no earlier choice). Sarah: active again, Delhi, her phone, tag `webinar`, her note and the list back, email **given**, WhatsApp **withdrawn** (the withdrawal after the merge counts for both). Both timelines show "Merge undone". | | |
| 4.7 | **Settings → Audit log**. | A merge entry for Sara, and unmerge entries for Sara and Sarah. The copied consent records are still in Sara's consent history. | | |
| 4.8 | Add Anil, Bina and Chet. Merge Anil into Bina, then Chet into Bina. In Bina's Merge history try to undo the Anil merge. | No Undo button on it: "Undo the later merge with Chet first." Undo Chet's merge, then Anil's: both work. | | |
| 4.9 | Merge a pair from **Possible matches** (M21-03 step 3.8) and undo it from the survivor's Merge history. | The history says "From possible matches"; after the undo the pair is not suggested again. | | |

**Fix round 1** (review issue 2):

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.10 | After 4.6, erase Sarah (**Privacy → New request**, erasure, then **Erase** with `ERASE`). Open Sara → **Merge history**. | The entry stays (who merged, when) but has no **Undo merge**; Sara's "Merged" and "Merge undone" timeline entries that named Sarah show as erased. **Settings → Audit log**: the erase entry says **Merge records cleared: 1**. | | |

## M21-05 · B2B accounts: companies, buying committee, account score

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | Add three contacts with work emails at `acmeretail.in` (Ravi, Meena, Arjun) and one with a Gmail address. Open **Audience → Accounts**. | Under "Suggested from work email domains": `acmeretail.in`, 3 people with example names. gmail.com is never suggested. | | |
| 5.2 | Click **Create account** on the suggestion, set Industry Retail and Size 51–200, save. | The account page opens; the three people are listed "By email domain" with role Unknown. | | |
| 5.3 | Try to add an account with domain `gmail.com`, then one with `acmeretail.in` again. | "A free email domain (like gmail.com) cannot be an account’s domain." and "Another account already has this domain." | | |
| 5.4 | Set Ravi to Decision maker and Meena to Champion. | Buying committee shows the counts; "Missing roles: Influencer, User". The score and its four parts (lead scores, engagement, committee, engaged people) update, each with its points. | | |
| 5.5 | Add a new contact `kiran@acmeretail.in`. Open the account again. | Kiran has joined by email domain. | | |
| 5.6 | **Add a person**: search the Gmail contact and add them. Then try to add Ravi to a second account. | The Gmail contact joins "Added by hand". Ravi: "This contact is already in another account. Remove them there first." | | |
| 5.7 | **Audience → Segments → New segment**: condition **B2B account**, role Decision maker, score at least 1. Preview. | Ravi is matched. | | |
| 5.8 | Merge Arjun into Meena (Possible duplicates or by hand), then undo it from Meena's Merge history. | Account membership follows the person and comes back after the undo. | | |
| 5.9 | As the viewer, open **Audience → Accounts**. | No access. | | |
| 5.10 | As the owner, **Delete account**, confirm. Check **Settings → Audit log**. | The account is gone; the contacts stay. The audit log shows the account and member changes. | | |
| 5.11 | Switch to Arabic and Hindi. | The Accounts list, account page and committee roles are translated; Arabic is right to left. | | |

## M21-06 · Real-time segments

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | Set up website tracking (Settings → Website tracking) with the script on a test page, or a JavaScript data source (M21-01). Make sure a contact with **email consent given** is identified on it (fill the site's form or send an identify). | The contact's timeline shows their page views. | | |
| 6.2 | **Audience → Segments → New segment**. Condition **Viewed a page (website or app)**, Did, **In the last minutes** 10, **Page path starts with** `/pricing`. Save. | The segment shows the **Real-time** chip and a **Real-time** card (members now 0). In the Segments list it has a Real-time chip. | | |
| 6.3 | As the identified contact, open `/pricing` on the test page. Watch the segment page. | Within a few seconds (the card refreshes every 15 seconds; reload to see it at once) Members now is 1 and Joined in the last hour is 1. "Event to membership" shows a median and a 95th percentile under 5 s. The contact's timeline shows "Joined segment". | | |
| 6.4 | Open `/blog` as another identified contact, and `/pricing` as a contact without email consent. | Neither joins. | | |
| 6.5 | Wait 10 minutes after the `/pricing` view. | Within 15 seconds of the window passing the contact leaves: Members now 0, Left in the last hour 1, "Left segment" on the timeline. | | |
| 6.6 | Make a journey that starts on **segment join** of this segment (M09) and repeat step 6.3 with a new view. | The contact is enrolled in the journey right after joining. | | |
| 6.7 | New segment with **Website, app or Events API event**, **Event name** `trial_started`, **Property** `plan` = `pro`, last 30 minutes. Send a track event `trial_started` with property `plan: pro` for an identified person from the data source (as in M21-01 step 1.4). | The preview counts the person. | | |
| 6.8 | Try **In the last minutes** 2000. | Refused (1 to 1,440). | | |
| 6.9 | Edit the segment and clear the minutes. Save. | The Real-time chip and card go away. | | |
| 6.10 | As the viewer, open the real-time segment. | The page and its Real-time card are visible read-only. | | |
| 6.11 | Switch to Arabic and Hindi. | The new fields, the chip and the card are translated; Arabic is right to left. | | |

**Fix round 1** (review issues 5 and 6):

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.12 | Make a real-time segment with **in the last 30 minutes** and a journey that starts when someone joins it. Stop the API (`pnpm stop:all`), make the person view the page (or send the event) and wait 12 minutes, then `pnpm start:all`. | Within seconds of the start the person joins the segment (the 12-minute backlog is inside the 30-minute window), and the journey starts for them **once**. | | |

## M21-07 · AI profile summary

Uses the fake AI provider on localhost (Settings → AI & agents: the Audience agent on).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Take a contact with a company name, email consent **given**, **profiling consent given**, a few page views (`/pricing`) and a website event (steps 6.1–6.7), and in a B2B account (step 5.2). Open the contact. | A **Profile summary** card with "Summarise". | | |
| 7.2 | Click **Summarise**. | An **AI summary** chip with 3–5 sentences: company and account role, interests (`/pricing`, the event), engagement trend with numbers, consent, lead / predicted scores if any, and a next step. Below: "Sources: …" and "Made by the Audience agent on <time>; every number was checked". **Why?** says only masked facts were sent. | | |
| 7.3 | Read the summary text. | It holds no email address or phone number; the person's name is not needed to understand it. (The API test checks that the model never receives the name, email or phone.) | | |
| 7.4 | Reload the contact page. | The same summary appears at once (cached); clicking Summarise again does not change the time unless **Summarise again** is used. | | |
| 7.5 | Edit the contact's city and save. Reload. | The summary is gone (the profile changed); Summarise makes a new one. | | |
| 7.6 | Switch your language to Hindi, then Arabic, and summarise. | The sentences are in Hindi / Arabic (right to left), each language cached on its own. | | |
| 7.7 | Take a contact **without profiling consent** and summarise. | No pages, events or scores in the text; "No profiling consent: only service facts…" under Why?. | | |
| 7.8 | Click Summarise again more than 20 times in a few minutes. | Refused: "You used this AI feature many times in a short time…"; other people are not affected. | | |
| 7.9 | Sign in as the viewer and open a contact. | No access (no contacts:view). | | |
| 7.10 | Turn the Audience agent off and summarise. | Refused: "This agent is switched off…". | | |

**Fix round 1** (review issues 4 and 8): nothing new to click. The number check now also reads Persian digits (۰–۹) and the Arabic decimal (٫) and thousands (٬) separators, and a summary is shown from the cache only when the person's facts are still the ones it was made from (automated tests cover both).

## M21-08 · Speed tests: lookup, real-time refresh, batch

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | In a terminal: `pnpm --filter @whin-mkt/api build`, then `pnpm load:test --only cdp --companies 1 --people 100000 --samples 1000 --rt-events 500 --cdp-events 200000`. | It creates `<your database>_load` with generated people only, runs the three CDP measures and prints Pass / Fail for each; a report is written to `qa/load/reports/`. | | |
| 8.2 | Read the printed lines. | Lookup p95 under 50 ms on 100,000 profiles, real-time p95 under 5 s at 50 events a second with every person joined, 1 million batch events in under 15 minutes (extrapolated from the run). Compare with the Mac numbers in `qa/load/README.md`. | | |
| 8.3 | Sign in to **Platform admin › Background work**. | A **Speed tests (last load test)** card: "Customer data platform" first, with each measure, result, target, data size and Pass / Fail, and when and where it ran. | | |
| 8.4 | `pnpm test`. | Includes the small CDP speed guards (`cdp-speed.test.ts`), which pass. | | |
| 8.5 | As the owner of your company, in a terminal with your session (or in the browser address bar): `/v1/identity/lookup?email=<a contact's email>`. | The contact's id and profile summary. With no identifier or two of them: refused; as the viewer: no access. | | |
| 8.6 | Platform admin in Arabic and Hindi. | The card is translated. | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Settings → Data sources | | | | | | | | |
| Audience → Possible matches | | | | | | | | |
| Contact → Identity card | | | | | | | | |
| Contact → Merge history | | | | | | | | |
| Audience → Accounts | | | | | | | | |
| Account page | | | | | | | | |
| Segment → Real-time card and minute-window fields | | | | | | | | |
| Contact → Profile summary (AI chip) | | | | | | | | |
| Platform admin → Background work → Speed tests | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
