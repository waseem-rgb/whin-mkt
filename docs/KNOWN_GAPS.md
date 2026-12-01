# Known gaps

Can-wait items from reviews: not wrong today, to be done in the story named. Remove a line when it is done.

| From | Gap | Do it in |
| --- | --- | --- |
| M00-06 review | Language names in the switch have no `lang` attribute (screen readers, Devanagari font on non-Hindi pages); whin-ui's SegmentedControl has no per-option `lang` | Ask for it in WHIN-Finance's whin-ui, then sync |
| M00-04 | Behind the web app's `/api` proxy every visitor shares the proxy's address, so per-address sign-in limits are one shared ceiling: **one visitor hammering sign-in can block sign-in for everyone** for a few minutes. Each account is still protected on its own (10 wrong passwords per email, 5 tries per code, 10 wrong codes in a row per person). The browser's `X-Forwarded-For` is no longer passed on | Hosting phase, **before any real hosting**: a trusted reverse proxy sets the visitor's address and the API trusts only it |
| M00-04 review | `identity.sign_in_failures` and `identity.rate_limits` are never cleaned up (old rows stay; harmless, but they grow) | Later: a nightly clean-up job (outbox/jobs story) |
| M00-04 review | An owner can invite another owner (no limit on who may hand out the Owner role) | M00-05 |
| M00-09 | The audit log is kept for ever: no retention period or erasure of old entries' personal data (names, client addresses) yet (WD-17) | Privacy/retention story, with the advisor's answer |
| M00-09 | A failed sign-in for an email that has no account, or for a person with no company, is not in any log (there is no company log to hold it); the sign-in limits still apply | Platform-level security log, if the owner wants one |
| M00-09 | Agency members see no audit log; only owners do | M00-05 (`audit:view` permission) |
| M00-04 | Roles are stored but only "owner or not" is checked; Agency is not yet limited to assigned brands; members cannot be removed or have their role changed | M00-05 |
| M00-04 | A new company's defaults (currency, time zone, fiscal year, number format) come from `company-input.ts`, not the country pack | M00-07 (country-pack engine) |
| M00-04 | No "forgot password" or "change password" yet, and no way to create a new company outside `pnpm db:seed` (local mode has no public sign-up) | Ask the owner which story (not in M00) |
| M00-07 build | The country-pack API (`GET /v1/country-packs`, `GET /v1/country-packs/:code`, `POST /v1/country-packs/check`) now needs a session (M00-04) but has no permission check yet (marked `// M00-05` in the controller) | M00-05 |
