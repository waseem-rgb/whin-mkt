// M29-06 Support-to-Marketing agent (WD-428): the pure rules. What customers wrote (inbox replies,
// survey comments) → themes as WORDS AND COUNTS only. Emails, phone numbers and known names are
// masked and then dropped before any word is counted; no text, person or contact id comes out.
import { maskNames, maskPersonalData } from '../ai/redaction.js';

export const THEME_DAYS = 30;
/** A word counts as a theme when at least this many messages or comments use it. */
export const THEME_MIN = 2;
export const THEME_MAX = 5;

/** Common words that say nothing about what people ask (English, Hinglish, a few Arabic). */
const STOP = new Set(
  (
    'the and for you your are was were with this that have has had not but can could would should will what when where which who whom why how there their them they then than our ours out its it’s itself into from about after again also any been before being below between both did does doing down during each few further here hers herself him himself his just more most myself nor now off once only other over own same she some such too under until very while yes yet all get got want need please thanks thank hello dear sir madam team ok okay hi hey ask asks asked asking wants wanted needs question questions know let like one two day days today tomorrow week weeks time still why much many really sure send sent tell told help reply message messages via com www http https ' +
    'hai hain kya kab kaise kahan mujhe mera meri mere aap aapka aapki nahi nahin bhi aur kar karo karna chahiye ' +
    'في من على إلى عن مع هذا هذه هل ما متى كيف شكرا مرحبا أريد لو'
  ).split(/\s+/),
);

/** The words of one text, once each, with personal data gone (pure). */
export function wordsOf(text: string, names: readonly string[]): Set<string> {
  const masked = String(maskPersonalData(maskNames(text, names)));
  const clean = masked.replace(/\S*[*@]\S*/g, ' ').toLowerCase();
  const words = new Set<string>();
  for (const word of clean.split(/[^\p{L}]+/u)) {
    if ([...word].length < 3 || STOP.has(word)) continue;
    words.add(word);
  }
  return words;
}

export type Theme = { term: string; count: number };

/** The most common words across the texts (each text counts a word once), at most 5 (pure). */
export function themesOf(texts: readonly string[], names: readonly string[]): Theme[] {
  const counts = new Map<string, number>();
  for (const text of texts) for (const word of wordsOf(text, names)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts.entries()]
    .filter(([, count]) => count >= THEME_MIN)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, THEME_MAX)
    .map(([term, count]) => ({ term, count }));
}

/** The FAQ draft for a theme: placeholders a person fills before it goes anywhere (pure). */
export function faqBody(term: string): Record<string, unknown> {
  return {
    subject: `Your questions about ${term}, answered`,
    preheader: '',
    body: `Hello {{first_name|there}},\n\nMany of you asked us about ${term}. Here are the answers:\n\n[Answer 1]\n[Answer 2]\n\n{{company}}`,
  };
}

/** The rule of the segment "people who wrote to us": by rule, never a list of who asked what. */
export const WROTE_IN_RULES = { version: 1, root: { op: 'and', rules: [{ type: 'event', event: 'message_replied', did: true, lastDays: THEME_DAYS }] } };
export const WROTE_IN_NAME = 'Wrote to us in the last 30 days';
