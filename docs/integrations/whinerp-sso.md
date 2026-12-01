# WHINERP shared sign-in (SSO) — how it plugs in later

Status: **designed, not built** (M00-04, 1 Dec 2026). Today WHIN-MKT runs in **local mode**: email + password + a 6-digit code sent by email.

## What exists now (M00-04)

- Sign-in runs on the Better Auth library inside the API (`apps/api/src/modules/identity/auth.ts`), as in WHIN-Finance. Sessions live in `identity.sessions` behind an httpOnly cookie.
- Every person is one row in `identity.users`, whatever way they sign in. The column `auth_provider` says how: `local` today, `whinerp` for people who sign in through WHINERP.
- A person's login methods are rows in `identity.accounts` (`provider_id = 'credential'` holds the Argon2id password hash for local sign-in).
- What a person may do is **not** part of sign-in: it comes from `identity.memberships` (company + role key), checked on every request by the session guard. SSO changes who you are, never what you may do.
- The Company settings page has a **Sign-in** card that says shared WHINERP sign-in will be switched on there.

## How SSO plugs in

1. **Protocol.** WHINERP acts as an OpenID Connect provider. WHIN-MKT adds Better Auth's generic OAuth/OIDC plugin with WHINERP's issuer, client id and secret (from the environment, never git). The login becomes `/api/auth/sign-in/oauth2` → WHINERP → back to `/api/auth/oauth2/callback/whinerp`.
2. **Same user table.** On the first SSO sign-in the library links an `identity.accounts` row with `provider_id = 'whinerp'` and `account_id = <WHINERP subject id>` to the user with the same verified email, or creates the user. The API then sets `auth_provider = 'whinerp'`. Memberships, preferences and history stay as they are.
3. **Two-step.** WHINERP enforces its own two-step check; an SSO sign-in does not ask for WHIN-MKT's emailed code (the two-step add-on only runs after a password sign-in).
4. **Company setting.** A company owner chooses "Sign in with WHINERP" (a company setting added then). For such a company, local passwords of its members can be turned off; invitations then send people to WHINERP instead of the password page.
5. **Sign-out.** Signing out of WHIN-MKT ends the WHIN-MKT session; single sign-out with WHINERP (back-channel logout) is part of that story.
6. **Local mock.** Following the rule "every external system has a local mock", a small OIDC test provider runs on localhost so the flow can be tried without WHINERP.

## Open questions for that story

- Which WHINERP environment issues the tokens per region (India, UAE).
- Whether WHINERP passes company memberships (and roles) in the token, or WHIN-MKT keeps managing them by invitation.
