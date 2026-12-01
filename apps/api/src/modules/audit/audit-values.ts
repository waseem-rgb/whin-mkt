// What goes into an entry's before and after values (M00-09): only the fields that changed, and
// never a password, token, code or key (NFR-05/06: no personal data or secrets where not needed).

export type AuditValues = Record<string, unknown>;

/** How a hidden value looks in the log. */
export const HIDDEN = '[hidden]';

/** Field names whose values are never written. Keep equal to audit.has_unhidden_secret(). */
const SECRET_FIELD = /(password|token|secret|otp|backup|code_?hash|api_?key)/i;

/**
 * A copy of `values` that is safe to log: secret fields, and the fields the caller marks as
 * sensitive, become "[hidden]" (also in nested objects and lists).
 */
export function hideSecrets<T>(values: T, sensitive: readonly string[] = []): T {
  const marked = new Set(sensitive);
  const hide = (value: unknown, key: string | null): unknown => {
    // Null is hidden too: "was set" vs "was cleared" can say something; the change itself is kept
    // (changedFields runs before hiding, so setting or clearing a key still makes an entry).
    if (key !== null && (SECRET_FIELD.test(key) || marked.has(key)) && value !== undefined) return HIDDEN;
    if (Array.isArray(value)) return value.map((item) => hide(item, null));
    if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
      return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, hide(item, field)]));
    }
    return value;
  };
  return hide(values, null) as T;
}

/** Only the fields that differ, as before and after; both null when nothing changed. */
export function changedFields(before: AuditValues, after: AuditValues): { before: AuditValues | null; after: AuditValues | null } {
  const old: AuditValues = {};
  const next: AuditValues = {};
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[field] ?? null) === JSON.stringify(after[field] ?? null)) continue;
    old[field] = before[field] ?? null;
    next[field] = after[field] ?? null;
  }
  return Object.keys(next).length === 0 ? { before: null, after: null } : { before: old, after: next };
}

/** "priya@lotus.test" → "p***@lotus.test": enough to recognise, without the whole address. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}
