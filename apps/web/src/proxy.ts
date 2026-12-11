import { type NextRequest, NextResponse } from 'next/server';
import { contentSecurityPolicy, isEmbeddablePage, newNonce, NONCE_HEADER } from './lib/csp';
import { isPublicPage, PATH_HEADER, sessionCookieNames } from './lib/session';
import { customHostPassThrough, isAppHost, SITE_HOST_HEADER } from './lib/site-hosts';

/** M08-02 / M08-03: public pages that answer with their own policy (landing pages, scripts, pop-up frames). */
function ownPolicy(pathname: string): boolean {
  return pathname.startsWith('/p/') || pathname.startsWith('/t/') || pathname.startsWith('/site-host');
}

/**
 * A first, quick check before any page loads (M00-04): no sign-in cookie means "go and sign in",
 * then come back. The (app) layout asks the API, so a made-up or ended session gets no further.
 * It also tells layouts which page is asked for (to come back to it after signing in).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // M08-02: a brand's own domain reaches only its landing pages (and the public form, script,
  // pop-up and API paths they use); the app itself is never served there.
  const host = request.headers.get('host');
  const customHost = !isAppHost(host);
  if (customHost && !customHostPassThrough(pathname)) {
    const rewritten = new Headers(request.headers);
    rewritten.set(SITE_HOST_HEADER, host ?? '');
    const target = request.nextUrl.clone();
    target.pathname = `/site-host${pathname === '/' ? '' : pathname}`;
    return NextResponse.rewrite(target, { request: { headers: rewritten } });
  }
  // The domain route is only for custom domains (never asked for by name on the app's host). The
  // rewrite above comes back through here on the internal host, carrying the domain it was for; it
  // only ever serves published pages of verified domains, which are public anyway.
  const forwarded = request.headers.get(SITE_HOST_HEADER);
  if (!customHost && pathname.startsWith('/site-host') && (!forwarded || isAppHost(forwarded))) {
    const target = request.nextUrl.clone();
    target.pathname = '/p/-/-';
    return NextResponse.rewrite(target);
  }
  if (ownPolicy(pathname)) return NextResponse.next();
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
  // Not for the API proxy, Next.js's own files or the CDP SDK file (M21-02: loaded by other sites).
  matcher: ['/((?!api/|_next/|sdk/|favicon\\.ico|icon\\.svg).*)'],
};
