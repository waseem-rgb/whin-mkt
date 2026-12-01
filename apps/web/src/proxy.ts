import { type NextRequest, NextResponse } from 'next/server';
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
  const hasSession = sessionCookieNames().some((name) => request.cookies.has(name));
  if (hasSession || isPublicPage(pathname)) return NextResponse.next({ request: { headers } });

  const signIn = new URL('/sign-in', request.url);
  if (pathname !== '/') signIn.searchParams.set('next', pathname + search);
  return NextResponse.redirect(signIn);
}

export const config = {
  // Not for the API proxy or Next.js's own files.
  matcher: ['/((?!api/|_next/|favicon\\.ico|icon\\.svg).*)'],
};
