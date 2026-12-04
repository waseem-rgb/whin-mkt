# M14 system test

Copy C (`whin-mkt-c`, branch `m14/system-test` at 6af6e56). Fresh `pnpm db:reset`, AI_PROVIDER=fake, web :3230 and API :4230. I tested the API by hand (as Owner, Manager, Marketer, Viewer, Agency and the Desert Bloom Owner, plus public calls), sent signed and forged webhooks to the mock gateway, checked RLS while connected as whinmkt_app, and took UI screenshots in EN and AR at 1440 and 390. `pnpm test` passed in one run: 25 + 64 + 99 files, 219 + 625 + 1303 tests, exit 0. My dev servers are stopped. I changed no code and made no commits.

## MUST-FIX

1. **A 100% promo code (or a fixed amount at or above the price) leaves the registration stuck and the "Pay now" button gives a 500 error.**
   - **Where:** `payments.service.ts:375-382` makes an order with total 0, but the database refuses it (`orders.total CHECK (total > 0)` in `migrations/1769700000000_events-tickets-payments-followups.sql:134`). Both promos are accepted when saved (`payment-rules.ts:194`, `:240`). `events-public.service.ts:333` only logs the failure.
   - **Repro:** as Kavya add a paid ticket "Webinar pass" at 499 to the Webinar, and promo `FREE100` (percent, 100). Register with `free100`.
   - **What happens:** register returns `pending_payment` with `checkoutUrl: null`, and the log says `violates check constraint "orders_total_check"`. `POST /v1/public/event-tickets/<token>/pay` returns 500 `internal_error`. The ticket page still shows `canPay: true`. The seat is held for 15 minutes and then dropped.
   - **Expected:** a total of 0 confirms the place at once with no payment step (no order, or a zero receipt). Otherwise refuse a promo that brings the price to 0 when it is saved and when it is used.

2. **A late payment can oversell the event.**
   - **Where:** `markPaid` (`payments.service.ts:589-591`) confirms any registration still marked `pending_payment` without checking `hold_expires_at`. But the seat counts (`event-store.ts:65` `HOLDS_PLACE`) already treat an expired hold as free, so someone else can take that seat before the 15-second worker cancels the hold.
   - **Repro (ticket type with 3 places):** registration B is on hold. Set B's `hold_expires_at` to the past. Register C right away; C gets `pending_payment`, the last place. Send a valid signed `payment.succeeded` for B's order.
   - **What happens:** B is `confirmed` and C still holds a place: 4 places held on a type of 3. If C pays too, the event is oversold.
   - **Expected (WD-197):** if the hold has run out (`hold_expires_at <= now`), treat the payment as `paid_late`: cancel the registration with `cancelled_by='payment'` and refund it automatically. Or re-check event and ticket capacity under the event lock before confirming.

3. **When an event is cancelled, a partly refunded order keeps the rest of the money.**
   - **Where:** the worker (`payments.service.ts:855`) and `afterPayment` (`:631`) only pick orders with `o.status = 'paid'`.
   - **Repro:** pay 449.10 for the Webinar pass. Refund 100 (the order becomes `partly_refunded`). Cancel the event and wait more than 30 seconds.
   - **What happens:** the fully paid orders were refunded, but the partly refunded one stays `partly_refunded | total 449.100 | refunded 100.000`. 349.10 is never returned.
   - **Expected (WD-197, "paid orders of a cancelled event are refunded by the system"):** include `partly_refunded` orders and refund what is left (`readRefundAmount` with no amount already does that).

## COULD-WAIT

1. **The check-in app never clears its guest list from the device** (`apps/web/src/components/events/checkin-app.tsx:116-127`; `indexedDbStore().clear` in `apps/web/src/lib/events.ts:605` is never called by the app).
   - **Repro:** open the check-in app as Arjun, then take him off the staff list, or sign out.
   - **What happens:** reopening the page first shows the kept short names from IndexedDB, and the roster call then answers 403 `event_not_staff`. The same happens after the event ends and after a guest is erased.
   - **Expected:** clear the event's store on 403/404, on sign-out and some time after the event ends. Guide step 3.13 says "No guest list is kept".

2. **An offline scan that arrives after the follow-ups ran is half-applied** (`checkin.service.ts:130`; it does not check `followups_done_at`).
   - **What happens:** the guest gets `checked_in_at` but keeps `no_show_at`, and no "came" event or score change is recorded.
   - **Expected:** record the check-in and treat it like a correction (clear `no_show_at`, record `event_attended`, re-score), or refuse it.

3. **Attendance marks are not locked after the follow-up** (`followups.service.ts:98-112`).
   - **What happens:** WD-199 says marks are locked once the follow-up ran, but the code allows corrections and records a new attended / no-show contact event on every toggle. Toggling repeatedly can start journeys again and change scores again.
   - **Expected:** either lock the marks, or update WD-199 and record at most one change per registration.

4. **"Follow up now" ignores the promotional window** (`events.service.ts:590` → `followups.service.ts:127`).
   - **What happens:** outside the window, the marketing thank-you and missed-you emails are blocked by the Compliance guard and never retried, because `followups_done_at` is already set. I found this by reading the code; I did not run it.
   - **Expected:** queue the marketing emails until the window opens (WD-199), or warn the person before running.

5. **The WHIN-Finance mock payment page is not refused in production** (`payments.service.ts:528` and `:553`; `mockOnly()` is missing, and Finance "mock" mode is not blocked in production).
   - **Risk:** in production, a company left in Finance mock mode lets anyone with the link confirm a ticket without paying.
   - **Expected:** the same `payments_mock_not_in_production` refusal as the gateway mock (WD-200).

6. **The promo use limit is not checked again when someone moves up from the waitlist** (`event-store.ts:97-124`, `payments.service.ts:374`).
   - **What happens:** a waitlisted registration with a code that has since been used up still gets the discount when it moves up. The current promo value (possibly edited since) is also applied at checkout time.
   - **Expected:** check the limit when the person moves up, and apply the value as it was when they registered.

7. **Viewer and Agency can read the receipt company details** (`events.controller.ts:45`: GET `payment-settings` only needs `events:view`).
   - **What happens:** the answer includes the GSTIN and address. WD-201 says receipt company details need `events:manage`.
   - **Expected:** limit the fields to `events:manage`, or change WD-201 if this is intended.

8. **Guide step 2.6 is wrong** (`docs/testing/M14-events-and-webinars.md:97`).
   - **What happens:** Marketer has `budget:view`, so Arjun does see the revenue totals (checked: `revenue: paid 948.10 / refunded 100.00`).
   - **Expected:** fix the expected result in the guide.

## Checked and fine

- **Webhooks:** a forged signature gets 401, a timestamp older than 5 minutes gets 401 `webhook_signature_expired`, and a replay of the same event id gets `duplicate: true` and changes nothing. A wrong amount or currency is stored as `amount_mismatch` and nothing is confirmed. A second success with a new event id is `already_paid`, and a "failed" after "paid" is ignored. The order is looked up under the path company's RLS. The receipt number is set once.
- **Promo codes:** case-insensitive. The use limit holds (the second use got `event_promo_used_up`) and is counted under the event row lock. Negative values and 3-decimal amounts are refused. The discount never takes the price below 0.
- **Tax:** GST 18% comes from the country pack. Amounts are bigint minor units and strings in the API. Receipt HTML is escaped.
- **Refunds:** need `events:manage` (Marketer and Agency get 403). Over-refunds, negative amounts, 3 decimals, numbers sent as non-strings and orders from another event's path are refused. Partial refund works. A full refund frees the seat and moves the waitlist up. Orders and revenue for Viewer: 403; Agency sees orders but no revenue.
- **Join link and QR:** the join link and QR are shown only for confirmed registrations, the right mode and a published event; the ICS LOCATION follows the same rule. ICS text escapes CRLF, `;` and `,`, and CN is sanitised.
- **Public pages:** an unknown key gives 404, a bad ticket token 404, and a CRLF/HTML title is refused (400).
- **Tenancy:** all 12 `events.*` tables have RLS on and forced. Connected as whinmkt_app with no company set, every table refuses ("No tenant context"). Cross-tenant event reads give 404, and an Agency user sees only Lotus Home after switching company.
- **Check-in:** the first scan to reach the server wins; a later scan from another device gets `already` with the first device's name, and sending the same scan again gives the same answer. Viewer gets 403. Arjun at an event where he is not staff gets 403 `event_not_staff`. A walk-in at a full event as Marketer gets 409 `event_walk_in_full`, and asking for "above capacity" without `events:manage` gets 403. The roster holds only hash, short name, mode and status. The service worker never keeps `/api/` answers.
- **Erasure and audit:** erasure clears registration names, emails, consents, IP and UTM. `events.messages` and `checkin_ops` hold no personal data. Event audit entries hold ids, amounts and counts only.
- **UI:** 24 screenshots (EN and AR, 1440 and 390; list, tickets, orders, follow-up, check-in app, public page, ticket page, mock pay page) are in `/Users/waseem/Projects/whinora-marketing/screens/m14-review/`. Arabic pages are right to left, and no page scrolls sideways.
- **`pnpm test`:** all green.
