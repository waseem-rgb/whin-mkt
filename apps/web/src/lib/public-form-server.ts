// M08-01 (fix round 1, CW-5): the hosted form, loaded once per request on the server. The page
// shows it; the root layout uses its language for <html lang dir> (React's cache() shares the one
// fetch between them).
import { cache } from 'react';
import { isLocale, type Locale } from '@/i18n/locale-basics';
import type { MockCheckout, MockFinancePay, PublicEventPage, PublicTicket } from '@/lib/events';
import type { PublicForm } from '@/lib/forms';
import type { PublicReferralPage } from '@/lib/loyalty';
import type { PublicSurvey } from '@/lib/surveys';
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
  if (path?.startsWith('/e/')) return publicEventLocale(new URL(path, 'http://local'));
  // M16: the survey page is in the person's (or the survey's first) language, or the one asked for.
  if (path?.startsWith('/s/')) {
    const url = new URL(path, 'http://local');
    const token = url.pathname.split('/')[2];
    const lang = url.searchParams.get('lang') ?? undefined;
    return token ? ((await loadPublicSurvey(decodeURIComponent(token), lang))?.language ?? (isLocale(lang) ? lang : null)) : null;
  }
  // M15-03: the referral page is in the programme brand's language (or the one asked for).
  if (path?.startsWith('/ref/')) {
    const url = new URL(path, 'http://local');
    const code = url.pathname.split('/')[2];
    const lang = url.searchParams.get('lang') ?? undefined;
    return code ? ((await loadReferralPage(decodeURIComponent(code), lang))?.language ?? (isLocale(lang) ? lang : null)) : null;
  }
  if (!path?.startsWith('/f/')) return null;
  const url = new URL(path, 'http://local');
  const lang = url.searchParams.get('lang') ?? undefined;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[1] === 'confirm') return isLocale(lang) ? lang : null;
  if (parts.length !== 2) return null;
  const form = await loadPublicForm(decodeURIComponent(parts[1]!), lang);
  return form?.language ?? (isLocale(lang) ? lang : null);
}

/** M14-01: the hosted event page /e/<key>, loaded once per request (page and layout share it). */
export const loadPublicEvent = cache(async (key: string, lang?: string): Promise<PublicEventPage | null> => {
  try {
    const query = lang && isLocale(lang) ? `?lang=${lang}` : '';
    const response = await fetch(`${SERVER_API_URL}/v1/public/events/${encodeURIComponent(key)}${query}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PublicEventPage) : null;
  } catch {
    return null;
  }
});

/** M14-01: a registrant's ticket page /e/ticket/<token>. */
export const loadPublicTicket = cache(async (token: string, lang?: string): Promise<PublicTicket | null> => {
  try {
    const query = lang && isLocale(lang) ? `?lang=${lang}` : '';
    const response = await fetch(`${SERVER_API_URL}/v1/public/event-tickets/${encodeURIComponent(token)}${query}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PublicTicket) : null;
  } catch {
    return null;
  }
});

/** M14-01: the language of an event page (/e/<key>, /e/ticket/<token>, /e/confirm/<token>). */
async function publicEventLocale(url: URL): Promise<Locale | null> {
  const lang = url.searchParams.get('lang') ?? undefined;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[1] === 'confirm') return isLocale(lang) ? lang : null;
  if (parts[1] === 'ticket' && parts.length === 3) return (await loadPublicTicket(decodeURIComponent(parts[2]!), lang))?.language ?? (isLocale(lang) ? lang : null);
  if (parts.length !== 2) return null;
  return (await loadPublicEvent(decodeURIComponent(parts[1]!), lang))?.language ?? (isLocale(lang) ? lang : null);
}

/** M14-02: the local mock payment pages (/pay/mock/<token>, /pay/finance/<token>). */
export async function loadMockPayment(kind: 'gateway' | 'finance', token: string): Promise<MockCheckout | MockFinancePay | null> {
  try {
    const path = kind === 'gateway' ? `mock-gateway/checkouts/${encodeURIComponent(token)}` : `mock-finance/pay/${encodeURIComponent(token)}`;
    const response = await fetch(`${SERVER_API_URL}/v1/public/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as MockCheckout | MockFinancePay) : null;
  } catch {
    return null;
  }
}

/** M15-03: the referral page /ref/<code> (the code names the programme, never the member). */
export const loadReferralPage = cache(async (code: string, lang?: string): Promise<PublicReferralPage | null> => {
  try {
    const query = lang && isLocale(lang) ? `?lang=${lang}` : '';
    const response = await fetch(`${SERVER_API_URL}/v1/public/referrals/${encodeURIComponent(code)}${query}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PublicReferralPage) : null;
  } catch {
    return null;
  }
});

/** M16: the survey page /s/<token> (an invite token or the survey's public key; nothing personal). */
export const loadPublicSurvey = cache(async (token: string, lang?: string): Promise<PublicSurvey | null> => {
  try {
    const query = lang && isLocale(lang) ? `?lang=${lang}` : '';
    const response = await fetch(`${SERVER_API_URL}/v1/public/surveys/${encodeURIComponent(token)}${query}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PublicSurvey) : null;
  } catch {
    return null;
  }
});
