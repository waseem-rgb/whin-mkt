# M16 system test

I reviewed the code against the spec on branch `m16/system-test` in whin-mkt-c, against M16-01 to M16-03 and WD-213 to WD-217. I ran targeted tests: API `src/modules/surveys` passed 9 of 9, and web `src/i18n` with `csp.test.ts` passed 194 of 194. I did not run a hand test in the browser, and I changed no code and made no commits.

## MUST-FIX

1. **An anonymous answer can be linked back to the person.** `apps/api/src/modules/surveys/survey-public.service.ts:126` and `:129-131`.
   - **Scenario:** for an anonymous survey answered through an email or WhatsApp invite, the response is saved with `contact_id` and `invite_id` set to NULL. But the invite row keeps `contact_id`, `status='answered'` and `answered_at = now`, and the response gets `submitted_at = now`. That is the same timestamp, to the millisecond, along with the same `survey_id`, `via` (channel) and `language`. Anyone who can query the database (support staff, a report, a future "invites" screen) can join `invites.answered_at = responses.submitted_at` and get the named answer, including the free-text comments. So "anonymous: no contact or invite kept with the answer" (WD-216) does not hold.
   - **Fix:** for anonymous surveys, mark the invite as used without the time: set `answered_at` to NULL, or truncate it to the day. Also coarsen the response's `submitted_at`, for example to the hour, or round both differently so they cannot be joined. Add a test that asserts no invite row can be joined to the anonymous response.

2. **One person can block the hosted link and embed for everyone.** `apps/api/src/modules/surveys/surveys.controller.ts:128-131`.
   - **Scenario:** the per-link limit `survey-answer:token:<token>` allows 20 answers per hour. For the hosted link and embed, `<token>` is the survey's single public key. So the whole public survey takes at most 20 answers an hour from all visitors put together. The limit is also checked before the body is validated, so one script sending 20 junk POSTs an hour shuts out every real respondent. That breaks the "Hosted link and embed" criterion for any real site.
   - **Fix:** keep the per-link limit for invite tokens only (one person, one link). For public keys, rely on the per-address limit (optionally per address plus key), plus a high per-key ceiling (for example thousands an hour) that only guards against floods.

## SHOULD-FIX

- **CW-1: the raw invite token is stored in the database.** `surveys.controller.ts:129` puts the 43-character token into the rate-limit key `identity.rate_limits.key` (`request-limits.ts:20`). This goes against WD-216's "only its SHA-256 is stored". Anyone who reads that table can answer as the contact. Fix: key the limit on `hashToken(token)` when the token matches `INVITE_TOKEN`.
- **CW-2: personal invite pages can be framed by any site.** `apps/web/src/lib/csp.ts:19` makes every `/s/*` path embeddable (`frame-ancestors *`), including personal invite tokens. Only the 16-character public key needs embedding. The clickjacking risk is low, because an attacker would need the token. Fix: embeddable only when the segment matches `^[a-z0-9]{16}$`.
- **CW-3: the embed may not load in some browsers.** `apps/web/next.config.ts:27` excludes `f/` and `t/popup/` from `X-Frame-Options: SAMEORIGIN`, but not `s/`. So `/s/` sends both `X-Frame-Options: SAMEORIGIN` and `frame-ancestors *`. Modern browsers follow the CSP, but older browsers and some in-app web views follow `X-Frame-Options` and the embed breaks there. Fix: exclude public-key `/s/` paths, as `/f/` already is.
- **CW-4: the anonymous flag can change after invites have gone out.** `surveys.service.ts:223` lets `anonymous` be switched from true to false while invites are out or answers exist. Someone who opened a page labelled anonymous, and submits after the switch, is named. Fix: lock `anonymous` once any invite has been sent or any answer has come in, as the questions already are.
- **CW-5: "Run now" is not limited to an agency member's brands.** `surveys.service.ts:309` (`runNow`) runs the triggers of every brand in the company and returns counts across all of them. Agency members have `surveys:send`. Fix: filter to `company.brandIds`, or return only their brands' counts.
- **CW-6: the AI summary can send more than 200 comments.** `surveys.service.ts:376-382` takes the 200 latest *responses*, then flattens every text question. With several text questions, more than 200 comments go to the model; WD-217 says at most 200. Fix: `.slice(0, 200)` after the flatMap.
- **CW-7: a personal-data request export leaves out survey free text.** The export bundle (`privacy/requests.service.ts` `bundle`) has no survey answers. Only the score and category come through, via the `survey_answered` timeline event; the free-text answers are missing. Fix: add the contact's responses to the bundle. The same gap exists for M15 loyalty data, so it could be recorded as a known gap instead.
- **CW-8: the referral email may name the wrong brand.** In `survey-public.service.ts:185-188`, the referral link is the loyalty programme's, and there is one programme per company with its own `brand_id`. The email goes from the survey brand's `feedback@` domain, under the survey brand's name. When the two brands differ, the email names the wrong brand. Fix: require `p.brand_id = survey.brand_id`, or brand the email with the programme's brand.

## Notes

- **Tokens:** 32 random bytes (base64url) with only the SHA-256 stored. The public key is about 82 bits (a small modulo bias, which doesn't matter here).
- **Survey status:** `company_of_invite` and `company_of_key` (SECURITY DEFINER) resolve only active surveys, so closed, draft and archived surveys, and disabled links, give 404.
- **One answer per invite:** guarded by `UPDATE … WHERE status <> 'answered'` inside the transaction. Expiry is checked on both the page and the answer. The links in the email (`?score=n`) only pre-select a score; they never submit, so link scanners do not answer. The honeypot works.
- **Public page data:** returns no personal data, only the brand, the survey's words and the questions. `noindex` and `no-referrer` are set in the page metadata.
- **Invite sending:**
  - Email and WhatsApp go through the sending gate and the messaging Compliance guard with category promotional or marketing.
  - Email carries `List-Unsubscribe` and `List-Unsubscribe-Post` plus the footer link.
  - WhatsApp needs an approved template in Meta's Marketing category.
  - The throttle covers any survey with status sent, pending or answered.
  - Blocked or failed invites drop their token hash.
- **Detractor task:** only for named answers (none for anonymous answers or the hosted link). It goes through `PipelineService.create`, so the CRM-or-built-in choice is reused, and failures are recorded as `task_failed`.
- **Promoter referral:** goes through the gate as promotional with the unsubscribe headers.
- **Segment survey rule (`segment-rules.ts:433-450`):** fully parameterised and run inside the tenant, so RLS applies. It reads the latest scored answer, and anonymous answers are excluded. `did:false` with a category also includes contacts who never answered, which looks intended. The rule does not scope the survey or brand to the segment's brand (minor).
- **Tables and permissions:** all three tables call `enable_tenant_isolation` with minimal grants (DELETE only on responses). Every route has a permission check, and `surveyOrFail` applies `mayUseBrand`. Viewers can read answers, comments and the export without names, which is WD-217 as designed.
- **CSV export:** defuses `= + - @`, tab and carriage return; names and emails appear only with `contacts:export`; the export is audited.
- **Erasure:** unlinks the response's contact and invite, removes free text, and nulls invite token hashes. The invite row still holds `contact_id` and `answered_at`, but the contact is blanked, so the residual risk is low; it is still worth fixing alongside MUST-FIX 1.
- **AI summary:** `knownNames` are passed for masking, comments are cut to 500 characters, there is a limit of 10 a minute (`ai-scope.ts:55`), and the output is checked and capped.
- **Languages:** EN, AR and HI error messages are present, and the web catalogue parity tests pass.

## Verdict

**Not passed: 2 MUST-FIX and 8 SHOULD-FIX.** The two must-fix issues are the anonymous-answer link through the matching timestamps and the 20-per-hour limit on the hosted link and embed. Both are small changes. Once they are fixed and the hand-test guide passes, M16 can pass. The other findings are minor or hardening.
