import { type NextRequest, NextResponse } from 'next/server';
import { contentSecurityPolicy, isEmbeddablePage, newNonce, NONCE_HEADER } from './lib/csp';
import { isPublicPage, PATH_HEADER, sessionCookieNames } from './lib/session';

/**
 * A first, quick check before any page loads (M00-04): no sign-in cookie means "go and sign in",
 * then come back. The (app) layout asks the API, so a made-up or ended session gets no further.
 * It also tells layouts which page is asked for (to come back to it after signing in).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, pathname + search);
  // R1 CW-3: every page answer carries a Content-Security-Policy with a new nonce.
  const nonce = newNonce();
  const policy = contentSecurityPolicy({ nonce, development: process.env.NODE_ENV !== 'production', embeddable: isEmbeddablePage(pathname) });
  headers.set(NONCE_HEADER, nonce);
  headers.set('content-security-policy', policy);
  const answer = (response: NextResponse) => {
    response.headers.set('Content-Security-Policy', policy);
    return response;
  };
  const hasSession = sessionCookieNames().some((name) => request.cookies.has(name));
  if (hasSession || isPublicPage(pathname)) return answer(NextResponse.next({ request: { headers } }));

  const signIn = new URL('/sign-in', request.url);
  if (pathname !== '/') signIn.searchParams.set('next', pathname + search);
  return answer(NextResponse.redirect(signIn));
}

export const config = {
  // Not for the API proxy or Next.js's own files.
  matcher: ['/((?!api/|_next/|favicon\\.ico|icon\\.svg).*)'],
};
