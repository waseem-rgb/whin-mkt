import { isLocale } from '@/i18n/locale-basics';

// The browser reaches the API only through this web app (/api/... → API_URL/...), so pages and API
// share one origin and session cookies never go to another site (same rule as WHIN-Finance).

/** Request headers the API needs. Everything else stays here. */
export const REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'content-type',
  'cookie',
  // M11 (WD-144): the browser asking not to be tracked; the API honours it for site-script hits.
  'dnt',
  'idempotency-key',
  // The API refuses changes that don't come from the web app itself (M00-04, same-origin guard).
  'origin',
  'sec-fetch-site',
  'sec-gpc',
  'user-agent',
  'x-request-id',
  // R1 CW-1: the company the page was loaded for (the API refuses a change for another one).
  'x-company-id',
];

/** Response headers that describe this hop only. */
export const HOP_HEADERS = ['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length'];

/**
 * The language the API should answer in: the one picked in the app's switch (cookie) wins over the
 * browser's own setting. For a signed-in person the API uses their saved language itself (M00-04);
 * the cookie is kept in step with it, so both agree.
 */
export function apiLanguage(cookieLocale: string | undefined, browser: string | null): string | null {
  return isLocale(cookieLocale) ? cookieLocale : browser;
}

/** Only these first path parts are passed on; anything else is a 404 here. "auth" is sign-in (M00-04). */
const ALLOWED_ROOTS = new Set(['v1', 'health', 'auth']);

/** The API address for /api/<path>, or null when the path may not be passed on. */
export function apiTarget(path: string[], search: string, apiUrl = process.env.API_URL ?? 'http://127.0.0.1:4200'): string | null {
  if (path.length === 0 || !ALLOWED_ROOTS.has(path[0]!)) return null;
  if (path.some((part) => part === '..' || part === '.' || part.includes('/') || part.includes('\\'))) return null;
  const base = apiUrl.replace(/\/+$/, '');
  return `${base}/${path.map(encodeURIComponent).join('/')}${search}`;
}

/** An error in the API's own format, for problems on this hop. */
export function proxyProblem(
  code: 'not_found' | 'internal_error',
  status: number,
  incomingId: string | null,
  message: string,
): Response {
  // Like the API: always a request id, the caller's when it is valid.
  const requestId = incomingId && /^[A-Za-z0-9._:-]{8,64}$/.test(incomingId) ? incomingId : crypto.randomUUID();
  return Response.json(
    { error: { code, message, requestId } },
    { status, headers: { 'X-Request-ID': requestId } },
  );
}

/** The origin of a Referer (scheme, host, port) with a trailing slash; null when it is not http(s). */
export function refererOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? `${url.origin}/` : null;
  } catch {
    return null;
  }
}

/**
 * The headers sent on to the API: only REQUEST_HEADERS, the answer language, and where the request
 * came in (protocol and host). Never the browser's own X-Forwarded-For: a visitor could claim any
 * address with it. The API takes the address from its connection instead (KNOWN_GAPS, M00-04).
 */
export function forwardHeaders(incoming: Headers, cookieLocale: string | undefined, url: URL, proxySecret = process.env.INTERNAL_PROXY_SECRET ?? ''): Headers {
  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value) headers.set(name, value);
  }
  const language = apiLanguage(cookieLocale, incoming.get('accept-language'));
  if (language) headers.set('accept-language', language);
  // M11 system test MF1: the site script's hits and banner choices (/v1/public/sites/…) are checked
  // against the brand's allowed domains. A same-origin fetch from a page this app hosts sends no
  // Origin, so the page's address goes on — cut to its origin (no path or query leaves here).
  const referer = refererOrigin(incoming.get('referer'));
  if (referer && url.pathname.startsWith('/api/v1/public/')) headers.set('referer', referer);
  // Hosted site: the visitor's address from the hosting proxy. Caddy appends the address it saw to
  // X-Forwarded-For, so only the RIGHTMOST entry is trusted (anything left of it came from the
  // visitor). The API believes it only with TRUST_PROXY_CLIENT_IP=on and the shared
  // INTERNAL_PROXY_SECRET sent alongside (apps/api client-ip.ts).
  if (proxySecret) {
    const visitor = (incoming.get('x-forwarded-for') ?? '').split(',').at(-1)!.trim();
    if (/^[0-9a-f.:]{3,45}$/i.test(visitor)) headers.set('x-whin-visitor-ip', visitor);
    headers.set('x-whin-proxy-secret', proxySecret);
  }
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
  headers.set('x-forwarded-host', url.host);
  return headers;
}
