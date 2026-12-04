# M15 system test

Scope: I read the loyalty API (engine, store, rules, service, public, mail and controller), the migration, the `/ref` page and join form, and the erase step in `privacy/requests.service.ts`, and checked them against WD-205 to WD-212 and the hand-test guide. Copy C, branch `m15/system-test`. I changed no code and committed nothing.

## MUST-FIX

**1. Points are matched by order number across the whole company, not per customer, so one customer's refund can take another customer's points**
- Where: `apps/api/src/modules/loyalty/loyalty-engine.service.ts:97-98` (the order key is `order:<order>` with no contact), `:106` (the earn key `mkt:order:<n>:earn`), `:111` (a refund looks up that key without checking the contact), `:120` and `:128` (`reverseFor` and the referral lookup `purchase_ref = 'order:<n>'`).
- Scenario A: Lotus has two brands, and each shop numbers its orders from 1001. Customer A buys with order "1001" and earns points. Customer B later buys with order "1001" and earns nothing, because the key is already taken. If B is a referred friend, the referral is still rewarded, because `onPaidPurchase` runs whether or not the points were posted.
- Scenario B: anyone who can add a timeline event to some contact can send `POST /v1/contacts/<B>/events {"type":"purchase_refunded","summary":{"order":"1001"},...}`. That takes back customer A's points, and A's referral rewards too if A's referral is on that order. Customer A can belong to another brand, so this includes an Agency user limited to one brand. Ticket refunds (`orderNumber`) are affected the same way.
- Fix:
  - Put the contact in every MKT key: `mkt:<contact_id>:order:<n>:earn`, and the same for `purchase_ref`.
  - In `reverseFor`, apply a refund only when the earn's member belongs to the refund event's contact.
  - Call `onPaidPurchase` only when the earn was actually posted, or when the order is new for that contact.

**2. Finance credit notes and void invoices stop taking points back once the source is no longer WHIN-Finance (breaks WD-206)**
- Where: `loyalty-engine.service.ts:182-186`. `processFinance` returns 0 unless `source === 'finance'`, and credit notes are read only inside it.
- WD-206 says refunds and credit notes "always take points back, whichever source is active". Scenario: Layla switches to Finance, and invoice INV-1 earns 200 points. She switches back to WHIN-MKT purchases. A credit note or void on INV-1 is then never applied, so the member keeps 200 points, and a referral rewarded on INV-1 is never reversed.
- Fix: whenever Finance is connected, read credit notes and void invoices whatever the source, because the earn keys already make this safe to repeat. Only the paid-invoice earning should depend on `source === 'finance'` and the cut-over date.

## SHOULD-FIX

- **CW1: a redemption racing the daily expiry can push a balance below zero.** `redeem` locks only the member row (`loyalty.service.ts:553`). `daily()` reads the ledger and posts the expiry without that lock (`loyalty-engine.service.ts:286-292`). A redemption committing during the daily run can spend points that the expiry then also removes. Fix: lock each member (`SELECT … FOR UPDATE`) in `daily()` before reading their ledger.
- **CW2: cancelling an out-of-date code gives the points back.** `cancelRedemption` (`loyalty.service.ts:601-604`) accepts a code whose `expires_at` has passed but which the daily run has not yet marked expired. That returns the points, against WD-210 ("an unused code that expires does not give the points back"). Fix: refuse when `expires_at <= now`.
- **CW3: a `pending_credit_note` redemption can get stuck with the points taken.** If WHIN-Finance is disconnected or keeps failing, the member has lost the points and has no reward. Cancel accepts only `issued` with `code` delivery (`:603`). Fix: allow cancel, with points back, for `pending_credit_note`, or show it to staff.
- **CW4: a member email can go out twice.** The send-once check reads `loyalty.messages` before sending and writes the row afterwards (`loyalty-mail.service.ts:76` and `:114`). The worker and **Run now**, or a redemption's credit-note step and the worker, can send the same email twice. Fix: claim the key first with `INSERT … ON CONFLICT DO NOTHING` and a pending status, then send.
- **CW5: refunds and credit notes don't update the tier straight away.** `reverseFor` never calls `refreshTier`, so a fully refunded Gold purchase leaves the member Gold until the next daily run. Fix: run `refreshTier` (and its audit and timeline entries) after a reversal.
- **CW6: erasure leaves free text in the ledger.** A hand adjustment stores the staff's free-text `note` in the ledger (`loyalty.service.ts:83`). After erasure, WD-212 says the ledger keeps "only amounts and ids", but notes like "goodwill for Mrs Sharma" remain, and the API role cannot update the ledger. Fix: keep adjustment notes outside the ledger, or blank them with a SECURITY DEFINER step during erasure.
- **CW7: purchases can be lost at the cut-over.** `switchSource` catches up WHIN-MKT purchases in one transaction (`loyalty.service.ts:269`) and flips the source in another (`:270-273`). A purchase recorded between the two, dated before the cut-over, never earns once the source is Finance. Fix: do the catch-up and the flip in one transaction, holding the programme lock.
- **CW8: a refund without an amount is ignored.** `processMkt` skips any event with no amount (`:99`). Today the API requires an amount, so this is safe for now. It will matter if connectors or CSV can send "full refund" events without one.

## Notes

- **Tests:**
  - API `vitest src/modules/loyalty`: 2 files, 15/15 passed.
  - Web `src/components/loyalty` plus `src/i18n`: 5 files, 194/194 passed, including the check that EN/AR/HI have the same keys.
  - Every loyalty error code used has a message in `errors/messages.ts`.
- **No live smoke test.** The API and web servers on 4230/3230 were not running, and the `whinmkt_c` database has no `loyalty` schema yet. I did not run migrations or start the servers. The `/ref` page, the Viewer and Agency checks and Mailpit were reviewed from the code only.
- **Checks that looked right:**
  - **Tenant isolation:** all 9 tables call `app.enable_tenant_isolation`. The ledger and messages tables are insert-only for `whinmkt_app`. The two SECURITY DEFINER functions return only a company id. Referral codes are unique across companies, and a code clash with another company is retried correctly under RLS.
  - **Money:** arithmetic uses BigInt scaled decimals and rounds down. Amounts are `numeric`. FIFO expiry (`dueToExpire`) is correct. Proportional reversals are capped at what is left.
  - **Redemption:** it is atomic (member and reward rows locked; stock counted inside the lock). Using a code is single-use (`FOR UPDATE` plus a status re-check).
  - **Permissions:** Agency is blocked (members and member answer "not found", the contact card returns nothing). The Viewer gets no names, and money needs `budget:view`. Run now, settings, adjust and review need `loyalty:manage`.
  - **Referrals:** `/ref` shows only the brand, programme and friend points, never the referrer, with `no-referrer` and `noindex`. The consent box starts unticked and consent is recorded only when ticked. A refusal gives the same "thanks" answer and is audited. Existing contacts are never matched (lead intake), which also stops self-referral by email; self-referral by phone and contact is checked too. The time token and honeypot work, and the 50-bit codes can't practically be guessed.
  - **Member emails:** they go through the sending gate. Tier change is sent as promotional with an unsubscribe link; the others are transactional. Desert Bloom's sandbox blocks are logged as blocked.
  - **Erasure:** it closes the membership, clears the code and short link, archives the link and clears the device and network hashes.
- **Already known gaps (not findings):**
  - The per-address join limit of 10 per 10 minutes is shared by every visitor behind the `/api` proxy (gap M00-04 and the M15-03 gap). Until real client addresses are passed, it limits referral sign-ups for all companies together.
  - Device ids are set by the browser, so they are easy to fake.
- **Behaviour the owner may want to change:** under WD-208 any refund within 14 days, even a 1% partial refund, takes back both referral rewards.
- **Small:** tier drops in the daily run write a timeline event but no audit entry (`loyalty-engine.service.ts:315-319`).

## Verdict

**Not passed.** Two MUST-FIX items:
1. Order keys and refunds not tied to the customer, which lets a refund take another customer's points, across brands too.
2. Credit notes ignored when the source isn't WHIN-Finance.

Both are small, local fixes in `loyalty-engine.service.ts`. After them, and ideally CW1 to CW4, M15 should pass a re-check plus the hand test.
