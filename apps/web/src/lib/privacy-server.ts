// M01-08: the public preference page's data, read on the server (no sign-in: the link is the key).
import { isLocale } from '@/i18n/locale-basics';
import type { PreferencePage } from './privacy';
import { SERVER_API_URL } from './request-context';

export async function loadPreferences(token: string, lang?: string): Promise<PreferencePage | null> {
  try {
    const query = lang && isLocale(lang) ? `?lang=${lang}` : '';
    const response = await fetch(`${SERVER_API_URL}/v1/public/preferences/${encodeURIComponent(token)}${query}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PreferencePage) : null;
  } catch {
    return null;
  }
}
