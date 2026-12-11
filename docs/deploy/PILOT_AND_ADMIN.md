# Pilot mode and the platform admin portal (hosted test site)

The hosted **test** site runs WHIN-MKT with `NODE_ENV=production` **and** `PILOT_MODE=true`:

- https://mkt.whinerp.com: the app
- https://admin.mkt.whinerp.com: the platform admin portal (the app's `/platform` pages)
- https://guide.mkt.whinerp.com: the static guide
- https://mailbox.mkt.whinerp.com: Mailpit, behind a password

## 1. Pilot mode (`PILOT_MODE=true`)

Set it for **both** the API and the web server, because both read it at run time.

**What it switches on.** Every "practice service only, refused in production" check now asks one helper, `mocksAllowed(config)` in `apps/api/src/mocks.ts`. It is true outside production, or when pilot mode is on. In the web, `mocksAllowed()` is in `apps/web/src/lib/pilot.ts`. It covers:

- Email: the mock DNS, simulated provider events and the test-mailbox link (`MAILBOX_URL`).
- SMS and WhatsApp: the practice Meta sign-up, the simulate buttons and the template approval simulation. The practice NCPR/DNCR registry is always the mock list (WD-41).
- Push: the simulate buttons.
- Social: practice networks, the listening source and inbox simulation.
- Ads: practice ad platforms.
- Lead sites: ad-lead and missed-call mocks.
- Journeys: skip-wait and the mock tools.
- Landing-page mock DNS.
- Events: the test payment gateway and the WHIN-Finance mock payment page.

**Practice (mock) WHIN-Finance/WHIN-CRM links** never call the network. In pilot mode, an address typed into a mock link (such as `http://localhost:4000`) is saved without the address check. It is checked when the link is switched to live.

**What it refuses.** Nothing may reach real people:

- A **real email provider** (mode `live`) cannot be saved: `409 pilot_live_provider_refused`. The email delivery layer also never calls a real provider in pilot mode. Every email to contacts (campaigns, surveys, events, loyalty, reports, notifications) goes through `SMTP_URL`, the shared Mailpit, and `SMTP_URL` must be set.
- A **live WHIN-Finance / WHIN-CRM link** cannot be saved either (`409 pilot_live_provider_refused`), and a live link saved before pilot mode was switched on is used as the practice one. So no path calls an address a company typed in: journey webhooks are refused, real email/SMS/WhatsApp/push providers are refused, and Finance/CRM links stay practice links. (The SES certificate fetch only runs for a live SES provider, which is refused; PDF rendering blocks every network request.)
- The settings check refuses to start when any of these is on: `MESSAGING_PROVIDER_LIVE`, `PUSH_PROVIDER_LIVE`, `EMAIL_PROVIDER_LIVE`, `EMAIL_PROVIDER_LIVE_TESTS`, `JOURNEY_WEBHOOKS_LIVE`, `CHANNELS_PROVIDER_LIVE`, `SOCIAL_PROVIDER_LIVE` or `ADS_PROVIDER_LIVE`. The sign-in email through Resend (`IDENTITY_EMAIL_PROVIDER=resend`) is not one of them and keeps working.
- With `NODE_ENV=production` it also needs `PILOT_SMTP_IS_SINK=on` (the operator confirms that `SMTP_URL` is the shared test mailbox, not a real relay), `TRUST_PROXY_CLIENT_IP=on` and `INTERNAL_PROXY_SECRET`.

**Identity emails go to real inboxes.** Account and security emails are the exception to "everything to Mailpit": sign-up codes, sign-in (two-step) codes, password reset links, "password changed", "someone tried to sign up with your email" and invitations. With `IDENTITY_EMAIL_PROVIDER=resend` they are sent through Resend's HTTP API (`POST https://api.resend.com/emails`, Bearer `RESEND_API_KEY`, 10-second time-out, the key is never logged) from `IDENTITY_MAIL_FROM` to the person's own inbox. Otherwise a tester could sign in as anyone by reading their code in the shared mailbox. Only the identity mailer (`IDENTITY_MAILER`: `apps/api/src/modules/identity/mailer.ts`, used by Better Auth's code step, sign-up, password reset and invitations) uses it; every other email stays on `MAILER` (`SMTP_URL`). `IDENTITY_EMAIL_PROVIDER=smtp` (the default) sends them through `SMTP_URL` like before. Tests always use `smtp` with an in-memory mailer and stub `fetch`: they never call Resend.

**What stays.** Every other production safeguard stays:

- Real `BETTER_AUTH_SECRET` and `INTEGRATIONS_KEY`.
- https `WEB_ORIGIN` and `API_PUBLIC_URL`.
- No `INTEGRATIONS_ALLOW_PRIVATE_HOSTS`.
- The https-only, public-address URL policy for live links.
- The AI settings checks.

**`PILOT_MODE` without production is accepted.** Outside production the practice services are on anyway, so on a laptop pilot mode only adds the banner and the refusals above. That is handy for previewing the test site locally.

**The banner.** Every page shows a "Test site — nothing is sent to real people" strip in EN, AR and HI, with RTL. It is a whin-ui `SupportBanner` drawn in the root layout when the web server's `PILOT_MODE` is on.

**Sign-up abuse protection** (no third-party CAPTCHA):

- At most 10 sign-up starts per visitor address per hour.
- At most 5 per email per hour.
- A hidden honeypot field: a bot that fills it gets a normal answer, but nothing is created and no email is sent.
- The visitor's real address: set `TRUST_PROXY_CLIENT_IP=on` and the same `INTERNAL_PROXY_SECRET` (at least 32 random characters) for the web app and the API. The web app's `/api` proxy takes the **rightmost** entry of Caddy's `X-Forwarded-For` (the address Caddy itself saw; anything to its left came from the visitor) and passes it on as `x-whin-visitor-ip`, together with the secret in `x-whin-proxy-secret`. The API believes the address only with the switch on **and** the right secret (compared in constant time), and strips both headers. Without it, every visitor shares the web app's address, so the limits act as one shared ceiling.

## 2. Platform admin portal

**Who.** The emails in `PLATFORM_ADMIN_EMAILS` (comma list; case and spaces do not matter). They sign in with the normal sign-in, including the emailed code. Being a platform admin is separate from company roles. A platform admin can belong to no company at all, or their company can be switched off.

**Creating the admin.** An email in `PLATFORM_ADMIN_EMAILS` cannot sign up (the sign-up answers as usual, but nothing is created and no email is sent), unless the account already exists. Create it once on the server, where the API's settings are:

```
pnpm --filter @whin-mkt/api platform:create-admin owner@example.com --name "Site owner"
```

- The password is typed twice, hidden, or read from `PLATFORM_ADMIN_PASSWORD` for that one command (e.g. `PLATFORM_ADMIN_PASSWORD=… pnpm …` from a password manager). It is never printed, logged or stored anywhere but as its Argon2id hash.
- The email must already be in `PLATFORM_ADMIN_EMAILS`. The account has no company.
- `--reset-password`: a new password for an existing admin (every session signed out). This is also how an admin who lost their authenticator resets their password.
- `--reset-authenticator`: forget the authenticator app; it is set up again at the next `/platform` visit.
- It uses `DATABASE_URL` (the migration login) and writes `admin.created` / `admin.reset` to the platform audit log.

**Authenticator app (TOTP) on top of the emailed code.** Every `/v1/platform/*` route also needs a session that passed an authenticator code (`platform.session_totp`); until then it answers `403 platform_totp_required`. The first visit to `/platform` shows the set-up: a QR code (drawn by the API, no outside service) and the key to type by hand, then one code to confirm. After that every new session enters one code. The secret is sealed with `INTEGRATIONS_KEY` (`platform.admin_totp`); a code works once (its 30-second step is recorded), one step of clock drift is accepted, and 5 wrong codes lock it for 15 minutes. Better Auth's own authenticator feature stays off, so everyone else's sign-in is unchanged. A platform admin's **password reset** also needs a current authenticator code (`reset_totp_required`); without a set-up authenticator it is refused (`reset_admin_use_cli`): use `--reset-password`.

**API.** The routes are under `/v1/platform/*`. Everyone else gets **404**, whether signed in or not (`PlatformAdminGuard`).

| Route | What it does |
|---|---|
| `GET authenticator`, `POST authenticator/setup`, `POST authenticator/verify {code}` | The authenticator step (the only routes that work before it) |
| `GET overview` | Companies, people, sign-ups in the last 7 days, switched-off companies, the sign-up state, pilot mode and the mailbox link |
| `PUT sign-up {open: true\|false\|null}` | The run-time sign-up switch. It is stored in `platform.settings` and overrides `SIGNUP_ENABLED`; `null` follows `SIGNUP_ENABLED` again. When sign-up is closed, the sign-up page says "Sign-ups are closed on this test site" |
| `GET companies`, `GET companies/:id` | The company list (name, country, created, owner email, people, status), and one company's people and roles |
| `PUT companies/:id/status {status: active\|disabled}` | A switched-off company's people get `403 company_disabled` on every API call, and their code step at sign-in is refused (`COMPANY_DISABLED`). Both show a clear message. If someone belongs to other active companies, only the switched-off one disappears for them. Its machine paths stop too (below) |
| `DELETE companies/:id {confirmName}` | The exact company name must be typed. The company is first marked `deleted` (hidden, its people blocked), then purged (below). Calling it again retries the purge |
| `POST reset {confirm: "RESET"}` | **Only when `PILOT_MODE=true`.** Closes sign-up for its whole run (it takes the exclusive form of the advisory lock that creating a company at sign-up takes shared, so it waits for sign-ups being created), marks every company deleted, purges them one by one recording progress in `platform.settings.reset_progress`, then removes every person except the platform admins. If it stops half-way, sign-up stays closed and the overview says so: run it again to resume. Platform settings and the platform audit log stay |
| `GET audit` | The platform audit log (`platform.audit_log`, append-only): who, what and when, with the address |

**A disabled or deleted company's machine paths.** One shared check, `companyActive(tenantId)` (`apps/api/src/modules/platform/site-settings.ts`), refuses with 404: MCP assistant tokens (`assistant-tokens.service.ts`), the lead webhook and its x-api-key (`LeadSourcesService.receive`), the signed journey enrolment API, the ad-lead, missed-call, site-lead and social webhooks, the email and messaging provider webhooks and the WHIN-Finance/CRM inbound webhooks. Every other `@Public()` endpoint (landing pages, forms, tracking, surveys, events, loyalty pages…) is covered centrally: the session guard marks the request public, and `Database.inTenant` answers 404 for such a company. The background workers (sends, broadcasts, push, journeys, loyalty, surveys, events, autopilot, scores, reports, segments, pacing, ads, social, privacy) skip these companies (`onlyActive`).

**Web.**

- The pages are `/platform`, `/platform/companies`, `/platform/companies/<id>` and `/platform/audit`.
- They work on any host. Anyone who is not a platform admin gets "not found".
- Only platform admins see the "Platform admin" link (in the avatar menu).

**The purge** (`platform.purge_company`, a SECURITY DEFINER function, migration `1770500000000_platform-admin.sql`, hardened in `1770600000000_platform-hardening.sql`: every SECURITY DEFINER function searches `pg_temp` last, and the purge refuses a company that is not marked `deleted`):

- Every table outside the identity sign-in tables has `tenant_id`. When this was written, the only tables without it were `identity.users`, `sessions`, `accounts`, `verifications`, `two_factors`, `password_resets`, `pending_sign_ups`, `rate_limits` and `sign_in_failures`. Their foreign keys cascade from `identity.users`.
- The function deletes the company's rows from every base table with `tenant_id`. The append-only triggers and foreign-key order are set aside for that one transaction (`session_replication_role = replica`).
- It then **checks that no row of the company is left anywhere**, and deletes the people who belong to no other company (platform admins are kept).
- It is all or nothing.
- It needs the migration login to be a **superuser**. That is true with the docker-compose PostgreSQL. If it is not, the purge fails cleanly: the company stays "deleted" (hidden and blocked), and the audit log records `company.purge_failed`.
- Files: WHIN-MKT keeps uploads in the database, so there is nothing on disk to remove.

**Hosting notes.**

- **admin.mkt.whinerp.com.** Sign-in cookies and the API's same-origin check are bound to `WEB_ORIGIN` (`https://mkt.whinerp.com`). So the simplest working mapping is a Caddy redirect: `admin.mkt.whinerp.com { redir https://mkt.whinerp.com/platform{uri} }`. Serving the portal on its own host would need a second trusted origin and a separate sign-in. That is not built.
- **Mailbox password.** This is Caddy basic auth on `mailbox.mkt.whinerp.com`, not something in the app. Its bcrypt hash is `MAILBOX_PASSWORD_HASH` in the server's `.env.prod`. To change it, follow [RUNBOOK.md](RUNBOOK.md) section 6 (`make-env.sh --set-mailbox-password`, then re-create the caddy container), then tell the testers.
- **Full wipe without the app** (runbook alternative to "Reset test site"):
  1. Stop the API.
  2. Drop and recreate the `whinmkt` database.
  3. Run `pnpm db:migrate`.
  4. Start again.

  Platform settings (the sign-up switch) go back to "follow `SIGNUP_ENABLED`".

## 3. Settings (`.env`)

| Setting | Test site | Local |
|---|---|---|
| `NODE_ENV` | `production` | unset |
| `PILOT_MODE` | `true` (API and web) | `false` |
| `PLATFORM_ADMIN_EMAILS` | the owner's email(s) | empty |
| `SIGNUP_ENABLED` | `true` (the portal can switch it at run time) | `true` |
| `SMTP_URL` | the Mailpit container, e.g. `smtp://mailpit:1025` | local Mailpit |
| `MAILBOX_URL` | `https://mailbox.mkt.whinerp.com` | empty |
| `TRUST_PROXY_CLIENT_IP` | `on` (required in pilot + production) | `off` |
| `INTERNAL_PROXY_SECRET` | a random secret of 32+ characters, the same for API and web (required with `TRUST_PROXY_CLIENT_IP=on`; production refuses the example) | the example value |
| `PILOT_SMTP_IS_SINK` | `on` (confirms `SMTP_URL` is the shared Mailpit; required in pilot + production) | `off` |
| `IDENTITY_EMAIL_PROVIDER` | `resend` | `smtp` |
| `RESEND_API_KEY` | the real key, only in the server's `.env` (production refuses empty or the `re_change-me` placeholder) | `re_change-me` (unused with `smtp`) |
| `IDENTITY_MAIL_FROM` | `WHIN-MKT <noreply@whinerp.com>` (a domain verified in Resend) | unused with `smtp` |
| `MESSAGING_PROVIDER_LIVE`, `PUSH_PROVIDER_LIVE`, `EMAIL_PROVIDER_LIVE`, `EMAIL_PROVIDER_LIVE_TESTS`, `JOURNEY_WEBHOOKS_LIVE`, `CHANNELS_PROVIDER_LIVE`, `SOCIAL_PROVIDER_LIVE`, `ADS_PROVIDER_LIVE` | off (pilot mode refuses them) | off |
