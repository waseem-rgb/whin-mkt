// M08-02: fetching a published page from the API for the public routes (/p/..., custom domains).
import { MESSAGES } from '@/i18n/catalogue';
import { SERVER_API_URL } from './request-context';
import { notFoundPage, pageResponse, visitorLanguage } from './site-hosts';

/** The page from the API ({ html, csp }) as the page itself; "not found" otherwise. A GET counts a view. */
export async function servePage(request: Request, apiPath: string): Promise<Response> {
  const count = request.method === 'GET' ? '1' : '0';
  try {
    const separator = apiPath.includes('?') ? '&' : '?';
    const answer = await fetch(`${SERVER_API_URL}${apiPath}${separator}count=${count}`, {
      headers: { 'user-agent': request.headers.get('user-agent') ?? '' },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (answer.ok) return pageResponse((await answer.json()) as { html: string; csp: string }, { cache: 'public, max-age=60' });
  } catch {
    // The API could not be reached: "not found" (nothing private is shown).
  }
  return publicNotFound(request);
}

export function publicNotFound(request: Request): Response {
  const lang = visitorLanguage(request.headers.get('accept-language'));
  return notFoundPage({ lang, dir: lang === 'ar' ? 'rtl' : 'ltr', title: MESSAGES[lang]['pages.public.notFoundTitle'], text: MESSAGES[lang]['pages.public.notFoundText'] });
}
