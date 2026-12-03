# M11 system test

Copy C (`whin-mkt-c`, branch `m11/system-test` at 9005a09, fresh `pnpm db:reset`, AI_PROVIDER=fake). I ran the checks over HTTP with real sessions (password plus the Mailpit code) as Priya, Kavya, Arjun, Rohan, Sam (in both companies) and Layla. I used SQL as admin and as `whinmkt_app`, and Playwright as an anonymous visitor and for the UI. All of these ran between 21:50 and 22:05 UTC. That is 03:20–03:35 IST, so the UTC day and the India day were different, which is useful for the day-boundary checks.

`pnpm test`: all passed (workflow 13, whin-ui 219, web 557, API 1135).

Screenshots are in `/Users/waseem/Projects/whinora-marketing/screens/m11-review/`:
- `visitor-banner-en-1440`
- `priya-en-*` at 1440 and 390
- `layla-ar-*` at 1440 and 390 (RTL)
- `rohan-en-*`

The dev servers are stopped and the working tree is clean.

## MUST-FIX

1. **Hits from this app's own landing pages are always refused, so the guide's visitor steps cannot pass.**
   - **Cause:** the web `/api` proxy does not pass on the `Referer` header. `REQUEST_HEADERS` in `apps/web/src/lib/api-proxy.ts:7-20` has `origin` but not `referer`. A same-origin GET `fetch` from `/p/...` sends no `Origin`. So `allowedHost()` in `apps/api/src/modules/tracking/site-tracking.service.ts:250-258` sees no host. When the allowed-domain list is not empty, it counts the hit as "blocked" and stores nothing. "Last seen" is not updated either.
   - **Repro:** as a visitor (Playwright, normal user agent, webdriver off), open `http://localhost:3230/p/lotus-home/diwali-gift-guide` and press **Accept all**.
     - The browser sends `collect?e=pv&a=1&v=…` with `referer: http://localhost:3230/p/...`.
     - In `tracking.daily_stats`, `blocked` goes 6 → 8, and no row appears in `tracking.visitors` or `tracking.events`.
   - **Same check with curl:** `curl -A 'Mozilla/5.0 Safari' -H 'Referer: http://localhost:3230/p/lotus-home/diwali-gift-guide' 'http://localhost:3230/api/v1/public/sites/st_lotushome_site_0001/collect?e=pv&a=1&v=REFERERVIA_PROXY0001&p=/x'` adds 1 to blocked. The same call sent straight to `:4230` is stored.
   - **What fails because of it:** M11-01 steps 8, 9 and 12, M11-02 steps 10–14, M11-03 step 13 and M11-04 step 9 (Live). Landing pages on a brand's own custom domain go through the same proxy and are refused the same way. The API tests pass because they call the service with `referer` set directly.
   - **Expected:** a same-origin hit from a hosted page is accepted. Either the proxy forwards `Referer` for `/v1/public/*`, or the API accepts `Sec-Fetch-Site: same-origin` from this app's own origin. Add an end-to-end test through the proxy.

2. **Consent proofs are silently lost after 30 banner choices in 10 minutes across the whole platform, while tracking goes on.**
   - **Cause:** `record()` in `apps/api/src/modules/tracking/consent-banner.service.ts:204-208` limits `site-consent:ip:<ip>` to 30 per 10 minutes. Behind the web proxy every visitor has the same address (127.0.0.1). When the limit is reached it returns 204 and stores no proof. The browser has already saved the choice and sends `a=1` hits. `collect` (`site-tracking.service.ts:275`, a separate limit of 300 per 10 minutes, also platform-wide) stores those visits.
   - **Repro:**
     - Send 32 `GET /api/v1/public/sites/st_desertbloom_site_01/consent?c=<ref>&x=r&bv=1&l=en` calls with `Origin: https://evil.example`. 30 proofs are stored for Desert Bloom, which is another company.
     - Then a real Lotus Home visitor presses Accept all (ref `GENUINEGENUINE0001`, and in the browser `QLkd6SA5xOmZAgOjxX5-ur`). No proof row is stored.
     - A following `collect?e=pv&a=1&v=GENUINEVISITOR000001&p=/after-dropped-proof` is stored as an event whose visitor has 0 proofs.
   - **Also:** the consent endpoint has no origin or allowed-domain check (`tracking.controller.ts:207-213` passes no origin). Any site can create proofs for any site key. Layla's banner card now says "30 rejected all".
   - **Expected:**
     - A proof is never dropped while the script goes on tracking. Either limit per site and consent reference instead of per IP, or have the script hold back `a=1` hits until the proof is acknowledged.
     - Apply the same allowed-domain check as `collect`.
   - **Same shared-limit problem elsewhere (please fix together or log in KNOWN_GAPS):**
     - Short-link clicks stop being counted for every company after 60 clicks in 10 minutes (`links.service.ts:432-439`). Seen: 70 clicks by 70 different visitors counted 54, and a later click on another link counted 0.
     - Page hits stop after 300 in 10 minutes and events after 100 in 10 minutes (`site-tracking.service.ts:275`).

3. **Phone numbers and simple email disguises get past the event-property filter (WD-132: "no emails or phones in props").**
   - **Cause:** `readProps()` in `apps/api/src/modules/tracking/tracking-rules.ts:64,83-84` checks only string values, and only for `@` or a phone pattern.
   - **Repro:** `whin.track('add_to_cart', { label: 919876543210, value: 919876543210 })` is stored as `{"label": 919876543210, "value": 919876543210}`. The strings `x%40y.example`, `x＠y.example` (full-width @) and `x[at]y.example` are stored too. These props go onto the known contact's timeline.
   - **Expected:**
     - Text fields (label, item_id, …) take numbers only when they are not phone-like (for example, at most 9 digits); otherwise drop them.
     - The email check decodes `%40` and normalises full-width `＠` (NFKC) before testing.

## COULD-WAIT

1. **Emails inside page paths are stored and shown.** `readPath()` (`tracking-rules.ts:23-27`) keeps `/account/priya.sharma@mail.example/orders`. It then appears in Overview → Top pages, Latest hits, Pages and the CSV export, although those promise "no names or IDs". Expected: replace email-like and long-number path segments with `[hidden]`.

2. **Merged contacts keep their website visitors.** `merge()` in `apps/api/src/modules/contacts/contacts.service.ts:644` moves `contacts.events` but not `tracking.visitors.contact_id`.
   - New visits then go to the archived contact's timeline: `toTimeline` only checks `erased_at` (`site-tracking.service.ts:347`).
   - Erasing the surviving contact (`privacy/requests.service.ts:655-657`) does not delete those visits.
   - Expected: on merge, move the visitor rows to the surviving contact.

3. **Visitor rows outlive the retention period.** `purgeCompany` (`site-tracking.service.ts:434`) keeps any visitor that has a consent proof. Proofs are kept 1095 days, so the visitor → contact link lasts 3 years instead of 180 days. The proof's foreign key is already `ON DELETE SET NULL`, so expected: delete visitors after `retentionDays`.

4. **The script never sends a "withdraw".** `decide()` in `apps/web/src/lib/site-script.ts` always sends `x=r` from "Cookie settings". The "changed their mind" count on the banner card therefore stays at 0 forever. Expected: send `x=w` when an earlier choice had analytics or marketing on.

5. **Single-use click tokens can be used again in an edge case.** `identify()` (`site-tracking.service.ts:403-409`) overwrites `identified_ref`. Once a browser is linked to another person (for example through a form on a shared computer), its earlier `click:<id>` can be used again within the 30 minutes. Expected: keep used references in their own table.

6. **Bulk links crash on a bad end date.** `bulk()` passes `new Date(input.expiresAt)` without a check (`links.service.ts:370`). `POST /v1/tracking/links/bulk` with `"expiresAt":"not-a-date"` answers **500**. Expected: 400 on `expiresAt`.

7. **Link end dates use UTC days.** `isoEnd()` in `apps/web/src/components/tracking/links-panel.tsx:15` sends `<day>T23:59:59Z`. In India a link with end date 4 Dec runs until 05:29 IST on 5 Dec and is listed as expiring 5 Dec. The clicks-per-day chart also uses UTC days (`links.service.ts:224`). Expected: the end of the company's day.

8. **Agency can attach a link to a campaign it cannot see.** `validate()` (`links.service.ts:280-281`) accepts a campaign with no brand. Sam made a Lotus Home link on "Republic Day sale" (no brand), but `options()` (`links.service.ts:177`) does not list that campaign for him. Expected: Agency may only use campaigns of their own brands.

9. **The short-link redirect still sends a referrer.** The route sets `Referrer-Policy: no-referrer` (`apps/web/src/app/l/[code]/route.ts:25`), but `next.config.ts:21` overrides it to `strict-origin-when-cross-origin`, which is what the response carries. HEAD requests are also counted as clicks. Expected: `no-referrer` wins, and only GET is counted.

10. **The seed's numbers do not match between tabs.** Overview shows "Views with consent 1,249" (from `daily_stats`), "Visitors (with consent) 22", and 377 new visitors. The Pages tab for the same 30 days shows 46 page views with consent, because there are only about 50 sample events. A tester will think the numbers are wrong. Expected: seed `daily_stats.consented_views/sessions/new_visitors` from the same sample events.

11. **Goal rate can exceed 100 %.** It is goal events ÷ visits (`page-analytics.service.ts:33`), so several goal events in one visit count more than once. Expected: visits with a goal ÷ visits.

12. **Reordering banner languages asks every visitor again.** Changing only the order (`["hi","en"]`) raises the version (`consent-banner.service.ts:167`). Expected: compare the language sets, not the order.

13. **Bots and Do-Not-Track are checked in the browser only.** Bot hits are counted before the rate limit and the allowed-domain check (`site-tracking.service.ts:270-273`), so anyone can push the bot count up. `DNT: 1` and `Sec-GPC: 1` request headers are ignored on the server; only the script checks them. Expected: check the limit first, and honour `Sec-GPC` on the server too.

## Checked and fine

- **Anonymous count:**
  - Before consent the browser sends only `collect?e=pv&en=1`. Path, UTM, `v` and `s` are ignored server-side when there is no `a=1`. Only the per-day counts change, and nothing goes into localStorage.
  - Reject all keeps only `whin_c_…`. It needs one click, the same as Accept all, and the two buttons are the same size and colour.
  - With GPC there are no hits and no visitor ID.
  - Banner words are rendered with `textContent`, and the JSON is escaped (`</script>` and `\u2028` checked). The policy link must be http(s) (`javascript:` refused).
- **Banner versioning:** word changes raise the version (asked again through `c.v === banner.version`); on/off and position keep it. Kavya can save the banner; Arjun, Sam and Rohan get 403.
- **Short links:**
  - `javascript:`, `data:`, `//host`, `user:pw@`, `host@evil` and look-alike or IDN hosts are refused or need "use anyway" (audited).
  - The redirect only ever goes to http(s). Bad, archived or unknown codes and CR/LF in the code go to `/link-invalid`; an expired link is marked expired.
  - The QR is SVG built on the server. The CSV export neutralises `=cmd|…` and quotes cells.
- **SEO:** the crawler and link checker are mocks wired in `tracking.module.ts` with no `fetch` (no SSRF path). Hosts come only from validated allowed domains. Checks are limited to 3 in 10 minutes. Prompt injection is covered by a test (flagged reason, confidence ≤ 0.5). Suggestions are not applied until accepted. Layla and Sam (from Desert Bloom) get 404.
- **Tenancy and roles:**
  - RLS on every new table as `whinmkt_app`: no tenant raises an error, Desert Bloom sees 0 Lotus rows, and a cross-tenant insert is refused.
  - Layla gets 404 on every Lotus endpoint. Sam sees only Lotus Home; Lotus Kids is 404, and creating a link there is refused.
  - Rohan can read and export but gets 403 on all 11 write endpoints, and every `canEdit`/`canCheck` flag is false. No money is shown.
- **Audit:** entries exist for banner, link create and update, UTM rules, goals, domains, check install, site key, SEO check and CSV export.
- **Numbers:** Pages totals match SQL for IST days 3 Dec, 4 Dec and 30 days, including forms and `allViews`. The Live 30-minute and 5-minute windows match SQL.
- **Validation:** goal names and domain input are checked (`Bad Name` and `https://shop` refused). UTM rules refuse capitals.
- **UI:** at 1440 and 390, EN and AR (RTL) for Layla, no page scrolls sideways (only the tab strips scroll). The snippet and domains stay left to right.
