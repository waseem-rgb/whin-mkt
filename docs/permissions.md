# Roles, permissions and approval limits (M00-05)

What each built-in role may do in WHIN-MKT, and how the API enforces it. Requirements: REQUIREMENTS §2 (roles), R-ROLE-1 (checked by the API, not only hidden in the UI), R-ROLE-2 (approval limits by audience size and spend).

## Roles

| Role | Who | In short |
| --- | --- | --- |
| Owner | Business owner / CEO | Everything. The only role that changes members' roles and brands, removes members, sets approval limits and agent autonomy, and invites another Owner. No approval limit. |
| Marketing manager | Head of marketing | Plan, budget, campaigns, content, sends, journeys, approvals; company settings, brands, inviting people (not Owners), integrations, the audit log. |
| Marketer | Executive, 1–2 person team | Creates contacts, segments, content, campaigns and journeys; sends within limits. Reads plan and budget. |
| Viewer | Sales, finance, management | Reads plans, budgets, campaigns, content, journeys and reports. No contacts (personal data). |
| Agency | External agency user | Works on **assigned brands only** (the API filters brands and refuses the others as "not found"); cannot export contacts; does not see the company's people. |
| AI agent | Strategist, Content, Audience… (M02) | Not a person's role: the set every agent works within. Agents act only through tools registered in the agent runtime; each tool checks these permissions and the AI agent limits. Never approves, exports, invites or configures. |

Roles are fixed sets in this version (not editable). They live in code: `apps/api/src/modules/identity/permissions.ts`. People hold one of the first five roles per company (`identity.memberships.role`).

## Permission matrix

Generated from the code; a test (`permissions.test.ts`) fails when this table and the code differ. To regenerate after changing `permissions.ts`:
`UPDATE_PERMISSIONS_DOC=1 pnpm --filter @whin-mkt/api exec vitest run permissions.test`

<!-- matrix:start (generated from apps/api/src/modules/identity/permissions.ts) -->
| Permission | What it allows | Owner | Marketing manager | Marketer | Viewer | Agency | AI agent |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `company:edit` | Change company settings (names, currency, time zone, number format) | ✓ | ✓ | – | – | – | – |
| `brands:manage` | Add, rename, archive and restore brands | ✓ | ✓ | – | – | – | – |
| `brand:voice` | Change the brand voice, banned words, claim rules and product catalogue | ✓ | ✓ | – | – | – | – |
| `users:view` | See the company’s members and the Roles & limits page | ✓ | ✓ | ✓ | ✓ | – | – |
| `users:invite` | Invite people and manage open invitations (inviting an Owner: Owners only) | ✓ | ✓ | – | – | – | – |
| `users:manage` | Change a member’s role and brands, remove members | ✓ | – | – | – | – | – |
| `limits:edit` | Change each role’s approval limits | ✓ | – | – | – | – | – |
| `audit:view` | Read the audit log | ✓ | ✓ | – | – | – | – |
| `country-packs:view` | Read the country packs (rules, holidays, laws) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `country-packs:check` | Check an intended send against the country rules | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| `integrations:view` | See the links to Finance, CRM and channel providers and their sync status (never the keys) | ✓ | ✓ | ✓ | ✓ | – | – |
| `integrations:manage` | Connect and configure Finance, CRM and channel providers | ✓ | ✓ | – | – | – | – |
| `channels:view` | See each brand’s email provider, sending domains, DNS status and limits (never the keys) | ✓ | ✓ | ✓ | ✓ | ✓ | – |
| `channels:live` | Switch live sending on or off for the company (while off, no real email, SMS, WhatsApp, push or other provider is called) | ✓ | – | – | – | – | – |
| `contacts:view` | See contacts (and who is in each list and segment) | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| `contacts:edit` | Create and change contacts and consent records | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| `contacts:export` | Export contacts to a file | ✓ | ✓ | – | – | – | – |
| `contacts:fields` | Define the company’s own contact fields | ✓ | ✓ | – | – | – | – |
| `notices:manage` | Write and publish privacy notices | ✓ | ✓ | – | – | – | – |
| `privacy:manage` | Record and answer privacy rights requests: export a person’s data, erase it | ✓ | ✓ | – | – | – | – |
| `segments:view` | See lists and segments, their rules and counts | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `segments:edit` | Create and change lists and segments, add and remove list members | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| `segments:include-non-consented` | Switch a segment’s consent filter off for service (non-marketing) messages | ✓ | – | – | – | – | – |
| `plan:view` | See the marketing plan and goals | ✓ | ✓ | ✓ | ✓ | – | ✓ |
| `plan:edit` | Create and change the marketing plan and goals | ✓ | ✓ | – | – | – | ✓ |
| `budget:view` | See budgets and spend | ✓ | ✓ | ✓ | ✓ | – | ✓ |
| `budget:edit` | Create and change budget lines | ✓ | ✓ | – | – | – | – |
| `budget:approve` | Approve budgets and spend (within the role’s limits) | ✓ | ✓ | – | – | – | – |
| `campaigns:view` | See campaigns and the calendar | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `campaigns:edit` | Create and change campaigns and activities | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| `campaigns:approve` | Approve campaigns | ✓ | ✓ | – | – | – | – |
| `content:view` | See content, assets and templates | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `content:edit` | Create and change content, assets and templates | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| `content:approve` | Approve content | ✓ | ✓ | – | – | – | – |
| `sends:send` | Send or schedule messages (within the role’s limits) | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| `sends:approve` | Approve sends above another person’s limits | ✓ | ✓ | – | – | – | – |
| `journeys:view` | See journeys | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `journeys:edit` | Create and change journeys | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| `journeys:activate` | Start and stop journeys | ✓ | ✓ | ✓ | – | – | – |
| `analytics:view` | See reports, dashboards and ROI | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `events:view` | See events, their registration pages and live attendance (registrants’ names need contacts:view) | ✓ | ✓ | ✓ | ✓ | ✓ | – |
| `events:edit` | Create, change, publish and cancel events; cancel a registration | ✓ | ✓ | ✓ | – | ✓ | – |
| `events:checkin` | Check guests in and register walk-ins at events where the person is staff | ✓ | ✓ | ✓ | – | ✓ | – |
| `events:manage` | Choose each event’s check-in staff, check in at every event, let walk-ins in above capacity, refund tickets, set the company details on receipts | ✓ | ✓ | – | – | – | – |
| `loyalty:view` | See the loyalty programme, its rules, tiers, rewards and the referral report (members’ names need contacts:view) | ✓ | ✓ | ✓ | ✓ | – | – |
| `loyalty:edit` | Change earn rules, tiers and rewards; enrol members, redeem rewards, use codes, record referrals | ✓ | ✓ | ✓ | – | – | – |
| `loyalty:manage` | Change the programme’s settings and points source, adjust points, approve or reject flagged referrals | ✓ | ✓ | – | – | – | – |
| `surveys:view` | See surveys, their results and comments (respondents’ names need contacts:view) | ✓ | ✓ | ✓ | ✓ | ✓ | – |
| `surveys:edit` | Create and change surveys: questions, languages, triggers, follow-ups; open and close them | ✓ | ✓ | ✓ | – | ✓ | – |
| `surveys:send` | Send survey invites and run the survey triggers now | ✓ | ✓ | ✓ | – | ✓ | – |
| `agents:use` | Ask AI agents for drafts and proposals | ✓ | ✓ | ✓ | – | ✓ | – |
| `agents:configure` | Set each agent’s autonomy and limits | ✓ | – | – | – | – | – |
| `autopilot:view` | See the weekly agent plan, its proposals and the weekly outcome report | ✓ | ✓ | ✓ | ✓ | – | – |
| `autopilot:decide` | Approve, edit, skip and undo autopilot proposals (with approvals:decide) | ✓ | ✓ | – | – | – | – |
| `autopilot:configure` | Set the company’s default mode, the plan day, the send-time control group and the autopilot kill switch | ✓ | ✓ | – | – | – | – |
| `scores:view` | See predicted conversion and churn scores with their reasons, and make segments by score | ✓ | ✓ | ✓ | – | – | – |
| `scores:train` | Retrain the score models now | ✓ | ✓ | – | – | – | – |
| `approvals:decide` | Approve, send back or reject requests in the Inbox | ✓ | ✓ | – | – | – | – |
| `assistants:use` | Make and revoke your own assistant tokens, to use WHIN-MKT from an AI assistant (MCP) with your own permissions | ✓ | ✓ | ✓ | – | ✓ | – |
| `assistants:manage` | See and revoke everyone’s assistant tokens in the company | ✓ | – | – | – | – | – |
<!-- matrix:end -->

## How the API checks it

- Every endpoint declares exactly one of: `@RequirePermission('<permission>')`, `@SignedInOnly()` (any signed-in member, e.g. the session, preferences, reading the company and brands) or `@Public()` (health, invitation links). The session guard refuses a caller whose role lacks the permission with **403 `forbidden`** before the handler runs. An endpoint that declares none is refused for everyone (fails closed); a test lists every route and checks it.
- Checks stay on the controllers, one line per endpoint, e.g.

  ```ts
  @Get('audit')
  @RequirePermission('audit:view')
  list(@CurrentCompany() company: CompanyContext) { … }
  ```

- In code that needs a check inside a handler: `can(company, 'contacts:export')` and `mayUseBrand(company, brandId)` from `session-context.ts`. `CurrentCompany` carries `permissions` and `brandIds` (null = every brand; for Agency, the assigned brands).
- The web app gets the person's `permissions` (and Agency's `brandIds`) in `GET /v1/session` and hides what they cannot open; the API still enforces everything.

## People and roles (Settings → Users)

- **Product decision (M00-05, can be changed later):** Marketers and Viewers have `users:view`, so they see the members' names, emails and roles and the Roles & limits page (read only). Agency members and agents do not. To change it, edit `ROLE_PERMISSIONS` in `permissions.ts` and regenerate the matrix above.
- `PATCH /v1/members/:userId { role, brandIds? }` (`users:manage`, Owners): change a member's role; for Agency, `brandIds` (at least one active brand of the company) are required. Other roles have no brand list (all brands).
- `DELETE /v1/members/:userId` (`users:manage`): remove a member. Their open sessions lose the company on their next request.
- Nobody changes their own role (409 `own_role`) or removes themselves (409 `own_membership`); a company always keeps at least one Owner (409 `last_owner`).
- Inviting (`users:invite`): Owners and Marketing managers. **Inviting an Owner, or resending or cancelling an Owner invitation, is for Owners only** (403 `owner_invite_only`). An Agency invitation names the brands; accepting assigns them.

## Approval limits (R-ROLE-2)

Per company and per role, two limits:

| Limit | Meaning |
| --- | --- |
| Max audience per send | The most people one send may reach without approval |
| Max spend per item | The most one item (a broadcast, an ad set, a budget line) may commit without approval, in the company's currency, as a decimal (never a float) |

"No limit" is stored as empty (null); 0 means everything needs approval. Defaults until an Owner changes them:

| Role | Max audience | Max spend (INR company) | Max spend (AED and other currencies) |
| --- | --- | --- | --- |
| Owner | no limit (fixed) | no limit | no limit |
| Marketing manager | 50,000 | 1,00,000 | 5,000 |
| Marketer | 5,000 | 10,000 | 500 |
| Viewer | 0 | 0 | 0 |
| Agency | 0 | 0 | 0 |
| AI agent | 0 | 0 | 0 |

- `GET /v1/roles` (`users:view`): every role with its permissions and limits (Settings → Roles & limits).
- `PUT /v1/roles/:role/limits { maxAudience: 5000 | null, maxSpend: "10000.50" | null }` (`limits:edit`, Owners). The Owner's own row cannot be changed.
- Limits are numbers in the company's currency; changing the company's currency does not convert them (an Owner should review them).

### For later stories: `limits.needsApproval`

Inject `ApprovalLimitsService` (exported by `IdentityModule`) and ask before acting:

```ts
const answer = await this.limits.needsApproval(company, { audienceSize: 12_000, spend: '25000.00' });
// { needed: true, reasons: ['audience_over_limit', 'spend_over_limit'], limit: { maxAudience, maxSpend, currency } }
if (answer.needed) { /* create an approval request in the Inbox (M00-08) instead of acting */ }
```

`company` is the `CurrentCompany` (anything with `tenantId` and `role`; agents pass `role: 'ai_agent'`). `spend` is a decimal string in the company's currency; pass `currency` too when the amount comes with one: a currency other than the company's is refused (400 `validation_failed`, field `currency`, code `currency_mismatch`) — amounts are never converted. An `audienceSize` that is not a whole number ≥ 0, or a `spend` that is not a decimal string, is refused the same way (code `field_invalid`). M00-08 (Inbox) and M07 (sends) use it; per-agent caps (M02-05) come on top of the AI agent row.
