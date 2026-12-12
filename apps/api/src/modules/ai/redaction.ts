// M02-01: personal data out of prompts. With the company's "PII redaction" on (the default), emails,
// phone numbers (E.164 and local Indian / UAE forms) and known contact names are replaced with
// placeholders ([EMAIL_1], [PHONE_1], [NAME_1]) before a call (M02 system test: also with
// Arabic-Indic / Devanagari digits, 00 / 971 / 91 prefixes, brackets and dots, IDN emails), and put back in the answer. Only the
// counts of what was replaced are kept. Also: masking for the agent run log (never full values).

export type RedactionKind = 'email' | 'phone' | 'name';
export type RedactionCounts = Partial<Record<RedactionKind, number>>;

// M02 system test (CW-4): Latin and non-Latin / IDN addresses (any letters or digits).
const EMAIL = /[\p{L}\p{M}\p{N}._%+-]+@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*\.\p{L}[\p{L}\p{M}]+/gu;
// Phone candidates: digit groups joined by single spaces, dots, dashes or brackets, with an
// optional "+" or "00" in front, not inside longer runs of letters or digits (ids). Each candidate
// is then checked by its digits (isPhoneNumber); a run that is not one number is split and its
// parts checked, so two numbers next to each other are both found.
const PHONE_CANDIDATE = /(?<![\p{L}\p{N}_+-])(?:\+|00)?\(?\d{1,5}\)?(?:[ .-]?\(?\d{1,5}\)?){1,7}(?![\p{L}\p{N}_-])/gu;
const GROUP = /\+|\(?\d+\)?/g;

/** Arabic-Indic, Eastern Arabic-Indic and Devanagari digits → 0-9 (before any matching). */
export function normaliseDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F]/g, (digit) => {
    const code = digit.charCodeAt(0);
    const base = code >= 0x0966 ? 0x0966 : code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - base);
  });
}

/**
 * Whether a candidate is a phone number: "+" or "00" then 8-15 digits (any country; a "(0)" after
 * the country code is a trunk zero), or a UAE / Indian number written without "+": 971 / 0 then a
 * mobile or landline, 91 / 0 then an Indian mobile.
 */
export function isPhoneNumber(candidate: string): boolean {
  const trimmed = candidate.trim();
  const digits = trimmed.replace(/\(0\)/, '').replace(/\D/g, '');
  if (trimmed.startsWith('+')) return digits.length >= 8 && digits.length <= 15;
  if (/^00[1-9]/.test(digits)) return digits.length - 2 >= 8 && digits.length - 2 <= 15;
  return /^(?:971|0)?5\d{8}$/.test(digits) || /^(?:971|0)[2-9]\d{7}$/.test(digits) || /^(?:91|0)?[6-9]\d{9}$/.test(digits);
}

/** Replaces every phone number in `text` with `replace(number)`. */
export function replacePhones(text: string, replace: (phone: string) => string): string {
  return text.replace(PHONE_CANDIDATE, (candidate) => {
    if (isPhoneNumber(candidate)) return replace(candidate);
    // Not one number: try the longest valid runs of its groups, left to right.
    const groups: { start: number; end: number }[] = [];
    for (const match of candidate.matchAll(GROUP)) groups.push({ start: match.index!, end: match.index! + match[0].length });
    let out = '';
    let at = 0;
    for (let i = 0; i < groups.length; i += 1) {
      let found = -1;
      for (let j = groups.length - 1; j > i; j -= 1) {
        if (isPhoneNumber(candidate.slice(groups[i]!.start, groups[j]!.end))) {
          found = j;
          break;
        }
      }
      if (found < 0) continue;
      out += candidate.slice(at, groups[i]!.start) + replace(candidate.slice(groups[i]!.start, groups[found]!.end));
      at = groups[found]!.end;
      i = found;
    }
    return out + candidate.slice(at);
  });
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * A name as a whole word (or words) of a text, case-insensitive and Unicode-aware (Arabic,
 * Devanagari: letters, marks and digits are word characters): "Ann" is in "call Ann today", not in "Annual".
 */
const wholeName = (name: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escape(name)}(?![\\p{L}\\p{M}\\p{N}])`, 'giu');

export class Redactor {
  /** placeholder → original */
  private readonly originals = new Map<string, string>();
  /** original (lower case) → placeholder */
  private readonly placeholders = new Map<string, string>();
  private readonly seen: Record<RedactionKind, number> = { email: 0, phone: 0, name: 0 };
  private readonly names: string[];

  constructor(knownNames: readonly string[] = []) {
    // Longest first, so "Priya Sharma" is replaced before "Priya"; very short names are left alone.
    this.names = [...new Set(knownNames.map((name) => name.trim()).filter((name) => name.length >= 3))].sort((a, b) => b.length - a.length);
  }

  private placeholder(kind: RedactionKind, original: string): string {
    const key = `${kind}:${original.toLowerCase()}`;
    const known = this.placeholders.get(key);
    if (known) return known;
    this.seen[kind] += 1;
    const made = `[${kind.toUpperCase()}_${this.seen[kind]}]`;
    this.placeholders.set(key, made);
    this.originals.set(made, original);
    return made;
  }

  redact(text: string): string {
    let out = normaliseDigits(text).replace(EMAIL, (match) => this.placeholder('email', match));
    out = replacePhones(out, (match) => this.placeholder('phone', match));
    for (const name of this.names) {
      out = out.replace(wholeName(name), (match) => this.placeholder('name', match));
    }
    return out;
  }

  /** Puts the originals back wherever the model repeated a placeholder. */
  restore(text: string): string {
    return text.replace(/\[(EMAIL|PHONE|NAME)_\d+\]/g, (match) => this.originals.get(match) ?? match);
  }

  /** Placeholders handed out, by kind (counts only). */
  counts(): RedactionCounts {
    const out: RedactionCounts = {};
    for (const kind of ['email', 'phone', 'name'] as const) if (this.seen[kind]) out[kind] = this.seen[kind];
    return out;
  }
}

// ------------------------------------------------------------ masking for the run log

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}


/** M29 fix: whether a name appears in a text as a whole word (the rule maskNames uses). */
export function hasName(text: string, name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length >= 3 && wholeName(trimmed).test(text);
}

/** Known names in free text (a question, a description) → masked as whole words, longest first. */
export function maskNames(text: string, names: readonly string[]): string {
  let out = text;
  for (const name of [...new Set(names.map((item) => item.trim()).filter((item) => item.length >= 3))].sort((a, b) => b.length - a.length)) {
    out = out.replace(wholeName(name), maskName);
  }
  return out;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return `***${digits.slice(-2)}`;
}

export function maskName(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${[...word][0] ?? ''}***`)
    .join(' ');
}

const NAME_KEYS = new Set(['displayName', 'firstName', 'lastName', 'fullName', 'contactName']);

/** A copy with emails, phone numbers and contact names masked, for the run log and the audit log. */
export function maskPersonalData(value: unknown, key?: string): unknown {
  if (typeof value === 'string') {
    if (key && NAME_KEYS.has(key)) return maskName(value);
    return replacePhones(normaliseDigits(value).replace(EMAIL, maskEmail), maskPhone);
  }
  if (Array.isArray(value)) return value.map((item) => maskPersonalData(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, maskPersonalData(item, name)]));
  }
  return value;
}

/** The contact names in a tool's output (to redact them from the next prompt). */
export function namesIn(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => namesIn(item, into));
  else if (value && typeof value === 'object') {
    for (const [name, item] of Object.entries(value)) {
      if (NAME_KEYS.has(name) && typeof item === 'string') into.push(item);
      else namesIn(item, into);
    }
  }
  return into;
}
