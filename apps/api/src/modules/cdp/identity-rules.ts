// M21-03: the identity graph's probabilistic matcher — pure rules. A pair of profiles gets points
// from weighted signals, each kept with its points so a person can see exactly why two profiles
// were suggested (WD-251). Nothing here merges anything: a person decides.

export const DEFAULT_THRESHOLD = 85;
/** Pairs scoring at least this are kept (so lowering the threshold shows them); below, they go. */
export const STORE_FLOOR = 50;
export const MAX_SCORE = 100;

export const SIGNAL_POINTS = {
  /** The same phone (or one's phone is the other's WhatsApp), E.164. */
  same_phone: 60,
  /** The same email address (lower case). */
  same_email: 60,
  /** The same mailbox written differently: dots or "+tag" in Gmail, "+tag" elsewhere. */
  similar_email: 40,
  /** The same full name once folded (case, accents, punctuation, word order). */
  same_name: 25,
  /** A very similar name (Jaro-Winkler at least 0.9 on the folded name). */
  similar_name: 15,
  /** The same company email domain (not free mail) and a similar name. */
  company_domain_name: 20,
  /** The same city. */
  same_city: 5,
  /** Seen on the same browser or device (an anonymous or device id). */
  shared_device: 35,
  /** The same IP network (IPv4 /24, IPv6 /48) within an hour, from consent records. */
  same_network: 10,
} as const;

export type SignalCode = keyof typeof SIGNAL_POINTS;
export type Signal = { code: SignalCode; points: number };
export type MatchResult = { score: number; signals: Signal[] };

export type MatchProfile = {
  id: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  city: string | null;
  /** Hashes of the browsers / devices seen with the person (cdp.identifiers, cdp.events). */
  devices: readonly string[];
  /** Networks and when they were seen (from consent records' IP addresses). */
  networks: readonly { network: string; at: Date }[];
};

/** Free and personal mail domains: never a company domain (also used by B2B accounts, M21-05). */
export const FREE_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'rocketmail.com', 'hotmail.com', 'hotmail.co.uk',
  'outlook.com', 'outlook.in', 'live.com', 'live.in', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com',
  'pm.me', 'zoho.com', 'zohomail.in', 'yandex.com', 'yandex.ru', 'mail.com', 'gmx.com', 'gmx.net', 'rediffmail.com', 'rediff.com',
  'tutanota.com', 'fastmail.com', 'hey.com', 'qq.com', '163.com', '126.com', 'mail.ru', 'inbox.com', 'example.com', 'example.org', 'example.net',
]);

export function emailDomain(email: string | null): string | null {
  if (!email) return null;
  const at = email.lastIndexOf('@');
  return at > 0 ? email.slice(at + 1).toLowerCase() : null;
}

export function isCompanyDomain(domain: string | null): domain is string {
  return !!domain && domain.includes('.') && !FREE_MAIL_DOMAINS.has(domain) && !domain.endsWith('.test') && !domain.endsWith('.local');
}

/** The mailbox behind an address: "+tag" removed; Gmail also ignores dots. */
export function canonicalEmail(email: string | null): string | null {
  if (!email) return null;
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf('@');
  if (at <= 0) return null;
  let local = lower.slice(0, at).replace(/\+.*$/, '');
  let domain = lower.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replaceAll('.', '');
  return local ? `${local}@${domain}` : null;
}

/** A name folded for comparing: accents and punctuation gone, lower case, words sorted. */
export function foldName(name: string | null): string {
  if (!name) return '';
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

/** Jaro-Winkler similarity, 0..1. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  if (!a || !b) return 0;
  const range = Math.max(Math.floor(Math.max(a.length, b.length) / 2) - 1, 0);
  const aMatched = new Array<boolean>(a.length).fill(false);
  const bMatched = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i += 1) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j += 1) {
      if (bMatched[j] || a[i] !== b[j]) continue;
      aMatched[i] = true;
      bMatched[j] = true;
      matches += 1;
      break;
    }
  }
  if (!matches) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k += 1;
    if (a[i] !== b[k]) transpositions += 1;
    k += 1;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < Math.min(4, a.length, b.length) && a[prefix] === b[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** The network part of an IP address: IPv4 /24, IPv6 /48. Null when it is not an address. */
export function ipNetwork(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const text = ip.trim().replace(/^::ffff:/i, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (v4) return v4.slice(1, 5).every((part) => Number(part) <= 255) ? `${v4[1]}.${v4[2]}.${v4[3]}.0/24` : null;
  if (/^[0-9a-f:]+$/i.test(text) && text.includes(':')) {
    const [head = ''] = text.split('::');
    const groups = head.split(':').filter(Boolean);
    while (groups.length < 3) groups.push('0');
    return `${groups.slice(0, 3).map((group) => group.toLowerCase()).join(':')}::/48`;
  }
  return null;
}

const NETWORK_WINDOW_MS = 60 * 60_000;

/** Scores a pair, 0..100, listing every signal that counted with its points. */
export function scorePair(a: MatchProfile, b: MatchProfile): MatchResult {
  const signals: Signal[] = [];
  const add = (code: SignalCode) => signals.push({ code, points: SIGNAL_POINTS[code] });

  const phonesA = new Set([a.phone, a.whatsapp].filter((value): value is string => !!value));
  if ([b.phone, b.whatsapp].some((value) => value && phonesA.has(value))) add('same_phone');

  if (a.email && b.email && a.email.toLowerCase() === b.email.toLowerCase()) add('same_email');
  else if (a.email && b.email && canonicalEmail(a.email) === canonicalEmail(b.email)) add('similar_email');

  const nameA = foldName(a.displayName);
  const nameB = foldName(b.displayName);
  const nameSimilarity = nameA.replaceAll(' ', '').length >= 4 && nameB.replaceAll(' ', '').length >= 4 ? jaroWinkler(nameA, nameB) : 0;
  if (nameSimilarity === 1) add('same_name');
  else if (nameSimilarity >= 0.9) add('similar_name');

  const domain = emailDomain(a.email);
  if (isCompanyDomain(domain) && domain === emailDomain(b.email) && nameSimilarity >= 0.85 && !signals.some((signal) => signal.code === 'same_email' || signal.code === 'similar_email')) {
    add('company_domain_name');
  }

  if (a.city && b.city && foldName(a.city) === foldName(b.city)) add('same_city');

  const devicesA = new Set(a.devices);
  if (b.devices.some((device) => devicesA.has(device))) add('shared_device');

  if (a.networks.some((left) => b.networks.some((right) => left.network === right.network && Math.abs(left.at.getTime() - right.at.getTime()) <= NETWORK_WINDOW_MS))) add('same_network');

  const score = Math.min(MAX_SCORE, signals.reduce((sum, signal) => sum + signal.points, 0));
  return { score, signals };
}

/** A pair in a fixed order (the smaller id first), so each pair is stored once. */
export function orderedPair(left: string, right: string): [string, string] {
  return left < right ? [left, right] : [right, left];
}

export function validThreshold(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= STORE_FLOOR && value <= MAX_SCORE;
}
