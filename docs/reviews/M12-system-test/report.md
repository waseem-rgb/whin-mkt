# M12 system test

Copy C (`whin-mkt-c`, branch `m12/system-test`, main 35e9298). I reset the database with `pnpm db:reset`, ran with AI_PROVIDER=fake, and signed in as each sample user with password plus the Mailpit code. I ran the guide steps over HTTP for Owner, Manager, Marketer, Viewer, Agency Sam and Layla. In the browser (Playwright) I checked connecting an account through the test OAuth page, the composer, post pages, the Inbox, Listening and the calendar, in EN and AR at 1440 and 390. Screenshots are in `/Users/waseem/Projects/whinora-marketing/screens/m12-review/`. `pnpm test`: all 1188 tests pass. Dev servers are stopped.

## MUST-FIX

1. **A post that is already live on a network gets published there a second time (breaks WD-151).**
   - Where: `apps/api/src/modules/social/social-posts.service.ts:99` (`EDITABLE` includes `scheduled`), `:475` (`writeTargets` ON CONFLICT sets every target back to `pending`), `:654` (`decided` approval sets every target back to `pending`, published ones included).
   - Repro: open "Diwali store hours" (Failed; Facebook published, LinkedIn failed). As Arjun press Try again; the post is now Scheduled. Edit it (PUT) with a new time; the Facebook version shows `pending` while still holding its old address. Send it for approval; approve as Priya.
   - Result: Facebook was published again with a new id (`mx88rttec5bdafdd`, after the seeded `000005fa`). The audit log has a second `publish` entry.
   - Expected: versions already published are never reset to pending, neither on edit nor on approval. Editing a post that is partly published is refused, or touches only the versions that are not yet live.

2. **Posting rights are not checked again when the post goes out.**
   - Where: `apps/api/src/modules/social/social-publisher.ts:154-177` (`publishOne` checks only the account's status). Also `social-posts.service.ts:643-657` (`decided`) and `social-inbox.service.ts:521` (`sendOne`). The comment at `social-accounts.service.ts:174` says "checked again on every post".
   - Repro: Arjun creates "Perm test IG" for Instagram, 2 minutes ahead, and sends it; Kavya approves. Priya sets Instagram's posters to Kavya only (`PUT /v1/social/accounts/<IG>/access`). After 2 minutes the post is **Published** on Instagram. Answers queued by someone who has since been removed are also still sent.
   - Expected: when publishing or sending an answer, check again that the person who sent it for approval (or wrote the answer) may still post to that account. If not, fail that version with a clear reason and an Inbox notice.

3. **The person who wrote the text can approve it (the second pair of eyes is bypassed).**
   - Where: `social-posts.service.ts:621`. The Inbox request's `requestedBy` is whoever presses Send, not who last changed the content. `update` (`:517-555`) does not record or block this.
   - Repro: Arjun creates a post for X. Kavya changes its text with PUT. Arjun sends it for approval. Kavya approves: 200, the post is Scheduled with Kavya's own text, and "Decided: Kavya Nair".
   - Expected: anyone who edited the version being sent (`updated_by` since the last approval) cannot approve it. Refuse with the same "own request" rule the Inbox already uses.

4. **Listening invents mentions in production (missing test-only guard, WD-147).**
   - Where: `apps/api/src/modules/social/social-listening.service.ts:186` (`addKeyword`) and `:236-245` (`poll` always calls `mockMentions`). Only `simulateSpike` (`:257`) checks `nodeEnv`.
   - Repro: with `NODE_ENV=production`, add any keyword. Made-up `.mock.example` mentions are stored, spike alerts are raised, and weekly summaries are sent to the Inbox as if they were real.
   - Expected: in production the test listening source is off. Adding keywords is refused (`social_live_not_built`), or nothing is polled, until a real source exists.

## COULD-WAIT

1. **A refused or failed OAuth callback leaves its state usable.**
   - Where: `social-accounts.service.ts:305-306`. `used_at` is set, then the error rolls the change back.
   - Repro: send a callback with `error=access_denied` (or a tampered code). The database still shows `used_at` empty, and `GET /mock/:network/consent?state=` on the same state answers 200.
   - Expected: the state is used up even on deny or a bad code, as WD-147 says ("used once"). Mark it in its own transaction.

2. **Several leads from one item when requests arrive together.**
   - Where: `social-inbox.service.ts:641` (the check) and `:663` (`pipeline.create` runs outside the lock).
   - Repro: three parallel `POST /v1/social/inbox/<Rohit FB comment>/lead`: all three return 200 and three `pipeline.records` exist.
   - Expected: one lead per item. Reserve it (for example a pending marker or unique key) inside the locked transaction.

3. **The AI draft is not audited and ignores the account's posting rights.**
   - Where: `social-inbox.service.ts:576` (`draft` writes no audit entry and does not call `mayPost`).
   - Repro: run "Suggest an answer" twice. No `social_item` draft entries appear, although WD-153 and guide step 3.16 expect them. After being removed from Instagram's posters, Arjun still gets drafts for Instagram items (200), using AI quota.
   - Expected: audit `draft` without the message words; refuse with `social_account_no_access` like `reply` does.

4. **Deleting a failed post hides a version that is live.**
   - Where: `social-posts.service.ts:692` (`remove` allows `failed` even when a version is published).
   - Repro: "Diwali store hours" (Facebook published) offers Delete. It then disappears from the list and calendar while still live on Facebook.
   - Expected: refuse, or only cancel the failed versions.

5. **X character counting is incomplete.**
   - Where: `social-networks.ts:75-89`. Only the link rule is applied.
   - Repro: `weightedLength('😀'.repeat(200),'x')` gives 200, but X counts emoji and CJK as 2, so it is really 400 and passes our check while X would refuse it. A bare `www.example/…` is counted at full length instead of 23.
   - Expected: X's weighting (twitter-text ranges), and bare domains treated as links.

6. **Sentiment errors on common phrases (WD-154).**
   - Where: `social-inbox-rules.ts:56-60` and the 2-word negation window.
   - Examples:
     - "no complaints, great service" is **negative**: "no" also flips "great".
     - "Not happy with the quality" is **neutral**: "quality" counts as positive.
     - "المنتج ليس جيد" is **neutral**: "جيد" is missing from the Arabic list.
   - Expected: negation stops at punctuation, "جيد"/"ما" are added, and "quality" is dropped as a positive word.

7. **Best time can suggest the middle of the night.**
   - Where: `social-networks.ts:150-165`. A slot backed by a single post wins.
   - Repro: Instagram suggests "Use 9 Dec 2026, 02:00", based on the seeded "Diwali lights reel" posted at 02:49.
   - Expected: a minimum number of posts per slot, or keep to the pack's daytime hours.

8. **Contact audit keeps the handle after erasure.**
   - Where: `social-inbox.service.ts:657` (contact `create` audit has `after.handle` and the name as label).
   - Repro: create a lead from the X complaint, then erase that contact. The audit entry still holds `"handle": "@vikram_home"` and the label "Vikram Rao".
   - Expected: no handle in the audit details.

9. **Account handles are reversed in Arabic.**
   - Where: `apps/web/src/components/social/post-composer.tsx:180` and `:211`, and `accounts-panel.tsx:72` (the `value` string used as the mobile card title).
   - Repro: as Layla in AR, the composer and the 390 account card show "desertbloom.ae@" (screenshots `ar-6-1440.png`, `ar-2-390.png`).
   - Expected: wrap handles in LTR isolation (`<bdi dir="ltr">` or `\u2066…\u2069`), as the inbox already does.

10. **Status words and tones differ from the handbook.**
    - Where: `inbox-item.tsx:30` ("Open" uses the success tone; the handbook says info), and the posts list "Draft" chip (neutral outline; the handbook says info).
    - "Awaiting approval" uses a triangle; the handbook pairs waiting words with a clock.
    - Expected: the tones from `design/finance-ui-guidelines.md` §8.

11. **Two "Account connected" toasts after connecting.**
    - Where: `apps/web/src/app/(app)/social/connect/callback/page.tsx` flow.
    - Seen in `flow-connect-3-done.png`. It is probably the dev-mode double effect, which may also send the callback POST twice.
    - Expected: one callback request and one toast.

12. **The webhook failure limit is per address plus account, and every delivery through the web proxy shares one address.**
    - Where: `social-inbox.service.ts:164-170`.
    - Repro: 30 badly signed POSTs answer 401, then everything answers 429, which would also block real signed deliveries for that account for a minute. Only someone who knows the account id can do this; the real address is a hosting-phase item.
    - Expected: count failures per account only, or exempt valid signatures.

## Checked and fine

- **OAuth:**
  - The state is hashed, tied to the person and the network: another user gets 400, and another company gets 400 under row-level security.
  - The code is HMAC-signed and tied to its state: reusing a code, using it with another state, or tampering with its account all fail.
  - A successful state cannot be used a second time.
  - The redirect address is built by the server; reconnecting with a different account is refused.
- **Tokens:** sealed at rest, never present in any API response, the API or web logs, or the audit log (checked by database and log search).
- **Production guards:** connect, consent, authorize and callback refuse in production; simulate and simulate-spike answer 404.
- **Webhook:**
  - Unsigned or wrongly signed calls get 401; unknown or non-test accounts get the same 401.
  - The body's account must match the connected account.
  - The same item twice is stored once (unique account + external id).
  - "Simulate incoming" goes through the signed path.
- **Row-level security:** forced on all 11 new tables; `whinmkt_app` with no company set raises an error; another company's items, posts and accounts answer 404.
- **Viewer:** posts, accounts, inbox and listening are read-only; DMs hide the sender, text and lead title; reply, draft, lead, assign and close answer 403.
- **Agency Sam:** sees only Lotus Home after switching company, and is refused Lotus Kids for keywords, connect and best time.
- **Workflow:**
  - Self-approval by the person who sent it answers 403.
  - Editing a scheduled post makes it a Draft again (needs a new approval).
  - The brand rules block submitting, and name the problem per network.
- **Retries:** 1, 5 and 15 minutes, then **Failed** after 4 tries with an Inbox notice, Try again offered and editing not offered.
- **Short links:** one per network with `utm_medium=social`, on the Diwali offer campaign.
- **X counting:** a link counts 23 ("42 of 280"); the red counter appears over 280; X answers over 280 are refused.
- **Answers:**
  - The DM window is enforced (Facebook cushion DM gives 409).
  - Priya cannot answer on Instagram.
  - `#mockfail` answers are queued with a next try.
- **AI draft:** an instruction-like comment is flagged and confidence is capped at 0.5; an Arabic draft comes back in Arabic.
- **Leads:** the lead has no email or phone, source `social`, consent `none`; a second lead in sequence is refused.
- **Erasure:** removes the person's inbox items and answers.
- **Listening:**
  - Keyword limit of 10, duplicates refused regardless of case, `<` and one-letter keywords refused.
  - One alert per keyword, kind and company day.
  - The weekly summary covers Monday 23 – Sunday 29 Nov, in company time.
- **Calendar:** shows social posts at their times on their campaign.
- **Screen layout and text:** RTL is right to left with no sideways scroll at 1440 or 390; post text, names and comments are shown as plain text (React escapes them, no `dangerouslySetInnerHTML`).
- **`pnpm test`:** 1188/1188 pass.
