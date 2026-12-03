// M08-02: which requests are for a brand's own domain. The app answers on its own host (WEB_ORIGIN,
// plus localhost / 127.0.0.1 on this computer); any other Host is a custom domain, which may only
// reach the landing pages (rewritten to /site-host/...), the public forms (/f/...), the site script
// and pop-up frames (/t/...) and the public API (/api/v1/public/...). Nothing else of the app is
// served there (no sign-in page on a brand's domain).

/** The host part ("app.example.com:3200" → "app.example.com"), lower case. */
export function hostnameOf(host: string | null | undefined): string {
  return (host ?? '').trim().toLowerCase().replace(/:\d{1,5}$/, '').replace(/\.$/, '');
}

export function isAppHost(host: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  const name = hostnameOf(host);
  if (!name) return true;
  const own = new Set(['localhost', '127.0.0.1', '[::1]']);
  for (const origin of [env.WEB_ORIGIN, ...(env.APP_HOSTS ?? '').split(',')]) {
    if (!origin?.trim()) continue;
    try {
      own.add(new URL(origin.includes('://') ? origin.trim() : `http://${origin.trim()}`).hostname.toLowerCase());
    } catch {
      // A badly written setting is ignored.
    }
  }
  return own.has(name);
}

/** What a custom domain may reach as it is (everything else is a landing page path). */
export function customHostPassThrough(pathname: string): boolean {
  return pathname.startsWith('/f/') || pathname.startsWith('/t/') || pathname.startsWith('/api/v1/public/') || pathname === '/favicon.ico';
}

/** The API paths a custom domain may use through /api (the public ones only). */
export function customHostApiAllowed(path: string[]): boolean {
  return path[0] === 'v1' && path[1] === 'public';
}

export const SITE_HOST_HEADER = 'x-whin-site-host';

/** Answers a page fetched from the API ({ html, csp }) as the page itself. */
export function pageResponse(page: { html: string; csp: string }, options: { cache: string }): Response {
  return new Response(page.html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': page.csp,
      'Cache-Control': options.cache,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

/** The plain "not found" page of a public address (no app shell, nothing to run), in the visitor's language. */
export function notFoundPage(words: { lang: string; dir: 'ltr' | 'rtl'; title: string; text: string }): Response {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const html = `<!DOCTYPE html><html lang="${escape(words.lang)}" dir="${words.dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escape(words.title)}</title></head><body><main><h1>${escape(words.title)}</h1><p>${escape(words.text)}</p></main></body></html>`;
  return new Response(html, {
    status: 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

/** The visitor's language from Accept-Language (en, ar, hi; English otherwise). */
export function visitorLanguage(header: string | null): 'en' | 'ar' | 'hi' {
  for (const part of (header ?? '').split(',')) {
    const code = part.trim().slice(0, 2).toLowerCase();
    if (code === 'en' || code === 'ar' || code === 'hi') return code;
  }
  return 'en';
}
