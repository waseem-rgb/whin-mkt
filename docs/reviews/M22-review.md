# M22 · Integrations hub — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-11 |
| Commit | f00e0dd |
| Hand-test guide | [docs/testing/M22-integrations-hub.md](../../docs/testing/M22-integrations-hub.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M22-01 | Connector framework: connect, sync with retries, field mapping | Done |
| M22-02 | CRM connectors: Salesforce, HubSpot, Zoho; WHIN-CRM live | Done |
| M22-03 | Store connectors: Shopify, WooCommerce, Magento | Done |
| M22-04 | Payment connectors: Razorpay and Stripe | Done |
| M22-05 | Support connectors: Zendesk, Freshdesk, Intercom; open tickets on the profile | Done |
| M22-06 | Analytics connectors: GA4 and Segment | Done |
| M22-07 | Warehouse: Snowflake, BigQuery, Databricks; reverse ETL; warehouse audiences | Done |
| M22-08 | Slack and Teams: bot, alerts and approvals | Done |
| M22-09 | Public REST API v1 with scoped keys; read-only GraphQL | Done |
| M22-10 | App marketplace and partner connector SDK | Done |

Copied into `docs/reviews/<Mxx>-review.md` by `pnpm module review <Mxx>`. Tick each line; write anything that fails in the Issues table.

## A. Requirements
- [ ] Every story's acceptance criteria met (check one by one against `tracker/stories.json`)
- [ ] Functional requirements for the module in `docs/REQUIREMENTS.md` §6 covered
- [ ] Nothing built that was not asked for (or it is recorded as a change)

## B. Flow and usability
- [ ] A new user can complete the module's main task without help, in Guided mode
- [ ] Autopilot and Expert modes behave as described
- [ ] Empty, loading and error states present (handbook §9)
- [ ] One primary action per page; steppers ≤ 4 steps; sentence case; no internal codes on screen

## C. Design handbook
- [ ] Tokens only (no raw colours, sizes, spacing)
- [ ] Light and dark correct
- [ ] English, Arabic (mirrored) and Hindi correct
- [ ] 1440, 834 and 390 widths correct; touch targets ≥ 40/44 px
- [ ] Amounts show currency; India uses lakh/crore grouping

## D. Compliance and data
- [ ] Country-pack rules used (IN and AE both tested)
- [ ] Consent respected wherever contacts are messaged or exported
- [ ] Permissions enforced in the API; approval limits work
- [ ] Audit log entries for create/update/delete/send, including agent actions

## E. AI
- [ ] Every AI suggestion uses the AI chip (confidence, reasons, accept/change/dismiss, undo)
- [ ] Agents act only through tools; limits enforced
- [ ] Output checked in EN/AR/HI

## F. Quality
- [ ] `pnpm test` passes; new logic has unit tests
- [ ] No errors in the browser console or server log during the hand test
- [ ] Accessibility: keyboard only works; focus visible; labels on fields
- [ ] Performance targets for the module met

## G. Hand test
- [ ] Hand-test guide complete for every story and run on localhost with `Result: Passed`

## Issues

| # | Story | Severity (Blocker/Major/Minor) | Issue | Fixed in | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | M22-08 | Major | Anyone with integrations:manage can approve as another person through the practice chat endpoint (any chatUserId accepted; linked ids visible to integrations:view). Confirmed by probe: manager approved as owner. (hub-chat.service.ts simulate/view) | 215afca (fix round 1) | Fixed |
| 2 | M22-03/04 | Major | The same order or payment can be recorded as a purchase twice (counted not sticky: processing → cancelled → processing gives 2 purchases; captured → failed → captured likewise). Event-id headers are unsigned, so replays with a new id add to it. (hub-commerce.service.ts keep) | b2c2324 (fix round 1) | Fixed |
| 3 | M22-08 | Major | Acceptance criteria not built and not recorded: no /whin inbox count command; insight alerts never posted. (hub-chat.service.ts) | 215afca (fix round 1) | Fixed |
| 4 | M22-01/08 | Minor | Reconnect overwrites the live row before success: settings replaced (Slack/Teams alert channel and flags erased); mode changes while status stays connected. (hub.service.ts startOAuth/connectWithKeys) | bab5a3b (fix round 1) | Fixed |
| 5 | M22-01 | Minor | WD-260: when a record matches an existing person, fillBlanks copies email/phone without the erased-value (tombstone) check. (hub-records.service.ts) | bab5a3b (fix round 1) | Fixed |
| 6 | M22-07 | Minor | Reverse ETL is a free-text query with a keyword blocklist, not the table + filter with bound values in the acceptance criteria; WD-266 records it but the story was not updated; blocklist misses SELECT … INTO. | 03609fe (fix round 1) | Fixed |
| 7 | M22-09 | Nit | Public API: { source: 'api', ...input } lets a key holder set source to a connector slug. (open-api.service.ts) | 26c3f45 (fix round 1) | Fixed |
| 8 | M22-10 | Nit | Installing a partner app does not check the company's data region (processingAllowed) although apps process data in EU/US. (marketplace.service.ts) | 81ed54b (fix round 1) | Fixed |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Review summary (fresh reviewer, 11 Dec 2026, main 861ec0e)

3 major, 3 minor, 2 nit.

Checked and passed:
- RLS on all 10 new tables; the four SECURITY DEFINER functions return only a tenant id, or the sealed secret for an unguessable connection id.
- Webhook signatures are compared in constant time, with time windows, a 256 KB limit and rate limits; a bad signature stores nothing.
- Credentials are sealed, only the last 4 characters are shown, and they are erased on disconnect.
- OAuth state is hashed, single-use, lasts 15 minutes and is checked against the company.
- API keys are stored as SHA-256, scopes are narrowed to the maker's role, keys are revoked and expire, and they are rate-limited.
- GraphQL is read-only, with depth 4, cost 5000 and per-field scopes.
- The /v1/open same-origin exemption is narrow.
- Chat action tokens are HMAC-signed and expire after 72 hours; link codes are hashed and single-use.
- Marketplace consent must match the app's scopes exactly.
- Tickets never create contacts, consent is never taken from providers, and erasure reaches hub_records.
- EN/AR/HI text is complete and the UI uses tokens.

Tests: hub, open-api, marketplace and cdp 150 passed; connector-sdk 8 passed; API typecheck clean.

Residual: live adapters untested (WD-259); GraphQL call cost could later count against the key's limit.
