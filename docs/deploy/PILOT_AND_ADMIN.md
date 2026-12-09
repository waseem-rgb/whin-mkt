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

- A **real email provider** (mode `live`) cannot be saved: `409 pilot_live_provider_refused`. The email delivery layer also never calls a real provider in pilot mode. Every email goes through `SMTP_URL`, the shared Mailpit, and `SMTP_URL` must be set.
- The settings check refuses to start when any of these is on: `MESSAGING_PROVIDER_LIVE`, `PUSH_PROVIDER_LIVE`, `EMAIL_PROVIDER_LIVE_TESTS` or `JOURNEY_WEBHOOKS_LIVE`.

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
- The visitor's real address: set `TRUST_PROXY_CLIENT_IP=on`. The web app's `/api` proxy passes Caddy's `X-Forwarded-For` on as `x-whin-visitor-ip`. The API believes that header only from a private-network connection, and only with this switch on. Turn it on **only** when the API and the web app are reachable through Caddy alone (no public ports). Without it, every visitor shares the web app's address, so the limits act as one shared ceiling.

## 2. Platform admin portal

**Who.** The emails in `PLATFORM_ADMIN_EMAILS` (comma list). They sign in with the normal sign-in, including the emailed code. Being a platform admin is separate from company roles. A platform admin can belong to no company at all, or their company can be switched off.

**API.** The routes are under `/v1/platform/*`. Everyone else gets **404**, whether signed in or not (`PlatformAdminGuard`).

| Route | What it does |
|---|---|
| `GET overview` | Companies, people, sign-ups in the last 7 days, switched-off companies, the sign-up state, pilot mode and the mailbox link |
| `PUT sign-up {open: true\|false\|null}` | The run-time sign-up switch. It is stored in `platform.settings` and overrides `SIGNUP_ENABLED`; `null` follows `SIGNUP_ENABLED` again. When sign-up is closed, the sign-up page says "Sign-ups are closed on this test site" |
| `GET companies`, `GET companies/:id` | The company list (name, country, created, owner email, people, status), and one company's people and roles |
| `PUT companies/:id/status {status: active\|disabled}` | A switched-off company's people get `403 company_disabled` on every API call, and their code step at sign-in is refused (`COMPANY_DISABLED`). Both show a clear message. If someone belongs to other active companies, only the switched-off one disappears for them |
| `DELETE companies/:id {confirmName}` | The exact company name must be typed. The company is first marked `deleted` (hidden, its people blocked), then purged (below). Calling it again retries the purge |
| `POST reset {confirm: "RESET"}` | **Only when `PILOT_MODE=true`.** Purges every company, then removes every person except the platform admins. Platform settings and the platform audit log stay |
| `GET audit` | The platform audit log (`platform.audit_log`, append-only): who, what and when, with the address |

**Web.**

- The pages are `/platform`, `/platform/companies`, `/platform/companies/<id>` and `/platform/audit`.
- They work on any host. Anyone who is not a platform admin gets "not found".
- Only platform admins see the "Platform admin" link (in the avatar menu).

**The purge** (`platform.purge_company`, a SECURITY DEFINER function, migration `1770500000000_platform-admin.sql`):

- Every table outside the identity sign-in tables has `tenant_id`. When this was written, the only tables without it were `identity.users`, `sessions`, `accounts`, `verifications`, `two_factors`, `password_resets`, `pending_sign_ups`, `rate_limits` and `sign_in_failures`. Their foreign keys cascade from `identity.users`.
- The function deletes the company's rows from every base table with `tenant_id`. The append-only triggers and foreign-key order are set aside for that one transaction (`session_replication_role = replica`).
- It then **checks that no row of the company is left anywhere**, and deletes the people who belong to no other company (platform admins are kept).
- It is all or nothing.
- It needs the migration login to be a **superuser**. That is true with the docker-compose PostgreSQL. If it is not, the purge fails cleanly: the company stays "deleted" (hidden and blocked), and the audit log records `company.purge_failed`.
- Files: WHIN-MKT keeps uploads in the database, so there is nothing on disk to remove.

**Hosting notes.**

- **admin.mkt.whinerp.com.** Sign-in cookies and the API's same-origin check are bound to `WEB_ORIGIN` (`https://mkt.whinerp.com`). So the simplest working mapping is a Caddy redirect: `admin.mkt.whinerp.com { redir https://mkt.whinerp.com/platform{uri} }`. Serving the portal on its own host would need a second trusted origin and a separate sign-in. That is not built.
- **Mailbox password.** This is Caddy basic auth on `mailbox.mkt.whinerp.com`, not something in the app. To change it:
  1. Run `caddy hash-password` and enter the new password.
  2. Put the hash in the `basic_auth` block of the Caddyfile.
  3. Run `caddy reload`.
  4. Tell the testers.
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
| `TRUST_PROXY_CLIENT_IP` | `on` (only behind Caddy, no public API/web ports) | `off` |
| `MESSAGING_PROVIDER_LIVE`, `PUSH_PROVIDER_LIVE`, `EMAIL_PROVIDER_LIVE_TESTS`, `JOURNEY_WEBHOOKS_LIVE` | off (pilot mode refuses them) | off |
