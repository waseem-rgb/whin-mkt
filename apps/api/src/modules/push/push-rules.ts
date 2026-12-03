// M07-07: the pure rules of push sends (tested without a database).
import { rate } from '../email/report-rules.js';

/** Delivered of sent, clicked of delivered: one decimal, rounded half up (the M06-05 rule); null when nothing to divide by. */
export const pushRate = rate;

/** The JSON a browser's service worker gets (shown as the notification; the link is the tracked one). */
export function pushPayload(input: { title: string; body: string; url: string | null; icon: string | null; tag: string; language: string }): string {
  return JSON.stringify({ title: input.title, body: input.body, ...(input.url ? { url: input.url } : {}), ...(input.icon ? { icon: input.icon } : {}), tag: input.tag, lang: input.language, dir: input.language === 'ar' ? 'rtl' : 'auto' });
}
