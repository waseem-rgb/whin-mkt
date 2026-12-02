// M06-01: DNS checks of a sending domain. Lookups go through a DnsResolver:
// - reserved names (.example, .test, .invalid, .localhost; RFC 2606 / 6761) are answered from the
//   company's mock DNS zone (email.mock_dns_records), so every check can be tried on localhost;
// - other names use the real resolver in development, and only for names inside the domain the
//   person typed (never another host); tests always inject a fake resolver (no network).
import { Resolver } from 'node:dns/promises';
import type { DnsRecordSpec } from './providers/types.js';

export interface DnsResolver {
  txt(name: string): Promise<string[]>;
  cname(name: string): Promise<string[]>;
  mx(name: string): Promise<{ exchange: string; priority: number }[]>;
}

export const DNS_RESOLVER = Symbol('DnsResolver');

export const RESERVED_SUFFIXES = ['.example', '.test', '.invalid', '.localhost'];
export const isReservedName = (name: string) => RESERVED_SUFFIXES.some((suffix) => name === suffix.slice(1) || name.endsWith(suffix));

/** A resolver that never answers (NODE_ENV=test default: nothing leaves the machine). */
export class NoNetworkResolver implements DnsResolver {
  async txt(): Promise<string[]> {
    return [];
  }
  async cname(): Promise<string[]> {
    return [];
  }
  async mx(): Promise<{ exchange: string; priority: number }[]> {
    return [];
  }
}

/** Fixed answers by "TYPE name" (tests). */
export class FakeResolver implements DnsResolver {
  constructor(public records: { type: 'TXT' | 'CNAME' | 'MX'; name: string; value: string; priority?: number }[] = []) {}
  private find(type: string, name: string) {
    return this.records.filter((record) => record.type === type && record.name.toLowerCase() === name.toLowerCase());
  }
  async txt(name: string) {
    return this.find('TXT', name).map((record) => record.value);
  }
  async cname(name: string) {
    return this.find('CNAME', name).map((record) => record.value);
  }
  async mx(name: string) {
    return this.find('MX', name).map((record) => ({ exchange: record.value, priority: record.priority ?? 10 }));
  }
}

/** The real resolver (development and production), with a short time-out. */
export class SystemResolver implements DnsResolver {
  private resolver(): Resolver {
    return new Resolver({ timeout: 3000, tries: 2 });
  }
  async txt(name: string) {
    return quiet(async () => (await this.resolver().resolveTxt(name)).map((parts) => parts.join('')));
  }
  async cname(name: string) {
    return quiet(() => this.resolver().resolveCname(name));
  }
  async mx(name: string) {
    return quiet(() => this.resolver().resolveMx(name));
  }
}

/** "No such name" and "no records" are empty answers; other errors too (the record shows missing). */
async function quiet<T>(work: () => Promise<T[]>): Promise<T[]> {
  try {
    return await work();
  } catch {
    return [];
  }
}

export type RecordStatus = 'verified' | 'missing' | 'mismatch';
export type CheckedRecord = DnsRecordSpec & { status: RecordStatus; found: string[] };

const lower = (value: string) => value.trim().toLowerCase().replace(/\.$/, '');

/** Only names inside the typed domain are ever looked up. */
export function insideDomain(name: string, domain: string): boolean {
  const n = lower(name);
  const d = lower(domain);
  return n === d || n.endsWith(`.${d}`);
}

/** Checks each record. A record with nothing published is "missing"; something else is "mismatch". */
export async function checkRecords(domain: string, specs: DnsRecordSpec[], resolver: DnsResolver): Promise<CheckedRecord[]> {
  const out: CheckedRecord[] = [];
  for (const spec of specs) {
    if (!insideDomain(spec.name, domain)) throw new Error('DNS lookup outside the domain');
    let found: string[] = [];
    let ok = false;
    const match = lower(spec.check.match);
    if (spec.check.how === 'cname') {
      found = (await resolver.cname(spec.name)).map(lower);
      ok = found.includes(match);
    } else if (spec.check.how === 'mx') {
      found = (await resolver.mx(spec.name)).map((answer) => lower(answer.exchange));
      ok = found.includes(match);
    } else {
      const all = await resolver.txt(spec.name);
      // Only the relevant TXT records are kept (a domain may have many).
      const relevant =
        spec.kind === 'spf'
          ? all.filter((value) => /^v=spf1/i.test(value.trim()))
          : spec.kind === 'dmarc'
            ? all.filter((value) => /^v=dmarc1/i.test(value.trim()))
            : spec.kind === 'verification'
              ? all.filter((value) => value.includes(':'))
              : all;
      found = relevant.map((value) => value.trim());
      ok =
        spec.check.how === 'txt_starts'
          ? found.some((value) => value.toLowerCase().startsWith(match))
          : found.some((value) => value.toLowerCase().includes(match));
    }
    out.push({ ...spec, status: ok ? 'verified' : found.length ? 'mismatch' : 'missing', found: found.slice(0, 5).map((value) => value.slice(0, 300)) });
  }
  return out;
}

/** Verified when every required record is. */
export function domainVerified(records: CheckedRecord[]): boolean {
  return records.filter((record) => record.required).every((record) => record.status === 'verified');
}

/** A domain name as people type it: lower case, no trailing dot, a real host name. */
export function normaliseDomain(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const domain = value.trim().toLowerCase().replace(/\.$/, '');
  if (domain.length < 4 || domain.length > 253) return null;
  if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return null;
  return domain;
}
