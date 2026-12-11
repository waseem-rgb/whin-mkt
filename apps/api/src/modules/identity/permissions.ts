// M00-05: the built-in roles and what each may do (REQUIREMENTS §2, R-ROLE-1). Permissions are
// stable names "<area>:<action>"; they cover today's screens and the MVP modules ahead, so later
// stories only use them. Roles are fixed sets (not editable). docs/permissions.md shows this matrix
// and permissions.test.ts fails when the two differ (regenerate with renderPermissionMatrix()).
import { ROLE_KEYS, type RoleKey } from './roles.js';

/** Every permission, with one plain sentence for the matrix document. Order is the document's. */
export const PERMISSION_INFO = {
  'company:edit': 'Change company settings (names, currency, time zone, number format)',
  'brands:manage': 'Add, rename, archive and restore brands',
  // M02-06: the brand voice, banned words, claim rules and product catalogue.
  'brand:voice': 'Change the brand voice, banned words, claim rules and product catalogue',
  'users:view': 'See the company’s members and the Roles & limits page',
  'users:invite': 'Invite people and manage open invitations (inviting an Owner: Owners only)',
  'users:manage': 'Change a member’s role and brands, remove members',
  'limits:edit': 'Change each role’s approval limits',
  'audit:view': 'Read the audit log',
  'country-packs:view': 'Read the country packs (rules, holidays, laws)',
  'country-packs:check': 'Check an intended send against the country rules',
  'integrations:view': 'See the links to Finance, CRM and channel providers and their sync status (never the keys)',
  'integrations:manage': 'Connect and configure Finance, CRM and channel providers',
  // M06-06, M06-01: each brand's email set-up (Agency: their brands only).
  'channels:view': 'See each brand’s email provider, sending domains, DNS status and limits (never the keys)',
  // M20-01: the company's Live sending switch (Owners only): while off, no real provider is called.
  'channels:live': 'Switch live sending on or off for the company (while off, no real email, SMS, WhatsApp, push or other provider is called)',
  'contacts:view': 'See contacts (and who is in each list and segment)',
  'contacts:edit': 'Create and change contacts and consent records',
  'contacts:export': 'Export contacts to a file',
  // M01-01, M01-04: the company's contact fields and privacy notices.
  'contacts:fields': 'Define the company’s own contact fields',
  'notices:manage': 'Write and publish privacy notices',
  // M01-05: rights requests (export, erasure, objection) and their downloads.
  'privacy:manage': 'Record and answer privacy rights requests: export a person’s data, erase it',
  // M01-06: lists and segments (Agency: their brands' only); the consent filter switch (Owner).
  'segments:view': 'See lists and segments, their rules and counts',
  'segments:edit': 'Create and change lists and segments, add and remove list members',
  'segments:include-non-consented': 'Switch a segment’s consent filter off for service (non-marketing) messages',
  'plan:view': 'See the marketing plan and goals',
  'plan:edit': 'Create and change the marketing plan and goals',
  'budget:view': 'See budgets and spend',
  'budget:edit': 'Create and change budget lines',
  'budget:approve': 'Approve budgets and spend (within the role’s limits)',
  'campaigns:view': 'See campaigns and the calendar',
  'campaigns:edit': 'Create and change campaigns and activities',
  'campaigns:approve': 'Approve campaigns',
  'content:view': 'See content, assets and templates',
  'content:edit': 'Create and change content, assets and templates',
  'content:approve': 'Approve content',
  'sends:send': 'Send or schedule messages (within the role’s limits)',
  'sends:approve': 'Approve sends above another person’s limits',
  'journeys:view': 'See journeys',
  'journeys:edit': 'Create and change journeys',
  'journeys:activate': 'Start and stop journeys',
  'analytics:view': 'See reports, dashboards and ROI',
  // M14-01, M14-03: events and webinars, registrations, check-in (Agency: their brands only).
  'events:view': 'See events, their registration pages and live attendance (registrants’ names need contacts:view)',
  'events:edit': 'Create, change, publish and cancel events; cancel a registration',
  'events:checkin': 'Check guests in and register walk-ins at events where the person is staff',
  'events:manage': 'Choose each event’s check-in staff, check in at every event, let walk-ins in above capacity, refund tickets, set the company details on receipts',
  // M15-01, M15-02, M15-03: the company's loyalty programme (WD-205: company-wide; not for Agency).
  'loyalty:view': 'See the loyalty programme, its rules, tiers, rewards and the referral report (members’ names need contacts:view)',
  'loyalty:edit': 'Change earn rules, tiers and rewards; enrol members, redeem rewards, use codes, record referrals',
  'loyalty:manage': 'Change the programme’s settings and points source, adjust points, approve or reject flagged referrals',
  // M16-01, M16-02, M16-03: surveys and feedback (Agency: their brands only).
  'surveys:view': 'See surveys, their results and comments (respondents’ names need contacts:view)',
  'surveys:edit': 'Create and change surveys: questions, languages, triggers, follow-ups; open and close them',
  'surveys:send': 'Send survey invites and run the survey triggers now',
  'agents:use': 'Ask AI agents for drafts and proposals',
  'agents:configure': 'Set each agent’s autonomy and limits',
  // M17-01: autopilot (the weekly agent plan, its proposals and outcome, the kill switch).
  'autopilot:view': 'See the weekly agent plan, its proposals and the weekly outcome report',
  'autopilot:decide': 'Approve, edit, skip and undo autopilot proposals (with approvals:decide)',
  'autopilot:configure': 'Set the company’s default mode, the plan day, the send-time control group and the autopilot kill switch',
  // M17-03: predicted conversion and churn scores (profiling: only for contacts with profiling consent).
  'scores:view': 'See predicted conversion and churn scores with their reasons, and make segments by score',
  'scores:train': 'Retrain the score models now',
  'approvals:decide': 'Approve, send back or reject requests in the Inbox',
  // M17-04: the MCP server (an outside AI assistant acting as the person, with their permissions).
  'assistants:use': 'Make and revoke your own assistant tokens, to use WHIN-MKT from an AI assistant (MCP) with your own permissions',
  'assistants:manage': 'See and revoke everyone’s assistant tokens in the company',
} as const;

export type Permission = keyof typeof PERMISSION_INFO;
export const PERMISSIONS = Object.keys(PERMISSION_INFO) as Permission[];

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && value in PERMISSION_INFO;
}

/**
 * The AI agent role: not a person's role (people get ROLE_KEYS), the set every agent works within
 * (M02). Agents act only through registered tools; each tool checks these permissions and limits.
 */
export const AGENT_ROLE = 'ai_agent' as const;
export type AnyRoleKey = RoleKey | typeof AGENT_ROLE;
export const ALL_ROLE_KEYS: readonly AnyRoleKey[] = [...ROLE_KEYS, AGENT_ROLE];

const ALL = PERMISSIONS;
const without = (...excluded: Permission[]) => ALL.filter((permission) => !excluded.includes(permission));

/** What each built-in role may do. */
export const ROLE_PERMISSIONS: Record<AnyRoleKey, readonly Permission[]> = {
  // Everything; sets limits and agent autonomy; approves above limits.
  owner: ALL,
  // Plan, budget, campaigns, approvals within limits, settings except roles, limits and agents.
  marketing_manager: without('users:manage', 'limits:edit', 'agents:configure', 'segments:include-non-consented', 'assistants:manage', 'channels:live'),
  // Creates content, segments, campaigns, journeys; sends within limits.
  marketer: [
    'users:view',
    'country-packs:view',
    'country-packs:check',
    'integrations:view',
    'channels:view',
    'contacts:view',
    'contacts:edit',
    'segments:view',
    'segments:edit',
    'plan:view',
    'budget:view',
    'campaigns:view',
    'campaigns:edit',
    'content:view',
    'content:edit',
    'sends:send',
    'journeys:view',
    'journeys:edit',
    'journeys:activate',
    'analytics:view',
    'agents:use',
    'events:view',
    'events:edit',
    'events:checkin',
    'loyalty:view',
    'loyalty:edit',
    'surveys:view',
    'surveys:edit',
    'surveys:send',
    'autopilot:view',
    'scores:view',
    'assistants:use',
  ],
  // Reads reports and calendars. No contacts (personal data).
  viewer: ['users:view', 'country-packs:view', 'integrations:view', 'channels:view', 'segments:view', 'plan:view', 'budget:view', 'campaigns:view', 'content:view', 'journeys:view', 'analytics:view', 'events:view', 'loyalty:view', 'surveys:view', 'autopilot:view'],
  // Works on assigned brands only; cannot export contacts; does not see the company's people.
  agency: [
    'country-packs:view',
    'country-packs:check',
    'channels:view',
    'contacts:view',
    'contacts:edit',
    'segments:view',
    'segments:edit',
    'campaigns:view',
    'campaigns:edit',
    'content:view',
    'content:edit',
    'sends:send',
    'journeys:view',
    'journeys:edit',
    'analytics:view',
    'agents:use',
    'events:view',
    'events:edit',
    'events:checkin',
    'surveys:view',
    'surveys:edit',
    'surveys:send',
    'assistants:use',
  ],
  // Drafts and proposes through registered tools; never approves, exports or configures.
  ai_agent: [
    'country-packs:view',
    'country-packs:check',
    'contacts:view',
    'contacts:edit',
    'segments:view',
    'segments:edit',
    'plan:view',
    'plan:edit',
    'budget:view',
    'campaigns:view',
    'campaigns:edit',
    'content:view',
    'content:edit',
    'sends:send',
    'journeys:view',
    'journeys:edit',
    'analytics:view',
  ],
};

export function permissionsOf(role: AnyRoleKey): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function roleHas(role: AnyRoleKey, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Roles whose members see only the brands assigned to them. */
export const BRAND_SCOPED_ROLES: readonly AnyRoleKey[] = ['agency'];

const ROLE_TITLES: Record<AnyRoleKey, string> = {
  owner: 'Owner',
  marketing_manager: 'Marketing manager',
  marketer: 'Marketer',
  viewer: 'Viewer',
  agency: 'Agency',
  ai_agent: 'AI agent',
};

/** The matrix as a Markdown table, exactly as docs/permissions.md shows it. */
export function renderPermissionMatrix(): string {
  const header = `| Permission | What it allows | ${ALL_ROLE_KEYS.map((role) => ROLE_TITLES[role]).join(' | ')} |`;
  const rule = `| --- | --- | ${ALL_ROLE_KEYS.map(() => ':---:').join(' | ')} |`;
  const rows = PERMISSIONS.map(
    (permission) =>
      `| \`${permission}\` | ${PERMISSION_INFO[permission]} | ${ALL_ROLE_KEYS.map((role) => (roleHas(role, permission) ? '✓' : '–')).join(' | ')} |`,
  );
  return [header, rule, ...rows].join('\n');
}
