// M08-01 (fix round 1, CW-5): the hosted form, loaded once per request on the server. The page
// shows it; the root layout uses its language for <html lang dir> (React's cache() shares the one
// fetch between them).
import { cache } from 'react';
import { isLocale, type Locale } from '@/i18n/locale-basics';
import type { PublicForm } from '@/lib/forms';
import { SERVER_API_URL } from '@/lib/request-context';

export const loadPublicForm = cache(async (key: string, lang?: string): Promise<PublicForm | null> => {
  try {
    const query = lang && isLocale(lang) ? `?lang=${lang}` : '';
    const response = await fetch(`${SERVER_API_URL}/v1/public/forms/${encodeURIComponent(key)}${query}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PublicForm) : null;
  } catch {
    return null;
  }
});

/**
 * The language of a hosted form page from its address ("/f/<key>?lang=…", "/f/confirm/<token>?lang=…"):
 * the form's own language (it may not offer the one asked for), else the asked one. Null elsewhere.
 */
export async function publicFormLocale(path: string | null): Promise<Locale | null> {
  if (!path?.startsWith('/f/')) return null;
  const url = new URL(path, 'http://local');
  const lang = url.searchParams.get('lang') ?? undefined;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[1] === 'confirm') return isLocale(lang) ? lang : null;
  if (parts.length !== 2) return null;
  const form = await loadPublicForm(decodeURIComponent(parts[1]!), lang);
  return form?.language ?? (isLocale(lang) ? lang : null);
}
