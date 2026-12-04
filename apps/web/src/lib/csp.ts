// M00 system test (R1 CW-3): the web app's Content-Security-Policy, as in WHIN-Finance: a new
// nonce per page request. Next.js puts it on its own scripts (it reads the policy from the
// request), and the theme head script carries it too. Local development also needs 'unsafe-eval'
// (React's debugging) and the reload socket; production gets neither.

/** Set on every page request: the nonce this request's policy allows. */
export const NONCE_HEADER = 'x-nonce';

export function newNonce(): string {
  return btoa(crypto.randomUUID());
}

/**
 * M08-01: the public form pages (/f/...) may be framed by any site (the brand's own pages embed
 * them); every other page only by this site.
 */
export function isEmbeddablePage(pathname: string): boolean {
  // M16-02: the hosted survey page (/s/<public key>, 16 lower-case letters and digits) is embedded
  // too; a personal invite page (/s/<43-character token>) is not (review CW-2).
  return (pathname.startsWith('/f/') && !pathname.startsWith('/f/confirm/')) || /^\/s\/[a-z0-9]{16}\/?$/.test(pathname);
}

export function contentSecurityPolicy(options: { nonce: string; development: boolean; embeddable?: boolean }): string {
  const dev = options.development;
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${options.nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // React and next/font write small inline styles; scripts are what the nonce guards.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
    "frame-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    options.embeddable ? 'frame-ancestors *' : "frame-ancestors 'self'",
  ].join('; ');
}
