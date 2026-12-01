import { isLocale } from '@/i18n/locale-basics';

// The browser reaches the API only through this web app (/api/... → API_URL/...), so pages and API
// share one origin and session cookies never go to another site (same rule as WHIN-Finance).

/** Request headers the API needs. Everything else stays here. */
export const REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'content-type',
  'cookie',
  'idempotency-key',
  // The API refuses changes that don't come from the web app itself (M00-04, same-origin guard).
  'origin',
  'sec-fetch-site',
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

/**
 * The headers sent on to the API: only REQUEST_HEADERS, the answer language, and where the request
 * came in (protocol and host). Never the browser's own X-Forwarded-For: a visitor could claim any
 * address with it. The API takes the address from its connection instead (KNOWN_GAPS, M00-04).
 */
export function forwardHeaders(incoming: Headers, cookieLocale: string | undefined, url: URL): Headers {
  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value) headers.set(name, value);
  }
  const language = apiLanguage(cookieLocale, incoming.get('accept-language'));
  if (language) headers.set('accept-language', language);
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
  headers.set('x-forwarded-host', url.host);
  return headers;
}
