// M08-02: custom domains for landing pages. A brand connects its own domain or subdomain: we show a
// CNAME (the name points at our pages host) and a TXT record (proves the company owns the name);
// "Check now" looks them up through the DNS resolver interface (M06-01: test names .example / .test
// come from the company's mock DNS zone, tests use a fake resolver, nothing leaves the machine in
// tests); once verified a certificate is asked for through the certificate issuer interface. On this
// computer the issuer is a mock (it "issues" at once); a real ACME issuer is not built: with
// PAGES_ACME_LIVE=on the issuer answers "failed: not built" rather than pretending (KNOWN_GAPS).
import type { DnsRecordSpec } from '../email/providers/types.js';

export const CERT_ISSUER = Symbol('CertificateIssuer');

export type CertificateResult = { status: 'issued' | 'pending' | 'failed'; issuer: string; expiresAt: Date | null; reason: string | null };

export interface CertificateIssuer {
  /** Asks for (or renews) the certificate of a verified domain. */
  request(domain: string, now: Date): Promise<CertificateResult>;
}

/** Local and tests: a certificate "issued" at once, valid for 90 days (like Let's Encrypt). */
export class MockCertificateIssuer implements CertificateIssuer {
  readonly requested: string[] = [];
  async request(domain: string, now: Date): Promise<CertificateResult> {
    this.requested.push(domain);
    return { status: 'issued', issuer: 'mock', expiresAt: new Date(now.getTime() + 90 * 86_400_000), reason: null };
  }
}

/** The live switch without a real ACME client: says so instead of pretending. */
export class UnavailableAcmeIssuer implements CertificateIssuer {
  async request(): Promise<CertificateResult> {
    return { status: 'failed', issuer: 'acme', expiresAt: null, reason: 'ACME certificates are not built yet: connect the domain through the hosting set-up.' };
  }
}

/** Where a custom domain's CNAME must point (PAGES_CNAME_TARGET; a test name by default). */
export function cnameTarget(env: Record<string, string | undefined> = process.env): string {
  const value = (env.PAGES_CNAME_TARGET ?? '').trim().toLowerCase().replace(/\.$/, '');
  return /^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(value) ? value : 'pages.whin-mkt.example';
}

/** The records a custom domain needs: the CNAME to our pages host and the ownership TXT. */
export function domainRecords(domain: string, verifyToken: string, target = cnameTarget()): DnsRecordSpec[] {
  const proof = `whin-site-verify:${verifyToken}`;
  return [
    { kind: 'tracking', type: 'CNAME', name: domain, value: target, required: true, check: { how: 'cname', match: target } },
    { kind: 'verification', type: 'TXT', name: `_whin-verify.${domain}`, value: proof, required: true, check: { how: 'txt_contains', match: proof } },
  ];
}

/** A host as the browser sent it: lower case, no port, no trailing dot. */
export function hostOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const host = value.trim().toLowerCase().replace(/:\d{1,5}$/, '').replace(/\.$/, '');
  return /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) && host.length <= 253 ? host : null;
}
