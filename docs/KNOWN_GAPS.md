# Known gaps

Can-wait items from reviews: not wrong today, to be done in the story named. Remove a line when it is done.

| From | Gap | Do it in |
| --- | --- | --- |
| M00-06 review | Language names in the switch have no `lang` attribute (screen readers, Devanagari font on non-Hindi pages); whin-ui's SegmentedControl has no per-option `lang` | Ask for it in WHIN-Finance's whin-ui, then sync |
| M00-04 | Behind the web app's `/api` proxy every visitor shares the proxy's address, so per-address sign-in limits are one shared ceiling: **one visitor hammering sign-in can block sign-in for everyone** for a few minutes. Each account is still protected on its own (10 wrong passwords per email, 5 tries per code, 10 wrong codes in a row per person). The browser's `X-Forwarded-For` is no longer passed on | Hosting phase, **before any real hosting**: a trusted reverse proxy sets the visitor's address and the API trusts only it |
| M00-04 review | `identity.sign_in_failures` and `identity.rate_limits` are never cleaned up (old rows stay; harmless, but they grow) | Later: a nightly clean-up job (outbox/jobs story) |
| M00-09 | The audit log is kept for ever: no retention period or erasure of old entries' personal data (names, client addresses) yet (WD-17) | Privacy/retention story, with the advisor's answer |
| M00-09 | A failed sign-in for an email that has no account, or for a person with no company, is not in any log (there is no company log to hold it); the sign-in limits still apply | Platform-level security log, if the owner wants one |
| M00-09 | The audit log's client address is the web app's (`127.0.0.1`) for every visitor, because the API only trusts its own connection (see the M00-04 row above) | Hosting phase: the trusted reverse proxy passes the real address |
| M00-09 review | `GET /v1/audit/export.csv` writes an entry (the export is logged). A top-level link from another site, opened by a signed-in owner or manager, could add such entries (the file itself never reaches that site). Low impact | Accepted as is |
| M00-11 | The sign-up code page has no "send a new code": after 10 minutes or 5 wrong tries the person fills in the sign-up form again | Add a resend button if testers ask |
| M00-11 | Sign-up is open to anyone with a mailbox (no CAPTCHA or invite code); limits are per email and per address, and per address is one shared ceiling behind the web proxy (see the M00-04 row) | Hosting phase (real client address, bot protection) |
| M00-05 | Approval limits are numbers in the company's currency; changing the company's currency does not convert or flag them (an Owner should review Settings → Roles & limits) | When currency changes become real (Finance link, M00-10 / M03) |
| M00-05 | Roles are fixed sets: no custom roles, and per-agent limits (AI-3) are not there yet (only the shared AI agent role) | Custom roles: ask the owner; per-agent limits: M02-05 |
| M00-05 review | Accepted: a request already running when a member's role is changed or they are removed finishes with the old role (every new request re-reads the membership) | Accepted as is (no change planned) |
| M00-10 | The live Finance and CRM adapters only test the connection; every other call answers `integration_live_not_ready`, and Sync now works in mock mode only (M01-01 now stores pulled CRM contacts and pushes saves, in mock mode) | M03-03/04, M08-05, M10-03; live CRM adapter when WHIN-CRM exists |
| M00-10 | Received webhook events stay `received` (nothing processes them yet); our outbound events (`mkt.*`) are documented but not sent (no outbox yet) | The stories above; the outbox story |
| M00-10 | A new webhook secret replaces the old one at once (WHIN-Finance keeps the old one valid 24 h) | When a live link is first used |
| M00-10 | Behind the hosting proxy every webhook sender would share one address, so the per-address webhook limit is one shared ceiling (the per-connection limit still applies) | Hosting phase, with the trusted reverse proxy (see the M00-04 row) |
| M00-10 review | `INTEGRATIONS_KEY` has one fixed key id (`v1`) and fixed HKDF salt: there is no way yet to rotate the key (re-encrypt every secret with a new key while the old one still reads) | Before real hosting (a key-rotation command) |
| M00-08 | One decision per request: no multi-step approval routes and no "Delegate while I'm away" (WHIN-Finance has both) | When a module needs two approvers, or the owner asks |
| M00-08 | Nobody is told when a request waits for them or is decided (no email or push yet); the count in the header is the only signal | Notifications story |
| M00-08 | Each Inbox view shows at most 200 requests (no paging) | When companies have that many open requests |
| M00-08 | Home shows only the "Waiting for you" count, not Autopilot's approve / edit / skip cards (PRODUCT_PLAN §5) | M02 (agents) / M10-01 (Home) |
| M00-08 | Requests carry no brand: Agency members see only their own requests, but deciders see every brand's | First brand-scoped request type (campaign sends, M07) |
| M00 system test | In local development the browser console shows React's "Encountered a script tag while rendering React component" on real 404 pages (the theme script; it still runs via InlineScript, as in WHIN-Finance). Development only | Next.js/React update, or when Finance changes its InlineScript |
| M00 system test | Country-pack law names, notes and sender-rule notes are shown in English in AR/HI (they are pack data, as published); only the screen's own words are translated | When the packs get translated notes (M07) |
| M00 system test | One company per tab is enforced for changes (409 `company_changed`, page reloads); other tabs are not told about a switch until they next save or reload | If needed: BroadcastChannel to reload other tabs at once |
| M01-01 | CRM pushes run in the API process right after the save (no outbox): a push lost by a restart leaves the contact "Waiting to sync" until someone presses Retry; CRM webhooks (`contact.updated`) are stored but not applied to contacts yet | The outbox/jobs story; CRM inbound processing with M08-05 |
| M01-01 | The contact list pages by offset (fine for tens of thousands); the tag filter offers the tags of the 200 most recently changed contacts; no bulk actions yet | Keyset paging and a tag list endpoint if lists grow |
| M01-01 | "Possible duplicates" compares exact email/phone/WhatsApp and the same letters of the name in the same city (no fuzzy spelling match) and shows at most 100 pairs | Add fuzzy matching (pg_trgm) if testers find misses |
| M01-04 | Notices are plain text (paragraphs and "- " lists), no rich text; a draft cannot be deleted (it can be left unpublished) | Ask testers |
| M01 wave 1 | Two API tests failed once and passed on re-runs: contacts "Sync now" (CRM) and invitations "an invitation works once". Not reproduced in 2 full runs on main. Watch; if it recurs, look for shared test-database state between files | Next time it fails |
| M01-02 | Imported contacts are not pushed to a linked CRM (only contacts saved one by one are); duplicates are matched by exact email or phone only; a row's duplicate cannot be "created" again (one active contact per email/phone, M01-01), so the choices are skip or update | CRM sync with the outbox story; fuzzy matching with M01-01's |
| M01-02 | An import of 50,000 rows runs in one request (about a minute); there is no progress bar and no background job | Jobs/outbox story, if testers find it slow |
| M01-08 | STOP / START are handled by `InboundKeywordsService`; nothing calls it yet except the test form in Settings → Privacy requests (Owners and Marketing managers). The confirmation reply is returned, not sent | M07 (WhatsApp / SMS providers) |
| M01-08 | `PreferencesService.headersFor()` gives List-Unsubscribe headers, but no email is sent yet; the hosted page shows the brand's name, not its logo | M06 (email), brand kit story |
| M01-05 | A rights request must name an existing contact (a person not in the contacts cannot be logged); the response time is the pack's (no per-company setting) | When testers ask |
| M01-05 | The due-date check runs hourly in the API process and when the requests list is opened; the Inbox item is raised once per request | Jobs story |
| M01-05 | Audit entries written before an erasure keep the contact's display name and masked email/phone (WD-17, WD-24); the audit-log screen shows the new codes (`import`, `erase`, `contact_import`, `privacy_request`) as codes | Retention decision with the advisor; audit labels when the log screen is next touched |
