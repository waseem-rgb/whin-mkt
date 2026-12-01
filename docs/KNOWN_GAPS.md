# Known gaps

Can-wait items from reviews: not wrong today, to be done in the story named. Remove a line when it is done.

| From | Gap | Do it in |
| --- | --- | --- |
| M00-06 review | Language names in the switch have no `lang` attribute (screen readers, Devanagari font on non-Hindi pages); whin-ui's SegmentedControl has no per-option `lang` | Ask for it in WHIN-Finance's whin-ui, then sync |
| M00-04 | Behind the web app's `/api` proxy every visitor shares the proxy's address, so per-address sign-in limits are one shared ceiling: **one visitor hammering sign-in can block sign-in for everyone** for a few minutes. Each account is still protected on its own (10 wrong passwords per email, 5 tries per code, 10 wrong codes in a row per person). The browser's `X-Forwarded-For` is no longer passed on | Hosting phase, **before any real hosting**: a trusted reverse proxy sets the visitor's address and the API trusts only it |
| M00-04 review | `identity.sign_in_failures` and `identity.rate_limits` are never cleaned up (old rows stay; harmless, but they grow) | Later: a nightly clean-up job (outbox/jobs story) |
| M00-04 | Sign-in, failed sign-ins and company/brand/invitation changes are not in an audit log yet (`// M00-09: audit` marks each place) | M00-09 |
| M00-04 | A new company's defaults (currency, time zone, fiscal year, number format) come from `company-input.ts`, not the country pack | M00-07 (country-pack engine) |
| M00-04 | No "forgot password" or "change password" yet, and no way to create a new company outside `pnpm db:seed` (local mode has no public sign-up) | Ask the owner which story (not in M00) |
| M00-05 | Approval limits are numbers in the company's currency; changing the company's currency does not convert or flag them (an Owner should review Settings → Roles & limits) | When currency changes become real (Finance link, M00-10 / M03) |
| M00-05 | Roles are fixed sets: no custom roles, and per-agent limits (AI-3) are not there yet (only the shared AI agent role) | Custom roles: ask the owner; per-agent limits: M02-05 |
| M00-05 | Changing roles, brands, limits and removing members are not in the audit log yet (`// M00-09: audit` marks each place) | M00-09 |
| M00-05 review | Accepted: a request already running when a member's role is changed or they are removed finishes with the old role (every new request re-reads the membership) | Accepted as is (no change planned) |
| M00-10 | Integration changes (save, test, sync, new webhook secret) are not in the audit log yet (`// M00-09: audit` marks each place) | M00-09 |
| M00-10 | The live Finance and CRM adapters only test the connection; every other call answers `integration_live_not_ready`, and Sync now works in mock mode only | The stories that use the data: M01-01, M03-03/04, M08-05, M10-03 |
| M00-10 | Received webhook events stay `received` (nothing processes them yet); our outbound events (`mkt.*`) are documented but not sent (no outbox yet) | The stories above; the outbox story |
| M00-10 | A new webhook secret replaces the old one at once (WHIN-Finance keeps the old one valid 24 h) | When a live link is first used |
| M00-10 | Behind the hosting proxy every webhook sender would share one address, so the per-address webhook limit is one shared ceiling (the per-connection limit still applies) | Hosting phase, with the trusted reverse proxy (see the M00-04 row) |
| M00-10 review | `INTEGRATIONS_KEY` has one fixed key id (`v1`) and fixed HKDF salt: there is no way yet to rotate the key (re-encrypt every secret with a new key while the old one still reads) | Before real hosting (a key-rotation command) |
