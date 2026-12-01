# M01 system test — Contacts, segments and consent

Reviewer: fresh system-test reviewer (did not build M01), commit 3a7eef3 on main, 1 Dec 2026. API calls through :3200 as all six sample people, read-only psql and `BEGIN … ROLLBACK` tests as `whinmkt_app`.

## MUST-FIX

### MF-1 · Seeded contacts carry the other company's brand (seed; breaks M01-08/M01-06/agency steps)
`apps/api/scripts/seed-contacts.ts:105` selects `tenant.brands` as superuser (RLS bypassed) → all companies' brands; line 117 gives Lotus contacts Desert Bloom's brand (19/25) and vice versa. Effects: preference page shows no brand, `/unsubscribe/<token>` says "…**null** से…", STOP reply "messages from  on this channel", agency and brand-scoped counts wrong. The API itself refuses foreign brands on POST /v1/contacts (seed-only bug).
Fix: filter brands by the seeded company (check seed-segments.ts, seed-privacy.ts); seed self-check; a DB trigger refusing brand ids of another company; fall back to the company name when a brand name is null (`preferences.service.ts:157-158`, `apps/web/src/app/unsubscribe/[token]/page.tsx:30-32`).

### MF-2 · An imported "given" can override a later withdrawal (WD-18, WD-22)
`imports.service.ts:309` stamps consent at `collectedOn`+`T12:00:00Z`; line 470 only refuses dates after today 00:00 UTC; current status = latest `occurred_at`. Import at 10:00 IST with today's date → "given" dated 7.5 h in the future → a STOP/unsubscribe at 11:00 IST (05:30Z) never wins. Breaks "withdrawal applied within 5 minutes".
Fix: import consent time = LEAST(start of collectedOn in the company time zone, now()); clamp staff `occurredAt` to ≤ now (`consent.service.ts:235` allows +5 min); `CHECK (occurred_at <= recorded_at + interval '1 minute')` on `contacts.consent_records`; test: import at 04:30Z with today's date, withdraw at 05:30Z → withdrawn.

### MF-3 · An erased person comes back through CRM "Sync now" (WD-24)
`contacts.service.ts:730-757` `pullFromCrm` creates contacts without a tombstone check (only import and STOP/START check). Also manual re-create of an erased email succeeds (201) with no warning.
Fix: tombstone check in `pullFromCrm` (skip, count "skipped: erased"); on POST/PATCH /v1/contacts answer 409 with a confirm step and audit.

### MF-4 · "Delete my data" on the preference page: one click, no confirmation, no dedupe, treated as verified (WD-25)
`preference-form.tsx:91` no confirm; `privacy.controller.ts:121-133` no rate limit/dedupe (3 clicks → requests #7–#9); staff can erase at once and the screen doesn't say the identity is unverified. Links never expire and travel in every marketing email.
Fix: confirm dialog → request "awaiting confirmation" → email to the address on file with a single-use 24 h HMAC link (stored hashed); no email on file → "Needs identity check"; Erase disabled until confirmed ("The person has not confirmed this request yet"); 30-day clock from confirmation; dedupe open requests of the same type; rate-limit all `/v1/public/preferences/*` POSTs per token and per address (`request-limits.ts`); same for "Request my data"; update WD-25.

## CAN-WAIT
1. No rate limit on public endpoints (192-bit MAC checked before any DB read — abuse/load only) — hosting phase.
2. STOP/START reply for an unknown number has an empty brand (`inbound-keywords.service.ts:80`) — fall back to the company name before M07.
3. Staff can record consent with any source and type IP/device (`consent.service.ts:224`) — limit staff to `manual` (`api` later), refuse IP/device from staff.
4. Merge can turn a withdrawal into "given" (copied records keep their dates) — if either side's latest record for a purpose is withdrawn/objected, add a new withdrawal to the survivor.
5. Draft imports keep raw rows (personal data) until discarded — purge drafts after 7 days.
6. Preference links never expire — rotate per send (M06), expire after 12 months unused.
7. A forwarded link holder can opt the person in — M06 double opt-in for new email consents.
8. Formula values stored as-is in names; both CSV writers neutralise them — any future export must reuse those helpers.

## Guide step fixes (docs/testing/M01-contacts-segments-and-consent.md)
- Before you start 3: open **http://localhost:3200** (not 5180).
- 8.1: needs developer knowledge — replace with a browser way to get the preference link (better: a "Copy preference link" action on the contact page); after MF-1 the page names **Lotus Home**, never *null*.
- 8.2, 8.8: fail until MF-1.
- 8.11: name the contact (Diya Reddy, +919820031676). 8.12: write the exact on-screen START result.
- 2.9: TextEdit → Format → Make Plain Text, delete the last line, save as UTF-8 .csv.
- 2.13: Kavya's row says `no` → Email Withdrawn after 2.11, still Withdrawn after the update.
- 3.12: "10 contacts" (re-check after MF-1). 5.12: rewrite for the MF-4 confirmation flow.
- Every section: "If you ran other sections out of order, run `pnpm db:reset` first."

## Verified working
Token enumeration resistance (company-part swap, MAC flip, garbage, 500 chars → same 404); revoked/erased links dead; only token row id stored. CSRF on public POSTs (only RFC 8058 one-click exempt, email-withdraw only); `/u` GET changes nothing. Consent ledger append-only (app role and owner role refused, TRUNCATE trigger); tombstones and events protected; `forCompliance` live. Segments: member leaves ~1 s after withdrawal; default exclusion 25/18/7; include-non-consented Owner only; cycles, depth > 3, > 50 conditions refused; injection refused; `%`/`_` literal; other company's segment refused. Imports: Hindi/Arabic headers; one bad row → nothing saved; bought list refused; future date refused; PDF-as-CSV and corrupt XLSX refused; erased person not re-added. Erasure: lower-case "erase" refused; marketer 403; personal fields null, consent and tombstones kept, links dead, restore refused, audit clean. STOP/START per WD-23. Isolation across all new endpoints; agency (Lotus Home) 10 contacts, other brands 404, company-wide segments 404; viewer masked; marketer export 403; audit masked; public notices language fallback.

Guide steps run for real: 1.1, 1.2, 2.2, 2.3, 2.5, 2.8, 3.11–3.13, 4.1–4.3, 5.8–5.10, 6.2, 6.9, 6.12–6.14, 8.1, 8.2, 8.7–8.13 — all passed except 8.2 and 8.8 (MF-1).
