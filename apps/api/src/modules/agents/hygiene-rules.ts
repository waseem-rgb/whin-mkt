// M29-05 Data Hygiene agent (WD-427): the pure rules. What counts as a bad email or phone, a fixable
// email typo, and a name that breaks the naming rule. Nothing here changes anything.
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { normaliseEmail } from '../contacts/contact-input.js';

/** Common misspellings of free-mail domains → the real domain (only exact matches are fixed). */
export const DOMAIN_TYPOS: Readonly<Record<string, string>> = {
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'outlok.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'rediffmial.com': 'rediffmail.com',
};

export type EmailProblem = { kind: 'typo'; fixed: string } | { kind: 'invalid' };

/** What is wrong with a stored email, or null when it looks right. */
export function emailProblem(email: string): EmailProblem | null {
  const normal = normaliseEmail(email);
  if (!normal || normal !== email) return { kind: 'invalid' };
  const at = email.lastIndexOf('@');
  const fixedDomain = DOMAIN_TYPOS[email.slice(at + 1)];
  return fixedDomain ? { kind: 'typo', fixed: `${email.slice(0, at)}@${fixedDomain}` } : null;
}

/** True when a stored phone (E.164) is not a real number (wrong length or range for its country). */
export function phoneInvalid(phone: string): boolean {
  const parsed = parsePhoneNumberFromString(phone);
  return !parsed || !parsed.isValid();
}

/** The tag a contact with a phone to check gets (nothing is cleared). */
export const PHONE_CHECK_TAG = 'phone-to-check';

/** The static list the people whose consent is stale are proposed for. */
export const RECONSENT_LIST = 'Ask for consent again';

/**
 * The naming rule for segments, lists and campaigns: no spaces at either end or twice in a row, not
 * all capitals, no "copy" or "(2)" left over from duplicating. Returns the tidy name, or null when
 * the name already follows the rule (or nothing is left once tidied).
 */
export function tidyName(name: string): string | null {
  let tidy = name.replace(/\s+/g, ' ').trim();
  tidy = tidy.replace(/^copy of\s+/i, '');
  tidy = tidy.replace(/(\s*[-–]\s*copy|\s*\(copy\)|\s+copy|\s*\(\d+\))+$/i, '').trim();
  const letters = tidy.replace(/[^\p{L}]/gu, '');
  if (letters.length >= 4 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) {
    tidy = tidy.toLowerCase().replace(/(^|\s)(\p{L})/u, (_all, space: string, first: string) => `${space}${first.toUpperCase()}`);
  }
  if (!tidy || tidy === name) return null;
  return tidy;
}

/** Stale-consent age limits, in months (company setting; default 24). */
export const STALE_MONTHS = { min: 6, max: 60, default: 24 } as const;
