// The signed-in person as the API describes them (GET /v1/session), M00-04.
import type { MessageKey } from '@/i18n/catalogue';
import type { Locale } from '@/i18n/locale-basics';
import type { Theme } from './appearance';
import type { Permission } from './permissions';

export const ROLE_KEYS = ['owner', 'marketing_manager', 'marketer', 'viewer', 'agency'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

/** The message key of a role's name: settings.role.owner, settings.role.marketingManager… */
export function roleLabelKey(role: RoleKey): MessageKey {
  return `settings.role.${role.replace(/_(\w)/g, (_match, letter: string) => letter.toUpperCase())}` as MessageKey;
}

export type NumberFormat = 'lakh' | 'international';

export type Company = {
  id: string;
  legalName: string;
  displayName: string;
  country: 'IN' | 'AE';
  currency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  jurisdiction: 'mainland' | 'difc' | 'adgm' | null;
  numberFormat: NumberFormat;
  updatedAt: string;
};

export type SessionInfo = {
  user: { id: string; name: string; email: string; language: Locale; theme: Theme; favourites: string[] | null };
  company: Company | null;
  role: RoleKey | null;
  /** M00-05: what the role may do in the open company. */
  permissions: Permission[];
  /** M00-05: an Agency member's assigned brands; null = every brand. */
  brandIds: string[] | null;
  companies: { id: string; displayName: string; role: RoleKey }[];
  /** Hosted test site: a platform admin (the /platform pages). */
  platformAdmin?: boolean;
};

export type SessionResult =
  | { status: 'signed-in'; session: SessionInfo }
  | { status: 'signed-out' }
  /** Hosted test site: every company of this person is switched off by the platform team. */
  | { status: 'company-disabled' }
  | { status: 'unreachable' };

/** Asks the API who is signed in, forwarding the visitor's cookie. */
export async function fetchSession(
  apiUrl: string,
  headers: Record<string, string>,
  fetchFn: typeof fetch = fetch,
): Promise<SessionResult> {
  if (!headers.cookie) return { status: 'signed-out' };
  try {
    const response = await fetchFn(`${apiUrl}/v1/session`, { headers, cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (response.status === 401) return { status: 'signed-out' };
    if (response.status === 403) {
      const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
      if (body?.error?.code === 'company_disabled') return { status: 'company-disabled' };
    }
    if (!response.ok) return { status: 'unreachable' };
    return { status: 'signed-in', session: (await response.json()) as SessionInfo };
  } catch {
    return { status: 'unreachable' };
  }
}

/** The sign-in cookie set by the API; its name starts with SESSION_COOKIE_PREFIX (as in the API). */
export function sessionCookieNames(env: Record<string, string | undefined> = process.env): string[] {
  const name = `${env.SESSION_COOKIE_PREFIX || 'whinmkt'}.session_token`;
  return [name, `__Secure-${name}`];
}

/** The page's own path, set by proxy.ts (layouts are not told it otherwise). */
export const PATH_HEADER = 'x-whin-path';

/** Pages anyone can open. Every other page needs a session. */
/** M00-11: sign-up and password reset pages are public too. */
export const PUBLIC_PAGES = ['/sign-in', '/accept-invite', '/sign-up', '/forgot-password', '/reset-password', '/privacy', '/preferences', '/unsubscribe', '/u', '/eu', '/r', '/link-invalid', '/push-subscribe', '/f', /* M08-02, M08-03 */ '/p', '/t', '/site-host', /* M11-03 */ '/l', /* M14-01 */ '/e', /* M15-03: the referral page */ '/ref', /* M16: the survey page */ '/s', /* M14-02: the local mock payment pages (refused in production by the API) */ '/pay'];

export function isPublicPage(pathname: string): boolean {
  // M14-03: the check-in app's install manifest (nothing personal in it; browsers fetch it without cookies).
  if (/^\/checkin\/[0-9a-f-]{36}\/manifest\.webmanifest$/i.test(pathname)) return true;
  return PUBLIC_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`));
}

/**
 * Where to go after signing in: only a path on this site (never "//other.site" or a full URL),
 * and never back to a sign-in page.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  // QA-03: browsers drop tabs and newlines and read "\" as "/" ("/\t/evil.example" is "//evil.example"),
  // so refuse control characters and backslashes, then judge the address as the browser will read it.
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return '/';
  const base = 'http://same-site.invalid';
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return '/';
  }
  if (url.origin !== base || isPublicPage(url.pathname)) return '/';
  return url.pathname + url.search + url.hash;
}
