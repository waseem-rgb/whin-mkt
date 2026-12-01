# M00 · Foundation and app shell — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |

## Before you start

1. Install Node.js 24 (`node -v`), pnpm 10 (`pnpm -v`) and Docker Desktop, and start Docker Desktop.
2. In the repo folder run `pnpm install` (first time only), then `pnpm start:all`.
3. Open http://localhost:3200 (the WHIN-MKT app) and http://localhost:5180 (the build workspace).

---

## M00-01 · Repository, local environment and build tracker

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Run `pnpm start:all` in a terminal | Prints the web app, API, workspace and test mailbox addresses, then "WHIN-MKT workspace running on http://localhost:5180"; no errors | | |
| 1.2 | Open http://localhost:5180 | Home shows "WHIN-MKT local workspace", progress bar, current module M00, next story M00-02, and 6 tiles | | |
| 1.3 | Open http://localhost:5180/api/health | JSON with `"status":"ok"`, `"app":"whin-mkt-workspace"` and a version | | |
| 1.4 | Click **Build tracker** | 3 figure cards; 18 module cards M00–M17; table of 98 stories; M00-01 shows **Done** | | |
| 1.5 | Click module card **M07** | Table shows only the 8 M07 stories; card is highlighted; click again shows all | | |
| 1.6 | Type `consent` in Search stories | Only stories mentioning consent remain; typing keeps focus in the box | | |
| 1.7 | Choose status **Done** in the filter | Only M00-01 remains | | |
| 1.8 | Click story **M07-06** | Side sheet shows the story, 4 acceptance criteria (AD- sender, promotional window from the country pack …), commands and a link to the hand-test guide; Esc closes it | | |
| 1.9 | Click **Requirements** in the header | Requirements document renders with headings and tables; left list of documents; links to other .md files open in the viewer | | |
| 1.10 | Click **Prototype** | The clickable WHIN-MKT prototype opens; Menu shows all apps | | |
| 1.11 | Press the moon button | Local pages switch to dark; reload keeps dark | | |
| 1.12 | In a second terminal run `pnpm tracker` | Prints "1/98 stories done", one line per module, current module M00 and next story M00-02; `tracker/TRACKER.md` updated | | |
| 1.13 | Run `pnpm story start M01-01` | Refused with "Module gate: finish M00 before starting M01-01" | | |
| 1.14 | Run `pnpm story next` | Shows M00-02 with its acceptance criteria and the start command | | |
| 1.15 | Run `pnpm module review M00` | Refused, listing the M00 stories that are not built yet | | |
| 1.16 | Run `pnpm test` | Ends with "✓ All tests passed." | | |
| 1.17 | Stop with Ctrl+C, set `WORKSPACE_PORT=5190` in `.env`, run `pnpm start:all` again | The workspace runs on http://localhost:5190 (set it back to 5180 afterwards) | | |

## Matrix checks (local pages)

| Check | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- |
| Home | | | | | |
| Build tracker | | | | | |
| Docs viewer | | | | | |
| WHIN-MKT Home and shell | | | | | |
| Menu drawer | | | | | |

## M00-02 · Production stack decision and project skeleton

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | With `pnpm start:all` running, open http://localhost:3200 | Page "WHIN-MKT" with a **System status** card: Web app, API and Database each show a green **Running** chip with a tick icon | | |
| 2.2 | Make the window narrow (phone width, about 390 px) | The card fills the width; nothing is cut off or overlaps | | |
| 2.3 | Open http://localhost:4200/health | `{"status":"ok","app":"whin-mkt-api","checks":{"database":"ok"}}` | | |
| 2.4 | Open http://localhost:3200/api/health | The same answer, through the web app | | |
| 2.5 | Open http://localhost:3200/api/v1/nothing-here | An error answer: `"code":"not_found"`, "We could not find what you asked for." and a `requestId` | | |
| 2.6 | In a second terminal run `docker compose stop postgres`, then reload http://localhost:3200 | **Database** shows a red **Failed** chip; Web app and API still **Running**. Then `docker compose start postgres` and reload: all **Running** again | | |
| 2.7 | Run `pnpm db:migrate` | "Database is up to date." with no errors (running it twice is fine) | | |
| 2.8 | Open http://localhost:8026 | The Mailpit test mailbox opens (empty for now) | | |
| 2.9 | Start WHIN-Finance too (`pnpm start:all` in `~/Projects/whinora-finance`) | Both run at the same time: Finance on :3000, WHIN-MKT on :3200 | | |
| 2.10 | Run `pnpm stop:all` in the WHIN-MKT folder | WHIN-MKT stops; WHIN-Finance (if running) keeps running | | |
| 2.11 | Open `docs/adr/0001-stack.md` in the docs viewer (http://localhost:5180/docs.html) | Status says **Accepted**, with the stack table and the ports table | | |

## M00-03 · WHIN app shell

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Open http://localhost:3200 on a wide screen (1440 px) | Dark navy header: **Menu** pill, the **whin MKT** logo (MKT on the amber box), a centred **Search apps** pill, the Inbox icon and a round avatar **G** (Guest). Below: the navy Home hero "Your marketing, from budget to ROI" and the **Top apps** card | | |
| 3.2 | Click **Menu** | A drawer opens from the start side: search box, **Favourites**, then the groups My work · Plan · Create · Audience · Channels · Automate · Insights · Administration. Apps not built yet say **Coming soon** in their description and cannot be opened (Tab skips them; the arrow keys reach them). Pressing Tab repeatedly stays inside the drawer | | |
| 3.3 | In the drawer type `whats` | Only **WhatsApp, SMS & push** remains. Type `zzz`: "No apps match “zzz”" | | |
| 3.4 | Clear the search; under **My work** click the star next to **Inbox** | Inbox is added to Favourites (top of the drawer and on Home's Top apps). Reload: still there | | |
| 3.4b | In **Favourites** click the star next to **Campaigns** | Campaigns leaves Favourites and Home's Top apps; reload: still gone. Star it again to bring it back | | |
| 3.5 | Press **Esc** | The drawer closes and focus returns to the Menu pill | | |
| 3.6 | Click the **Search apps** pill in the header | The Menu opens with the cursor in its search box | | |
| 3.6b | On Home click the **Campaigns** tile | The Menu opens (Campaigns is not built yet). Typing http://localhost:3200/campaigns in the address bar shows a "not found" page | | |
| 3.7 | Click the Inbox icon | The Inbox page: "Nothing waiting for you" | | |
| 3.8 | Click the avatar **G**, choose **Dark** | The whole app turns dark at once; reload keeps dark. Choose **System**: follows the computer's setting | | |
| 3.9 | In the avatar menu choose **العربية** | Everything mirrors: Menu pill and logo on the right, avatar on the left; the drawer opens from the right | | |
| 3.9b | In the avatar menu choose **हिन्दी** | Menu, app names and Home are in Hindi; WHIN-MKT and app codes (CRM, SMS) stay in Latin letters | | |
| 3.10 | Tablet width (834 px) | The centred search pill is replaced by a search icon (centred in its circle) next to the Inbox icon | | |
| 3.11 | Phone width (390 px) | No Menu pill in the header; a bottom tab bar with **Home**, **Inbox** and **Menu**; nothing hidden under the tab bar when scrolled to the bottom | | |
| 3.12 | On the phone, tap **Menu** in the tab bar | The Menu drawer opens | | |

## M00-07 · Country-pack engine

The engine has no screen yet (screens use it from M01 and M07); test it in the browser and with `curl` in a terminal, with `pnpm start:all` running. Two requests are used below; copy each into a terminal as one command.

**Request A**: a UAE promotional SMS from sender `SALE` at 22:30 Dubai time, with consent, DNCR checked and opt-out text:

```sh
curl -s -X POST http://localhost:3200/api/v1/country-packs/check -H 'Content-Type: application/json' -d '{"send":{"channel":"sms","category":"promotional","scheduledAt":"2026-12-01T22:30:00+04:00","recipient":{"country":"AE","consents":[{"purpose":"marketing","status":"given"}],"dndRegistered":false},"sender":{"smsSenderId":"SALE"},"content":{"text":"Winter sale: 30% off. To stop, send B to 7726","language":"en"},"company":{"country":"AE","jurisdiction":"mainland"}}}'
```

**Request B**: an India promotional SMS at 12:00 IST with consent, a DLT entity id and header id only, to a number on the DND list:

```sh
curl -s -X POST http://localhost:3200/api/v1/country-packs/check -H 'Content-Type: application/json' -d '{"send":{"channel":"sms","category":"promotional","scheduledAt":"2026-12-01T12:00:00+05:30","recipient":{"country":"IN","consents":[{"purpose":"marketing","status":"given"}],"dndRegistered":true},"sender":{"dltEntityId":"1101000000001","dltHeaderId":"1105000000002"},"company":{"country":"IN"}}}'
```

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | Open http://localhost:3200/api/v1/country-packs | Two items: `AE` (United Arab Emirates, `AED`, `Asia/Dubai`, languages en, ar) and `IN` (India, `INR`, `Asia/Kolkata`, languages en, hi) | | |
| 7.2 | Open http://localhost:3200/api/v1/country-packs/AE | The whole UAE pack: `tax.label` VAT; `quietHours.promotional` 09:00 to 18:00 with `recipientTimeZone` warn; `channels.sms.senderId` prefix `AD-`, maxLength 11; jurisdictions mainland, difc, adgm; every law has a `source`, including `telemarketing` (Cabinet Resolution 56/2024, in force 2024-08-27); holidays: Ramadan 2026 and DSF 2026 (2026-12-04 to 2027-01-17) say `"approximate": false` with a `confirmedBy`, Eid al-Adha says `true`, National Day (2026-12-02) says `false` | | |
| 7.3 | Open http://localhost:3200/api/v1/country-packs/in | The India pack: `tax.label` GST; window 10:00 to 21:00 `Asia/Kolkata`; the `dpdp` law lists phases from 2025-11-14, 2026-11-14 and 2027-05-14; `channels.sms.categories` is promotional, service-explicit, service-implicit, transactional; `rateCards.whatsapp.sample` has `"sample": true` | | |
| 7.4 | Open http://localhost:3200/api/v1/country-packs/XX | Error `"code":"not_found"` with "We could not find what you asked for." | | |
| 7.5 | Run **Request A** | `"outcome":"block"` with exactly two reasons: `ae.sms.ad-prefix` "Promotional SMS sender names must start with "AD-"." and `ae.sms.promo-window` "Promotional messages may only go out between 09:00 and 18:00 (Asia/Dubai); this one is set for 2026-12-01 22:30. Next allowed time: 2026-12-02 09:00." | | |
| 7.6 | Run Request A again with `-H 'Accept-Language: ar'` added after `curl -s` | The same two reasons with Arabic messages, the first one "يجب أن يبدأ اسم مرسل الرسائل النصية الترويجية بـ "AD-"." | | |
| 7.7 | In Request A change `SALE` to `AD-WHIN` and `22:30` to `10:00` | `"outcome":"pass"` and `"reasons":[]` | | |
| 7.8 | Then also change `"jurisdiction":"mainland"` to `"jurisdiction":"difc"` | `"outcome":"warn"`, one reason `ae.privacy.free-zone`: "Your company is in DIFC (Dubai International Financial Centre): its own data protection law also applies. Check with your advisor." With `-H 'Accept-Language: ar'` the name is Arabic: "مركز دبي المالي العالمي (DIFC)" | | |
| 7.9 | In Request A change `SALE` to `AD-WHINORAMK` (12 characters) and `22:30` to `09:00` | `"outcome":"block"`, one reason `ae.sms.ad-prefix` with code `sender_id_too_long`: "The SMS sender name has 12 characters; the most allowed is 11, including the prefix." (09:00 itself is allowed) | | |
| 7.10 | In Request A change `SALE` to `AD-WHIN`, `22:30` to `18:00`, and delete ` To stop, send B to 7726` from the text | `"outcome":"block"` with two reasons: `ae.sms.opt-out-text` (opt-out wording missing) and `ae.sms.promo-window` (18:00 is already outside the window) | | |
| 7.11 | In Request A change `SALE` to `AD-WHIN`, `22:30` to `09:30`, and `"dndRegistered":false` to `"dndRegistered":false,"timeZone":"Europe/London"` | `"outcome":"warn"`, one reason `outside_recipient_window`: "For the recipient it will be 2026-12-01 05:30 (Europe/London), outside 09:00–18:00 in their own time zone. Next time inside the window both in Asia/Dubai and for the recipient: 2026-12-01 13:00 (Asia/Dubai), which is 2026-12-01 09:00 for the recipient." | | |
| 7.12 | Run **Request B** | `"outcome":"block"` with two reasons: `in.sms.dlt-template` "Registered DLT details are missing: dltTemplateId." and `in.sms.dnd` "This number is on the NCPR do-not-disturb list, so promotional messages cannot be sent to it." | | |
| 7.13 | In Request B change `"category":"promotional"` to `"category":"service-implicit"`, then to `"category":"service-explicit"` | Service-implicit: only the `in.sms.dlt-template` reason (it may reach a DND number). Service-explicit: both reasons again, like promotional | | |
| 7.14 | In Request B change `"dndRegistered":true` to `false`, add `,"dltTemplateId":"1107000000003"` after `"1105000000002"`, and change `"status":"given"` to `"status":"withdrawn"` | `"outcome":"block"`, one reason `in.privacy.dpdp-consent`: "This person has withdrawn consent for marketing messages." Change `withdrawn` back to `given`: `"outcome":"pass"` | | |
| 7.15 | In the passing Request B change `12:00:00+05:30` to `09:59:00+05:30`, then to `10:00:00+05:30` | 09:59 is blocked by `in.sms.promo-window` with "Next allowed time: 2026-12-01 10:00"; 10:00 passes | | |
| 7.16 | Run `curl -s -X POST http://localhost:3200/api/v1/country-packs/check -H 'Content-Type: application/json' -d '{"send":{"channel":"fax"}}'` | Error `"code":"validation_failed"`; `fields` lists `send.channel` (field_invalid), `send.category`, `send.recipient` and `send.company` (field_required) | | |

How to add a country as data: [docs/integrations/country-packs.md](../integrations/country-packs.md). Legal readings taken without an advisor: [docs/compliance/working-decisions.md](../compliance/working-decisions.md).

## M00-06 · Languages: English, Arabic, Hindi

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | Open http://localhost:3200 | Top right: a language switch **English · العربية · हिन्दी**, with English pressed | | |
| 6.2 | Click **العربية** | Whole page in Arabic and mirrored: title on the right, switch on the left, status chips on the left of each row; Arabic font | | |
| 6.3 | Reload the page | Still Arabic (the choice is remembered on this device) | | |
| 6.4 | Click **हिन्दी** | Page in Hindi in the Devanagari font; "WHIN-MKT", "API" and currency codes stay in Latin letters | | |
| 6.5 | Look at **Sample figures** in each language | India company: **INR 12,34,567.50** (lakh grouping); UAE company: **AED 1,234,567.50**; the currency code is always shown; digits are 0–9 in every language | | |
| 6.6 | Phone width (390 px) in Arabic and in Hindi | Nothing cut off; the switch wraps under the title | | |
| 6.7 | With **العربية** chosen in the switch (browser still in English), open http://localhost:3200/api/v1/nothing-here | The error message is in Arabic: "لم نعثر على ما طلبته."; choose **हिन्दी** and reload: the message is in Hindi | | |
| 6.8 | Click **English** | Back to English, left to right | | |
| 6.9 | In the browser's developer tools set the cookie `whinmkt-locale` to `xx` and reload | The page shows in English (unknown languages fall back safely) | | |

Note: "language choice saved on the user" is finished in M00-04 (when users exist); until then it is saved on the device.

_Sections for M00-04, M00-05 and M00-08 to M00-10 are added when each story starts._

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.
