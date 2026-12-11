// M00-05: the permission names the API checks (apps/api/src/modules/identity/permissions.ts,
// docs/permissions.md). The web hides what a person cannot open; the API still refuses it.
// permissions.test.ts checks this list against docs/permissions.md.
import type { MessageKey } from '@/i18n/catalogue';

export const PERMISSIONS = [
  'company:edit',
  'brands:manage',
  'brand:voice',
  'users:view',
  'users:invite',
  'users:manage',
  'limits:edit',
  'audit:view',
  'country-packs:view',
  'country-packs:check',
  'integrations:view',
  'integrations:manage',
  'channels:view',
  'channels:live',
  'contacts:view',
  'contacts:edit',
  'contacts:export',
  'contacts:fields',
  'notices:manage',
  'privacy:manage',
  'segments:view',
  'segments:edit',
  'segments:include-non-consented',
  'plan:view',
  'plan:edit',
  'budget:view',
  'budget:edit',
  'budget:approve',
  'campaigns:view',
  'campaigns:edit',
  'campaigns:approve',
  'content:view',
  'content:edit',
  'content:approve',
  'sends:send',
  'sends:approve',
  'journeys:view',
  'journeys:edit',
  'journeys:activate',
  'analytics:view',
  'events:view',
  'events:edit',
  'events:checkin',
  'events:manage',
  'loyalty:view',
  'loyalty:edit',
  'loyalty:manage',
  'surveys:view',
  'surveys:edit',
  'surveys:send',
  'agents:use',
  'agents:configure',
  'autopilot:view',
  'autopilot:decide',
  'autopilot:configure',
  'scores:view',
  'scores:train',
  'approvals:decide',
  'assistants:use',
  'assistants:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** The built-in roles of the matrix: the five people's roles and the AI agent role. */
export const MATRIX_ROLES = ['owner', 'marketing_manager', 'marketer', 'viewer', 'agency', 'ai_agent'] as const;
export type MatrixRole = (typeof MATRIX_ROLES)[number];

/** Anything that carries the person's permissions (the session). */
type HasPermissions = { permissions: readonly string[] } | null | undefined;

/** Whether the person may do this. No permission needed (undefined): always. */
export function can(who: HasPermissions, permission: Permission | undefined): boolean {
  if (!permission) return true;
  return who?.permissions.includes(permission) ?? false;
}

const camel = (text: string) => text.replace(/[-_:](\w)/g, (_match, letter: string) => letter.toUpperCase());

/** roles.permission.companyEdit… — the permission's name on screen (never the code). */
export const permissionLabelKey = (permission: Permission) => `roles.permission.${camel(permission)}` as MessageKey;

/** roles.area.company… — the area a permission belongs to (the matrix's groups). */
export const permissionAreaKey = (permission: Permission) => `roles.area.${camel(permission.split(':')[0]!)}` as MessageKey;

/** roles.role.marketingManager… */
export const matrixRoleKey = (role: MatrixRole) => `roles.role.${camel(role)}` as MessageKey;
