# M11 · Website tracking, UTM and SEO — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

Wave 1 covers M11-01 (the tracking script), M11-02 (the cookie consent banner) and M11-03 (the UTM builder and short links). Settings for the first two are in **Settings → Website tracking**. The numbers and the links are in the new app **Website & UTM** (app menu → Audience group), with tabs **Overview**, **Links** and **UTM rules**.

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. A review copy uses its own ports: **copy B** is http://localhost:3220 (API :4220, Mailpit :8026, folder `whin-mkt-b`, database `whinmkt_b`) and **copy C** is http://localhost:3230 (API :4230, Mailpit :8026, folder `whin-mkt-c`, database `whinmkt_c`). Every address below is given for the main copy; in a review copy use its ports instead. Nothing in this module calls a real website or provider: "Check install" looks only at what the script itself reported.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt` (or the review copy's folder), then `pnpm install`, `pnpm db:reset` and `pnpm start:all`.
2. **Test mailbox (Mailpit):** http://localhost:8026. It holds the sign-in codes and the sample emails.
3. **Signing in.** The password is `Whin-Mkt-Local-2026`. The 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. Sample data (from `pnpm db:reset`; dates are counted back from today):
   - **Lotus Home**'s site script is **installed** on `www.lotus-home.example` (last seen about two hours ago; "Check install" found it yesterday). Allowed domains: `www.lotus-home.example`, `*.lotus-home.example` and `lotusretail.example` (the company site the campaign activities link to).
   - 14 days of page views (about 140–300 a day, busier in the last five days), of which about 42 % with consent; five visitors with consent who came from Google, the Diwali store poster QR code, the Diwali email, Instagram and a WhatsApp status; custom events **add_to_cart** and **newsletter_signup**. Nobody in the sample is linked to a contact.
   - Lotus Home's **India cookie banner**, **on**, in **English and Hindi** (the DPDP words from the India pack), version 1, with 7 proofs (4 accepted all, 1 chose analytics only, 2 rejected all).
   - Desert Bloom's **Arabic cookie banner** (Arabic and English, Arabic first), **on**, in the middle of the page.
   - **Diwali short links** of the **Diwali offer** campaign: "Diwali store poster (QR)" `/l/Dw26Pst` (66 clicks), "Diwali WhatsApp status" `/l/Dw26Wst` (35), "Diwali Instagram bio link" `/l/Dw26Igb` (9) and an archived "Diwali test link (old)" `/l/Dw26Tst`.
5. **The "website" for testing.** The Lotus Home landing page http://localhost:3200/p/lotus-home/diwali-gift-guide loads the Lotus Home site script, so it behaves like the brand's own website (this app's address is always allowed). Use a **private window** whenever a step says "as a visitor", and a new private window to start again as a new visitor. Close all private windows between visitors.
6. **Note for the M08 pop-up test:** with the Lotus Home banner on, the "Diwali exit offer" pop-up shows only after the visitor accepts **marketing** cookies (Accept all). This is on purpose (WD-134).

## M11-01 · Tracking script

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, **Settings → Website tracking**. | Brand **Lotus Home** chosen. A card "Rules for this company's country": visitors followed only after they agree to analytics cookies; before that only an anonymous count; visits kept **180 days**; cookie proofs kept **1095 days**; a contact is known only after our own email / WhatsApp link or a form; Do Not Track respected, bots not stored. | | |
| 2 | Look at the card **Install on Lotus Home's website**. | **Installed** (green), "Last seen … on www.lotus-home.example", page views of the last 30 days. The **Site script** box holds one line `<script src="http://localhost:3200/t/st_lotushome_site_0001.js" async></script>` with a **Copy** button. The site key is shown under it. | | |
| 3 | Open **Custom events, your own consent tool and forms**. | An example `whin.track('add_to_cart', { item_id: 'LAMP-7', value: 1499, currency: 'INR' })`, the list of fields kept (label, category, value, currency, item_id, …), the `whin('consent', …)` call for sites with their own consent tool and a "Cookie settings" link example. | | |
| 4 | Press **Check install**. | A chip **Found** and "Checked … · www.lotus-home.example". (It is a mock: it found the script's own report from the last 7 days. No website is visited.) | | |
| 5 | In **Allowed domains** type `https://shop` on a new line and press **Save domains**. | Refused under the field: not a domain name. Remove that line, add `shop.lotus-home.example`, save: "Allowed domains saved." | | |
| 6 | Choose brand **Lotus Kids** (no site yet). | **No site key** with a button **Make the site key**. Press it: "Site key made." and the snippet appears, status **Not seen yet**. | | |
| 7 | As a visitor (private window), open the Diwali page (address in "Before you start" 5). Do **not** answer the cookie banner. Then, back as Priya, open **Website & UTM → Overview**, brand Lotus Home, **7 days**. | Within a minute the page views of today went up by one (anonymous count). **Views with consent**, **Visitors** and **Latest hits** did not change: nothing about that visitor is stored. Browser developer tools (optional): the request to `/collect` carries only `e=pv&en=1`; no `whin_v_` item in Local storage. | | |
| 8 | In the same private window press **Accept all** on the banner, then open another page or reload. | Overview: **Views with consent** and **Visitors (with consent)** go up; **Latest hits** shows "Viewed /p/lotus-home/diwali-gift-guide". Developer tools: the request now has `a=1`, `v=…`, `s=…` and the path; Local storage holds `whin_v_st_lotushome_site_0001`. The first view is not counted twice. | | |
| 9 | Settings → Website tracking: watch **Last seen** while you reload the Diwali page in the private window. | Last seen updates by itself within about 15 seconds (or press **Refresh**). | | |
| 10 | **Custom event:** in the private window (after Accept all) open the browser console and type `whin.track('add_to_cart', { item_id: 'DIYA-12', value: 1499, email: 'x@y.example' })`. | Overview → **Top custom events**: add_to_cart goes up by one. The email address is not stored (only allowed fields). `whin.track('Bad Name')` is ignored. | | |
| 11 | **Known visitor from an email click.** The sample emails link to .example websites that do not run on this Mac, so this path is checked by the automated test: Developer check `pnpm --filter @whin-mkt/api test -- tracking` ("our own email click (wmc) names the visitor only with marketing consent, of the same brand, once"). Email links must be https, so this cannot be clicked through on localhost; the test makes a real email click and then the visit with its `wmc` id. | The test passes: the contact's **Timeline** gets "Viewed a page on the website" (source site script), and their audit log says the website visitor was linked. The address bar no longer shows `wmc=`. With only analytics chosen, after 30 minutes, or from another brand's email, nobody is linked (WD-132). | | |
| 12 | **Known visitor from a form.** New private window, open the Diwali page, **Accept all**, send the Diwali gift form with a new name and email. Then reload the page twice. | Leads/Audience show the new contact; their **Timeline** has the form answer and the page views of that browser (also the ones from before the form). With **Reject all** instead, the form still works but no visit reaches the timeline. | | |
| 13 | **Erasure.** Settings → Privacy requests: erase the contact of step 12 (or use their preference link). | The contact is erased; their website visits are deleted (the erasure audit shows "websiteVisitsDeleted"). The per-day numbers in Overview stay (they name no one). | | |
| 14 | **Other website refused.** Developer check (optional): `curl -H 'Origin: https://evil.example' -A 'Mozilla/5.0 Safari' 'http://localhost:4200/v1/public/sites/st_lotushome_site_0001/collect?e=pv'` | Answer 204, but the Overview line "Not counted: … hits from websites that are not allowed" goes up by one; page views do not. With `-A 'Googlebot/2.1'` the bot count goes up instead. | | |
| 15 | Roles: **Rohan** (Viewer) opens Settings → Website tracking and Website & UTM. **Sam** (Agency). **Layla** (Desert Bloom). | Rohan reads everything; no Check install, Save domains or Make key buttons. Sam sees only **Lotus Home**. Layla sees only **Desert Bloom** (UAE rules: consent first, 180 days); Lotus brands never appear. | | |
| 16 | Languages and sizes: Settings → Website tracking and Website & UTM in **Arabic** and **Hindi**, at 1440 px and 390 px. | Every word translated; Arabic right to left; the snippet and domains stay left to right; nothing scrolls sideways at 390 px. | | |
| 17 | Developer check (optional): `pnpm --filter @whin-mkt/api test -- tracking` and `pnpm --filter @whin-mkt/web test -- site-script tracking` | Pass. The site-script test also checks the script is under 10 KB gzipped. | | |

## M11-02 · Cookie consent banner

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, Settings → Website tracking, card **Cookie banner for Lotus Home**. | **On**, version 1, "Last 30 days: 4 accepted all, 2 rejected all, 1 chose categories, 0 changed their mind." Languages **English** and **Hindi** ticked; default English; bar at the bottom; privacy notice link `https://www.lotus-home.example/privacy`. | | |
| 2 | Look at the **preview** on the right. | The banner in Lotus Home's brand-kit colours: title, text naming the DPDP Act, privacy notice link, and **Reject all** and **Accept all** as two buttons of the **same size and colour**, plus **Choose categories**. Press it: Necessary (ticked, cannot be unticked), Analytics and Marketing (not ticked), and **Save my choices**. | | |
| 3 | Switch the words tab to **Hindi**. | The preview shows the Hindi banner. Every text box (title, text, buttons, categories, links) has the Hindi words. | | |
| 4 | Tick **Arabic**. | An Arabic tab appears with the pack's Arabic words; the preview turns right to left. Untick Arabic again. | | |
| 5 | In English, empty **Reject all button** and press **Save banner**. | Refused: the field is needed (the English tab opens on the field). Put the words back. | | |
| 6 | Change the **title** to "Cookies on Lotus Home" and press **Save banner**. | "Banner saved as version 2. Visitors will be asked again." **Settings → Audit log**: "Updated · Cookie banner" with the version. | | |
| 7 | Untick **Show the banner on the website**, save; tick it again, save. | Saved, still **version 2** (on/off does not ask visitors again). | | |
| 8 | As a visitor (private window) open the Diwali page. | The banner shows at the bottom with **Cookies on Lotus Home**, Reject all and Accept all side by side, equally strong. No pop-up appears, even when leaving the window (marketing not given yet). | | |
| 9 | Press **Reject all**. Reload. | The banner closes and does not come back on reload. Nothing but the anonymous count is sent (step 7 of M11-01). The exit pop-up never shows. | | |
| 10 | New private window → **Choose categories** → tick **Analytics** only → **Save my choices**. | Views with consent count (M11-01 step 8), but the exit pop-up still does not show (it needs marketing). | | |
| 11 | New private window → **Accept all**. Leave the window at the top. | The "Diwali exit offer" pop-up shows (M08). | | |
| 12 | In that window run `whin('consent-settings')` in the console (or click a link with `data-whin-consent-settings` on a site). Press **Reject all**. | The banner opens with the categories; after Reject all the visitor ID is removed from Local storage. The card in Settings counts one more "changed their mind" or "rejected all". | | |
| 13 | Proof: Developer check (optional) in Terminal: `psql` on the database, `SELECT action, analytics, marketing, banner_version, language, proof_hash, given_at FROM tracking.consent_proofs ORDER BY given_at DESC LIMIT 3;` | Each choice is a row with the banner version, the time, the choices and a 64-character hash. No IP address, no device. | | |
| 14 | **Ledger sync.** Do M11-01 step 12 again with **Accept all**, then open that contact → **Consent**. | Two new lines "Website analytics cookies — given" and "Website marketing cookies — given", source **Cookie banner on the brand's website**, with the banner version. Email/WhatsApp consent is not changed by this. | | |
| 15 | **Re-ask on a new version.** As Priya change a banner word again (version 3). Reopen the Diwali page in the window of step 11. | The banner shows again (the earlier choice was for version 2). | | |
| 16 | **Hindi page language.** Developer check (optional): on the Diwali page set `document.documentElement.lang = 'hi'` in the console, clear Local storage and reload. | The banner shows in Hindi. | | |
| 17 | **Desert Bloom.** As Layla: Settings → Website tracking, cookie banner. | Arabic first (default Arabic), English second, **Box in the middle**; the preview right to left with the UAE Personal Data Protection Law words. | | |
| 18 | Roles: **Arjun** (Marketer), **Rohan** (Viewer), **Sam** (Agency) open the banner; **Kavya** (Marketing manager). | Arjun, Rohan, Sam: read only ("the banner is changed by people who manage privacy notices"), no Save banner. Kavya can save. | | |

## M11-03 · UTM builder and link manager

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | As Priya, app menu → **Website & UTM** → tab **Links**. | Three active Diwali links with their campaign, `/l/<code>`, tags (e.g. `qr / print / diwali-2026`), clicks (66, 35, 9) and **Active**; "3 links · 110 clicks". **Show: Archived** lists "Diwali test link (old)". | | |
| 2 | Open "Diwali store poster (QR)". | The short link and the full address with UTM tags and `wl=Dw26Pst` (each with Copy), the **QR code** with **Download QR code (SVG)**, clicks per day for the last 30 days, made by Arjun Mehta. Scan the QR code with a phone camera (optional): it reads `http://localhost:3200/l/Dw26Pst`. | | |
| 3 | In a private window open http://localhost:3200/l/Dw26Pst. | You land on `https://www.lotus-home.example/diwali?utm_source=qr&utm_medium=print&utm_campaign=diwali-2026&utm_content=store-poster&wl=Dw26Pst` (the page itself does not exist: .example). Back in the app the link shows **67** clicks. | | |
| 4 | **New short link**: Campaign **Diwali offer**, then **Campaign activity** "Diwali gift guide email". | The campaign tag is first filled from the campaign name (`diwali-offer`), then the activity fills the name, the address `https://lotusretail.example/diwali/gifts` and its tags (email / email / diwali-offer / diwali-gift-guide-email). Source and medium are lists from the company's UTM rules. The preview line shows the full address with the tags. | | |
| 5 | Type the campaign tag `Diwali_2026` and leave the field. | It becomes `diwali-2026` (rules: lower case, dashes). Type `diwali_2026` without leaving: a warning "joins words the other way. Use "diwali-2026"". | | |
| 6 | Set the address to `javascript:alert(1)` and press **Make link**. | Refused: only https or http addresses. | | |
| 7 | Set the address to `https://shop.partner.example/diwali` and press **Make link**. | Refused with a warning: not on the brand's domains. A box **I understand, use this address anyway** appears. Tick it and make the link: saved, marked **Outside the brand's domains**. **Settings → Audit log**: "Created · Short link" with "outside brand domains accepted". | | |
| 8 | Make a link to `https://www.lotus-home.example/diwali` with an end date of **yesterday**, then open its short address. | The link shows **Expired**; the address shows the "link not valid" page. | | |
| 9 | **Many links**: brand Lotus Home, campaign Diwali offer, address `https://www.lotus-home.example/diwali`, press **Fill from the campaign's activities** (or type lines like `Diwali SMS, sms, sms, reminder`). Press **Make N links**. | All lines are checked first; a line with a source not in the list (e.g. `tiktok`) is refused with its line number and nothing is made. Fixed: "N short links made." | | |
| 10 | Archive one of the new links; open its short address. | "Link not valid". **Make active again** restores it. The address and tags of a link can never be changed (printed QR codes keep working). | | |
| 11 | Tab **UTM rules** → **Check UTM tags**: paste `https://www.lotus-home.example/?utm_source=Facebok&utm_medium=paid social&utm_campaign=diwali_2026` → **Check**. | Problems with fixes: source has capital letters, "Facebok" is not in the list — use "facebook"; medium has spaces — use "paid-social" (and not in the list — "paid_social"); campaign joins words the other way — use "diwali-2026"; and "Another link already uses the campaign tag "diwali-2026"". | | |
| 12 | **UTM naming rules**: add `tiktok` to the sources and save. Then do step 9 again with `tiktok`. | "UTM rules saved."; now accepted. A value with a capital (e.g. `TikTok`) is refused under the list. Audit log: "Updated · UTM naming rules". | | |
| 13 | **Attribution.** The short links open www.lotus-home.example, which does not exist on this Mac, so act as if you had landed: in a private window open http://localhost:3200/p/lotus-home/diwali-gift-guide?utm_source=whatsapp&utm_medium=social&utm_campaign=diwali-2026&wl=Dw26Wst and press **Accept all**. | Overview → **Top sources** lists **whatsapp** one more time. The visit is stored with the link's campaign (Diwali offer); when the visitor is a known contact (M11-01 steps 11–12) the page view on their timeline carries that campaign and its UTM tags, which **Analytics → Attribution** reads as a touchpoint. | | |
| 14 | Roles: **Rohan** (Viewer), **Arjun** (Marketer), **Sam** (Agency), **Layla**. | Rohan: lists, QR and checker only (no New short link, Many links, Archive, Save rules). Arjun makes links but cannot change the UTM rules. Sam sees and makes links only for **Lotus Home**. Layla sees only Desert Bloom (no Diwali links). | | |
| 15 | Arabic and Hindi, 1440 px and 390 px. | Everything translated; addresses and tags stay left to right; tables become cards at 390 px. | | |

## What is not in this wave

- **SEO** (M11-04 onwards: page titles, sitemap, search console) comes in a later wave.
- "Check install" never visits the website (WD-131); real checks come with hosting.
- Short links use this app's own address (`/l/<code>`); a brand's own short domain comes later.
