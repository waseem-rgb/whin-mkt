# M08 system test — lead generation, capture and scoring

Independent reviewer, copy C on main c6052b4 (branch m08/system-test), 3 Dec 2026, about 16:40–17:45 IST. Fresh seed (`pnpm db:reset` on `whinmkt_c`). I ran guide steps over HTTP with real sessions (password plus the Mailpit code) as Priya, Arjun, Rohan, Kavya, Sam (Agency, switched to Lotus Retail, Lotus Home only) and Layla. Public endpoints were hit as a visitor who is not signed in: forms, form-confirm, landing pages, the /t/ script, and the ad-lead, missed-call, site-lead and lead-source webhooks. Custom-domain host-header checks were done with curl against :3230. RLS was checked as `whinmkt_app` on all 29 new M08 tables. 74 Playwright screens are in `screens/m08-review/` (EN/AR at 1440/390, Layla AR, public form and page). No real provider, Meta, Google, LinkedIn, DNS, telephony or AI calls were made: mock providers, `.example` addresses, fake numbers, AI_PROVIDER=fake.

## MUST-FIX

1. **A public form answer from anyone attaches to an existing contact found by the typed phone or email. It adds the brand to that contact and sends that person a "thanks for your enquiry" email. If the attacker uses their own email with the victim's phone, the attacker's own confirmation records email + WhatsApp consent "given" on the victim's record.**
   - Code: `leads/lead-intake.service.ts:207-229` (`contactFor` matches `email = $1 OR phone = ANY OR whatsapp = ANY` and `array_append`s the brand before anything is verified). `leads/forms-public.service.ts:209, 234-250` (intake runs at submit). `:329-358` (`confirm` records every ticked purpose on `row.contact_id`, which is the contact matched by phone, not the owner of the confirmed email).
   - Repro, signed out: `POST /v1/public/forms/fm_lotushome_diwali_0001/submit` with name "Mallory Attacker", email `mallory@attacker.example` (new), mobile `+919820126704` (Kavya Pillai, a Lotus Kids-only contact c0c0…0016), budget, consents `["email","whatsapp"]`.
   - Result 1: 201. No contact is made for Mallory. Kavya's `brand_ids` become Lotus Kids + **Lotus Home** and she gets a Lotus Home lead.
   - Result 2: Mailpit has "Thanks for your enquiry, Kavya" sent to kavya.pillai@example.in, and "Confirm that Lotus Home may send you offers" sent to **mallory@**.
   - Result 3: Mallory opens the link and confirms (`POST /v1/public/form-confirm/<token>`). Kavya's consent becomes **email: given, whatsapp: given**, source `form_double_opt_in`, with the proof "Confirmed by the link emailed to this address" — but the address was Mallory's.
   - Result 4: Sam (Agency, Lotus Home only) `GET /v1/contacts/c0c0…0016` → 200, with her full record and consent.
   - Email-only variant: the same submit with only `pooja.menon@example.in` (Lotus Kids only) and no consent also adds Lotus Home, and Sam can read her (200).
   - The same intake serves landing pages and pop-ups.
   - Breaks: WD-63 (double opt-in: "a typed email proves nothing"), WD-61, brand isolation for Agency, and consent proof. It repeats M07 MUST-FIX 2, which was fixed in push (`push-public.service.ts:225` links only after confirmation) but not here.
   - Fix:
     - For unverified public sources (form, landing page, pop-up), never match an existing contact or add a brand at submit time. Keep the answer and lead on the submission, or on a new "unverified" contact, until the emailed link is confirmed.
     - On confirmation, match by the **confirmed email only**.
     - Record channel consent only for the confirmed address. WhatsApp/SMS consent from a typed phone needs its own check, or is not recorded.
     - Don't auto-reply to an existing contact's address from an unconfirmed answer.
2. **An Agency user can pull any contact of other brands into their brand, and write consent for them, through the lead CSV upload.**
   - Code: `leads/lead-sources.service.ts:463-517` (`importCsv`) checks only that the *upload's* brand is the agency's (`mayUseBrand`). It then calls the same `contactFor`, which adds the brand to whatever contact matches. With `confirmProof` it records consent on that contact for every purpose.
   - Repro 1: Sam `POST /v1/leads/import` with brand Lotus Home, CSV `Name,Email\nAnyone,meera.joshi@example.in` (Lotus Kids only), mapping name/email → 200, "created 1". Then `GET /v1/contacts/c0c0…0008` changes from 404 to **200**.
   - Repro 2: with a `Consent` column = `yes`, `confirmProof: true`, purposes `["email","sms","whatsapp"]`, `riya.kapoor@example.in` (Lotus Kids only) now has Lotus Home added and **email/sms/whatsapp given** (source `import`). That consent is company-wide, so Lotus Kids sends can use it.
   - Breaks: Agency limited to its brands, and the consent ledger's integrity.
   - Fix: for an Agency caller (and ideally every source), a row that matches a contact outside the caller's brands must not add a brand or record consent. Report it as "matches a contact you cannot see" and skip it, or create a lead without linking. Audit the refusal.

## CAN-WAIT

1. **Before hosting, the per-address limits act as one shared ceiling.** Public form submits (`form-submit:ip`, 20 per 10 minutes), form views, page views (WD-75, 120 per 10 minutes) and the webhook IP limits use `clientIp()`. Behind the web `/api` proxy that is always the web server's address, so 20 answers in 10 minutes would block every company's forms on the platform. KNOWN_GAPS covers this for sign-in only. Add it to KNOWN_GAPS for forms and pages, and fix it with the trusted-proxy work.
2. **Two simultaneous first answers with the same new email lose one answer.** The second gets a 500 (`contacts_email_unique` at `lead-intake.service.ts:235`) and its whole transaction is rolled back. Repro: two concurrent submits for `race.twin@example.in` with different messages → 201 and 500, and only one submission is kept. Fix: catch the unique violation and retry the lookup, or take an advisory lock on the normalised email or phone in `contactFor`.
3. **Unsigned posts can set a connection's health to Error.** A POST with a bad signature to `/v1/public/{ad-leads,site-leads}/<id>` sets `last_error = webhook_signature_invalid` and writes a log row (up to 60 per 10 minutes). Anyone who knows a connection's address can turn its health red. Consider counting failures without changing `last_error`, or only after N failures.
4. **Lead ROI repeats lead counts in every currency table.** Leads, MQL, SQL and Won are repeated in each currency table, so per-lead and per-won figures divide one currency's money by every lead and every won deal. For example, after Leela was won in USD, the INR table showed won 2 and cost per won INR 7,500, counting the USD deal. Money is never mixed, but count won deals only in their own currency's table, or say on the screen that counts cover all currencies.
5. **The hosted form's page language does not follow `?lang=`.** On `/f/<key>?lang=ar` the form itself is right to left and in Arabic, but `<html>` stays `lang="en" dir="ltr"` (screen readers). Set them from the form's language.
6. **Bad links inside hero/text markup are not refused at publish.** They are rendered as plain text, which is safe, but the person is not told. `checkTextLinks` is not applied to the hero `text`.
7. **`/_next/static/<missing>` on a custom domain redirects to `/sign-in`** (307), which then answers 404. Harmless, but should answer 404 directly.

## Guide step fixes

- "Before you start" step 1: add "(copy C: `whin-mkt-c`, database `whinmkt_c`)". Only the ports are mentioned now.
- M08-01 step 11: name the budget choices (the API values are e.g. `under-5000`), so a tester knows what the developer check expects.
- M08-01 step 15 says "No new contact … Priya Shah keeps her name". After MUST-FIX 1 the expected result changes: the answer waits for email confirmation before it is linked. Update the step with the fix.
- M08-09 step 7 (CSV): add an Agency check after MUST-FIX 2. Sam uploads a row with a Lotus Kids-only email → that row is not linked and no consent is recorded.
- M08-01 step 16 ("Arjun can edit and publish"): Marketers can also **unpublish** landing pages and rename pop-ups (content:edit). That is fine, but say so in M08-02/M08-03 step 16/11, so testers don't read Arjun as read-only there.

## Verified working

- **Webhooks:** missing or forged signatures → 401 on ad-leads, missed-calls, site-leads and lead-sources. The Whinora signature has a 5-minute window. Replays are deduped:
  - per platform lead id (`ad_lead_log_once_idx`)
  - per call id (`missed_calls_number_id_call_id_key`)
  - per enquiry id (`site_lead_log_once_idx`, under an advisory lock)
  - per Idempotency-Key (`source_deliveries_pkey`)

  Each connection has its own sealed secret, and webhook lookup is a narrow RLS policy per connection id.
- **Same-origin:** a cross-origin form POST (`Origin: https://evil.example`) → 403. The embed uses an iframe. Webhook paths are exempted by exact regex only.
- **Pages, XSS and CSP:** `<script>`, `onerror`, quotes in the SEO title/description, hero heading, button label, text and video title are all escaped. `javascript:` and quoted button links are refused. Videos are limited to youtube-nocookie and Vimeo. Merge tags show as plain text. Published pages carry a strict CSP: `default-src 'none'`, `script-src 'self'`, style by hash, `form-action 'none'`, `frame-ancestors 'none'`.
- **Custom domains:**
  - On `diwali.lotus-home.example`, `/` and published slugs → 200.
  - `/sign-in`, `/api/v1/session`, `/api/auth/*`, `/api/V1/…` and `..`-encoded paths → 404.
  - `/api/v1/public/*` and `/f/*` pass through.
  - An unknown host → 404. An upper-case host or one with a trailing dot is normalised.
  - On the app host, `/site-host` without the header is rewritten to not-found.
- **Consent / guard / window:**
  - Email auto-replies offer only service templates; promotional ones are `allowed: []`.
  - A pending double opt-in gives a `consent_pending` basis (service template only).
  - A missed-call lead's qualifying run stops with `whatsapp_window_closed` (WD-88).
  - The click-to-WhatsApp qualifying question went through the guard (`decision: allow`, service).
  - A missed-call callback with no SMS template → skipped `lead_no_template`.
- **Isolation:**
  - Layla gets 404 on every Lotus M08 object (ad, missed-call and site connections, lead sources, costs, pop-ups, domains, pages, forms, submissions and CSV, leads, move/won-amount).
  - Rohan (Viewer) gets 403 on every M08 write. Arjun gets 403 on connections, tests, costs and settings.
  - Rohan's submissions, CSV, lead inbox and site-paste preview are masked.
- **RLS:** all 29 new tables have FORCE RLS. With no tenant they raise an error. Each tenant sees only its own rows (totals match the admin counts). A cross-tenant INSERT is refused.
- **ROI:** INR, AED and USD stay in separate tables; IndiaMART shows INR 15,000 cost, 72,000 revenue and 380.00% ROI. A 3-decimal USD amount is refused. Layla sees AED only. Rohan's CSV masks names as `•••`.
- **Routing/SLA races (code review):** pipeline settings are locked `FOR UPDATE` in `onLead` (round robin). SLA alerts use `FOR UPDATE SKIP LOCKED`. A move locks the lead. Two concurrent click-to-WhatsApp ad replies from a new number made one contact and one lead.
- **UI:** no sideways scroll on any of the 74 screens (EN/AR 1440/390, Layla AR, public form and page). AR pages are `dir=rtl`.
- `pnpm test` passed (13 + 215 + 491 + 992, exit 0).

## Not run

- WHIN-CRM status webhooks (WD-68 event-id dedupe).
- The AI "Suggest weights" and lead-summary chips.
- Scoring two-tab concurrent save.
- Pop-up exit-intent behaviour and DNT/consent in a real browser.
- Erasure hold (`held_erased`).
- A live-mode ad connection.
- HI-language screens and 834/dark.

Note: the `whinmkt_c` data now holds the repro changes. These include Kavya/Pooja/Meera/Riya with Lotus Home added, the consents above, a Leela USD won amount and an AED cost, the Diwali page republished as version 3, and an archived "XSS probe" page. Run `pnpm db:reset` before reuse.
