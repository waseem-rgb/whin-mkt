// The role keys of REQUIREMENTS §2. M00-04 only stores the key on each membership; M00-05 adds
// what each role may do.
export const ROLE_KEYS = ['owner', 'marketing_manager', 'marketer', 'viewer', 'agency'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export function isRoleKey(value: unknown): value is RoleKey {
  return ROLE_KEYS.includes(value as RoleKey);
}
