// M02-01: personal data out of prompts. With the company's "PII redaction" on (the default), emails,
// phone numbers (E.164 and local Indian / UAE forms) and known contact names are replaced with
// placeholders ([EMAIL_1], [PHONE_1], [NAME_1]) before a call, and put back in the answer. Only the
// counts of what was replaced are kept. Also: masking for the agent run log (never full values).

export type RedactionKind = 'email' | 'phone' | 'name';
export type RedactionCounts = Partial<Record<RedactionKind, number>>;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// +country code numbers; Indian mobiles (6-9 then 9 digits, with an optional 0/91 prefix); UAE
// mobiles and landlines starting with 0. Not inside longer runs of letters, digits or dashes (ids).
const PHONE = /(?<![\w+-])(?:\+\d[\d -]{7,16}\d|0?5\d[ -]?\d{3}[ -]?\d{4}|0[2-9][ -]?\d{3}[ -]?\d{4}|(?:0|91)?[6-9]\d{4}[ -]?\d{5})(?![\w-])/g;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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
    let out = text.replace(EMAIL, (match) => this.placeholder('email', match));
    out = out.replace(PHONE, (match) => this.placeholder('phone', match));
    for (const name of this.names) {
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, 'giu'), (match) => this.placeholder('name', match));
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
    return value.replace(EMAIL, maskEmail).replace(PHONE, maskPhone);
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
