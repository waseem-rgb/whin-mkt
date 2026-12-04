# M13 system test

Copy C (`whin-mkt-c`, branch `m13/system-test` at 61d5320). Web 3230, API 4230, DB whinmkt_c, AI_PROVIDER=fake. I started from `pnpm db:reset` and reset again before the browser part. I signed in over HTTP with password plus the Mailpit code as Owner, Manager, Marketer, Viewer, Agency (switched to Lotus) and Layla, and drove the main flows in Playwright. Screenshots are in `/Users/waseem/Projects/whinora-marketing/screens/m13-review/`. `pnpm test` passed: 13 + 219 + 596 + 1239 tests. My dev servers are stopped and the working tree is clean. I changed no code.

## MUST-FIX

1. **Hand-entered ad bills are still counted twice when they sit on the campaign's "ads" budget line.**
   - **Where:** `apps/api/src/modules/ads/ads-sync.service.ts:178-190`. The check only looks for a hand entry on `campaigns.campaigns.slot_id`, the single line the WHIN campaign is tied to. Synced spend is also always posted to that line.
   - **Seed case:** Diwali offer's slot is the **WhatsApp** line (`…410000000001`). The plan also has a Diwali **ads** line (`…410000000002`).
   - **Repro:** as Owner, `POST /v1/spend/entries` with date 2026-12-04, amount 25000, vendor "Meta Platforms Ireland", channel ads, status actual, Diwali **ads** line. Then `POST /v1/ads/accounts/<meta>/sync`.
   - **Result:** the December synced "Lead ads · Festive offer" entries stay counted (3 entries, ₹9,417), next to the ₹25,000 hand entry. Diwali ROI spend includes both.
   - **Side effects:** synced "ads" spend is charged to a WhatsApp line, so that line shows −₹1,03,891. Pacing then caps against the WhatsApp line and suggests ₹0/day for every Diwali ad campaign.
   - **Check that the rule works otherwise:** moving the hand entry to the WhatsApp line does take the December synced days out.
   - **Expected:** run the check against every line of the mapped WHIN campaign, or at least its ads-channel lines. Post synced spend to the campaign's ads line when it has one.
   - **Also fix:** guide step 1.16 ("budget line of the Diwali campaign") cannot be followed as written.

2. **Raises past a campaign or budget line that has already ended are allowed.**
   - **Where:** `apps/api/src/modules/ads/ads-pacing-rules.ts:43-47,88-93`. `daysLeft()` returns 0 after the end date, so planned spend = budget × 0 = 0, and `checkChange` lets any raise through. `suggest()` also skips caps with `daysLeft === 0` (`:111`, `:146`), so ended campaigns that keep spending are never suggested lower.
   - **Repro:** set Diwali `budget = spent + 100` and `ends_on = yesterday`, then `POST /v1/ads/pacing/changes/<an undo row>/undo` as Owner.
   - **Result:** 200. "Lead ads" goes ₹3,960 → ₹4,752/day. The logged cap is `{"remaining":"100.00","daysLeft":0,"planned":"0.00"}`. A check then gives 0 suggestions.
   - **Same hole through the agent tool:** a pure-function run shows `ads.setDailyBudget` accepts a raise within the per-change % with ₹100 left once the end date has passed.
   - **Expected:** a cap with `daysLeft === 0` refuses every raise (treat it as "ended", like `no_end`), and `suggest()` lowers active campaigns on an ended cap to ₹0.

3. **Erasure keeps the person's ad click ids.**
   - **Where:** `apps/api/src/modules/privacy/requests.service.ts:651` blanks `title`, `note`, `details` and the AI fields of `pipeline.records`, but not `click_ids` (nor `ad` and `utm`).
   - **Repro:** submit `/f/fm_lotushome_diwali_0001?utm_source=google&gclid=TeSt-gclid-0001`, then make and run an erasure request for that contact.
   - **Result:** the lead row still has `click_ids = {"gclid":"TeSt-gclid-0001"}`.
   - **Why it matters:** a gclid/fbclid is an online identifier that ties the person to an ad click (personal data under DPDP and the UAE PDPL).
   - **Expected:** erasure sets `click_ids = '{}'` (and clears `ad` and `utm`, or at least their ids). Add a test for it.

4. **A phone hash is sent for a number the person never consented on.**
   - **Where:** `apps/api/src/modules/ads/ads-rules.ts:127,129`. It hashes `contact.phone ?? contact.whatsapp` whenever WhatsApp **or** SMS consent is given.
   - **Repro:** contact C with phone +919876543212 and WhatsApp +971501234567. Consents: profiling, email, WhatsApp only (no SMS). Put C in a list, make a Meta audience, refresh.
   - **Result:** `ads.audience_members.phone_hash` is sha256("919876543212"), the SMS number that has no SMS consent. The consented WhatsApp number is not used.
   - **Also affected:** conversions use the same function (`ads-conversion-rules.ts:93`).
   - **Expected:** pick the number by its consent: `whatsapp` when WhatsApp consent is given, `phone` when SMS consent is given (both when both). Never send a number whose own channel consent is missing (WD-173 / WD-177).

5. **Days missed while a sync fails or an account needs reconnecting are never fetched.**
   - **Where:**
     - `apps/api/src/modules/ads/ads-sync.service.ts:92` sets `last_sync_day = today` even when the sync **fails**.
     - `ads-rules.ts:151-155` (`syncWindow`) then reads only `RESYNC_DAYS = 7` whenever `last_sync_day` is not null.
   - **Repro:** the seeded LinkedIn account has never synced successfully (billing error). I changed its external id to clear the mock's billing error (SQL) and pressed Sync now.
   - **Result:** the run reads 2026-11-27..2026-12-03 (7 days), not the 30 days of a first sync. Any outage longer than 7 days leaves a permanent gap in spend entries.
   - **Impact:** spend is understated in budgets and ROI. It also loosens the pacing caps, which read spend entries.
   - **Expected:** keep a separate "last successful day" and sync from `min(last good day + 1, today − 7)`. Use the first-sync window when the account has never synced successfully, capped at 30 or 90 days.

## COULD-WAIT

1. **Marketer cannot use Pacing, although WD-182 and the guide say they can.**
   - **Where:** `apps/api/src/modules/identity/permissions.ts:83-104`. Marketer has no `budget:edit`.
   - **Repro:** `POST /v1/ads/pacing/check` as `marketer@lotusretail.test` → 403.
   - **Expected:** either give Marketer the pacing actions, or correct WD-182 and guide step 4.11 (the pacing service comment already says "Owner, Marketing manager").
2. **One bad click id raises the "conversions failing" Inbox notice.**
   - **Where:** `apps/api/src/modules/ads/ads-conversions.service.ts:284,313-329`. An upload where every event is refused for good (e.g. `invalid_click_id`) counts as a failed upload.
   - **Repro:** a lead with `gclid=TeSt-bad-click-01`, then press Retry twice. The streak reaches 3 and the notice appears, though the account is fine.
   - **Expected:** count only account-level errors (or temporary ones) toward the streak.
3. **An event left out for missing consent is never sent once consent comes later.**
   - **Where:** `ads-conversions.service.ts:233-251`.
   - **Repro:** a lead is collected without profiling consent and is "Left out". Give profiling and press Upload now: it stays "skipped" for good.
   - **Why it matters:** with the job collecting every 5 minutes, guide steps 3.2–3.6 only work if the tester gives profiling before the next collection.
   - **Expected:** let no_consent events be reconsidered while they are still inside the event window (or document that they are final).
4. **"Paid" events can be sent twice or with a partial amount.**
   - **Where:** `ads-conversions.service.ts:169-176`.
     - The same invoice matched by contact email makes one Paid event per won lead of that contact.
     - A partly paid invoice sends its partial amount, and the event id then blocks the later full amount.
   - **Expected:** match one invoice to one lead, and send Paid only when fully paid (or use an id that changes with the amount).
5. **A bill entered for one ad account hides a whole month of other accounts' spend.**
   - **Where:** `ads-sync.service.ts:184-205`. Any untagged hand "Google…" entry hides every Google account's unmapped days for the whole month, whatever the amount.
   - **Repro:** the seed's ₹8,000 "Google Ads (sample)" entry made the newly connected "Lotus Home · Display" account leave out 54 days.
   - **Expected:** limit it to the account the bill names, or at least show which hand entry caused it.
6. **Agency users are offered campaigns they are not allowed to pick.**
   - **Where:** `ads-sync.service.ts:299-303,333` lists every-brand campaigns as mapping options for Agency, but `:374` refuses them with 400.
   - **Expected:** leave them out of the options when `brandIds !== null`.
7. **Pacing plans spend past the ad campaign's own end.**
   - **Where:** `ads-pacing-rules.ts:67,112`. Planned spend on a line cap uses the line's days (28, to the end of Q3) even for campaigns whose WHIN campaign ends sooner (12 days).
   - **Also:** Ramadan showroom has not started (starts 2027-02-18, awaiting approval), yet it is paced over 106 days.
   - **Expected:** planned days = min(cap days, the campaign's own days left), counted from its start.
8. **The phone list view hides sync failures.** `apps/web/src/components/ads/accounts-panel.tsx` at 390 wide shows the LinkedIn account card as "Connected" with no "Sync failed". At 1440 the row shows "Sync failed" and the reason. Screenshot: `en-accounts-390.png`.
9. **The Results card adds clicks, conversions and leads into one number** (13,083), which has no meaning. Show it per result type or drop the card. Also, the Ad spend card includes days left out of budgets (3,49,565 after connecting "Lotus Home Offers", while 54 of its days were not posted).
10. **The hand-test guide no longer matches the app.**
    - 1.2: Display · Remarketing never has days in the mock (`ads-mock-data.ts:85`).
    - 1.9: the login is `marketing@lotushome.example`, not `lotus-home.example`.
    - 2.6: the audience History shows "removed 0" for an identifier-only removal.
    - 3.10: Viewer has budget:view, so event values **are** shown.
    - 4.11: see item 1.
11. **The mock shares state across companies.** `ads-providers.ts:68,181` keeps one in-memory budget map for every company, and `mockAdAccounts` builds account ids from the brand name. Two companies with a brand of the same name would see the same "accounts" and budgets. This is mock-only; note it in KNOWN_GAPS.

## Checked and fine
- **OAuth flow:** state works once, only for the person who started it, and only for its platform. Replaying the callback answers 400 `ads_oauth_state_invalid`. The picker refuses an already-connected account (409) and ids not in the grant, and is gone after one use (the browser shows "This choice has expired"). Deny shows "The account was not connected". Other users and other companies get 404 on the grant, account, sync, mapping and reconnect.
- **Tokens:** sealed, never in API responses, audit, Inbox or the log. The grant is deleted after use and only state hashes are kept.
- **Permissions:**
  - Viewer, Marketer and Agency are refused connect/sync.
  - Viewer is refused mapping and all pacing actions.
  - Agency: no money anywhere (spend, cost per result, daily budget, day spend, conversion values are null), no Pacing (403), and audiences refused with `ads_audience_agency`.
  - Manager sets pacing settings.
- **RLS:** forced on all 14 `ads.*` tables. As whinmkt_app, reads without a tenant error out and cross-tenant updates change 0 rows.
- **Audiences:**
  - Only SHA-256 hashes go out, correctly normalised (email trimmed and lower-cased including `+tag`, IN phone given as "098765 43210" → digits 919876543210 for Meta).
  - Consent checked per identifier.
  - WhatsApp withdrawal drops only the phone hash; erasure and merge remove the person within about 1 minute (triggers plus job); the audience log is logged correctly.
  - Audit holds counts only; no email, phone, hash or click id in audit or the Inbox.
- **Conversions:**
  - Click ids are captured from the form address.
  - Consent is re-read at upload; a withdrawal before upload means "Left out · no consent".
  - Dedupe by event id works; `invalid_click_id` fails at once with Retry; event names and APIs are correct per platform; Paid is not sent without Finance.
  - Retry is refused for Viewer (403) and for another company (404).
- **Spend and mapping:**
  - Synced entries are read-only (409 `spend_entry_synced`).
  - Mapping, remapping to Republic Day and unmapping move all days with no duplicates or losses.
  - A hand entry on the campaign's own line takes those days out, and removing it brings them back.
  - The USD account posts no spend (`currency_differs`).
  - A good sync withdraws the Inbox sync notice.
- **Pacing:**
  - Concurrent applies against a tight cap: only the one that fit was applied; the other two were refused with `ads_pacing_cap` and marked outdated (company lock).
  - Act within limits made exactly 2 changes (shown as "Ads agent · Priya Sharma"), then refused with `ads_pacing_daily_limit`.
  - In "with approval" mode the change waits in the Inbox; I tightened the cap and then approved, and nothing was applied.
  - Undo works; a second undo answers 409.
  - Campaign names (ad or WHIN) like "ignore previous instructions" hold the check (`instruction_like`).
  - Percent 51 is refused.
- **Screens:**
  - EN and AR (right to left) at 1440 and 390 with no sideways page overflow; Hindi pacing checked; handbook status chips (Active, Paused, Sync error, Connected, Synced, Done).
  - Browser connect flow: dialog, test page, picker, "Ad account connected and synced", first sync of 30 days.
