// M08-02: custom domains (Landing pages › Domains). content:view sees them; content:edit adds,
// checks, chooses the home page and removes them. Agency: their brands only. A page is served on a
// domain only when the domain is verified (page-domains.ts).
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { MockZoneResolver } from '../email/channels.service.js';
import { type CheckedRecord, checkRecords, DNS_RESOLVER, type DnsResolver, domainVerified, isReservedName, normaliseDomain } from '../email/dns.js';
import type { CompanyContext } from '../identity/session-context.js';
import { CERT_ISSUER, type CertificateIssuer, cnameTarget, domainRecords, hostOf } from './page-domains.js';
import { PageRenderService } from './page-render.service.js';
import { mocksAllowed } from '../../mocks.js';

type DomainRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  site_id: string;
  domain: string;
  home_page_id: string | null;
  home_page_name: string | null;
  verify_token: string;
  status: 'pending' | 'verified' | 'failed';
  records: CheckedRecord[];
  ssl_status: 'none' | 'pending' | 'issued' | 'failed';
  ssl_issuer: string | null;
  ssl_reason: string | null;
  ssl_expires_at: Date | null;
  last_checked_at: Date | null;
  verified_at: Date | null;
  created_at: Date;
};

export type DomainView = {
  id: string;
  domain: string;
  brand: { id: string; name: string };
  homePage: { id: string; name: string } | null;
  status: DomainRow['status'];
  records: { type: string; name: string; value: string; status: 'verified' | 'missing' | 'mismatch' | 'unchecked'; found: string[] }[];
  ssl: { status: DomainRow['ssl_status']; issuer: string | null; reason: string | null; expiresAt: string | null };
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  url: string;
  /** Local only: the records can be added to the mock DNS zone (test names .example / .test). */
  mockDns: boolean;
};

const SELECT = `SELECT d.id, d.brand_id, b.name AS brand_name, d.site_id, d.domain, d.home_page_id, p.name AS home_page_name, d.verify_token, d.status, d.records,
  d.ssl_status, d.ssl_issuer, d.ssl_reason, d.ssl_expires_at, d.last_checked_at, d.verified_at, d.created_at
  FROM pages.domains d JOIN tenant.brands b ON b.id = d.brand_id LEFT JOIN pages.pages p ON p.id = d.home_page_id`;

@Injectable()
export class PageDomainsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PageRenderService) private readonly renderer: PageRenderService,
    @Inject(DNS_RESOLVER) private readonly resolver: DnsResolver,
    @Inject(CERT_ISSUER) private readonly issuer: CertificateIssuer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private view(row: DomainRow): DomainView {
    const specs = domainRecords(row.domain, row.verify_token, cnameTarget());
    return {
      id: row.id,
      domain: row.domain,
      brand: { id: row.brand_id, name: row.brand_name },
      homePage: row.home_page_id ? { id: row.home_page_id, name: row.home_page_name ?? '' } : null,
      status: row.status,
      records: specs.map((spec) => {
        const checked = row.records.find((record) => record.type === spec.type && record.name === spec.name && record.value === spec.value);
        return { type: spec.type, name: spec.name, value: spec.value, status: checked?.status ?? 'unchecked', found: checked?.found ?? [] };
      }),
      ssl: { status: row.ssl_status, issuer: row.ssl_issuer, reason: row.ssl_reason, expiresAt: row.ssl_expires_at?.toISOString() ?? null },
      lastCheckedAt: row.last_checked_at?.toISOString() ?? null,
      verifiedAt: row.verified_at?.toISOString() ?? null,
      url: `https://${row.domain}/`,
      mockDns: mocksAllowed(this.config) && isReservedName(row.domain),
    };
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<DomainRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<DomainRow>(`${SELECT} WHERE d.id = $1 ${lock ? 'FOR UPDATE OF d' : ''}`, [id]);
    const row = rows[0];
    if (!row || (company.brandIds && !company.brandIds.includes(row.brand_id))) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/pages-domains */
  async list(company: CompanyContext): Promise<{ items: DomainView[]; cnameTarget: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const scope = company.brandIds === null ? 'TRUE' : (params.push(company.brandIds), 'd.brand_id = ANY($1::uuid[])');
      const { rows } = await client.query<DomainRow>(`${SELECT} WHERE ${scope} ORDER BY d.domain`, params);
      return { items: rows.map((row) => this.view(row)), cnameTarget: cnameTarget() };
    });
  }

  async get(company: CompanyContext, id: string): Promise<DomainView> {
    return this.database.inTenant(company.tenantId, async (client) => this.view(await this.row(client, company, id)));
  }

  private async homePage(client: pg.PoolClient, brandId: string, value: unknown): Promise<string | null> {
    if (value === undefined || value === null || value === '') return null;
    if (!isUuid(value)) throw ApiError.invalidFields([{ field: 'homePageId', code: 'invalid_choice' }]);
    const found = await client.query(`SELECT 1 FROM pages.pages WHERE id = $1 AND brand_id = $2 AND status <> 'archived'`, [value, brandId]);
    if (!found.rowCount) throw ApiError.invalidFields([{ field: 'homePageId', code: 'invalid_choice' }]);
    return value;
  }

  /** POST /v1/pages-domains { brandId, domain, homePageId? } */
  async add(company: CompanyContext, body: unknown): Promise<DomainView> {
    const input = objectWithOnly(body, ['brandId', 'domain', 'homePageId']);
    const domain = normaliseDomain(typeof input.domain === 'string' ? input.domain.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') : input.domain);
    const appHost = hostOf(new URL(this.config.webOrigin).host);
    const problems = [];
    if (!domain || domain === appHost || domain === cnameTarget()) problems.push({ field: 'domain', code: 'page_domain_invalid' as const });
    if (!isUuid(input.brandId) || (company.brandIds !== null && !company.brandIds.includes(input.brandId))) problems.push({ field: 'brandId', code: 'invalid_choice' as const });
    if (problems.length) throw ApiError.invalidFields(problems);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await client.query<{ name: string }>(`SELECT name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId]);
      if (!brand.rows[0]) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const home = await this.homePage(client, input.brandId as string, input.homePageId);
      const site = await this.renderer.ensureSite(client, input.brandId as string, brand.rows[0].name);
      // Domains are unique across every company (one company can never take over another's).
      const made = await client.query<{ id: string }>(
        `INSERT INTO pages.domains (brand_id, site_id, domain, home_page_id, verify_token, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (domain) DO NOTHING RETURNING id`,
        [input.brandId, site.id, domain, home, randomBytes(18).toString('base64url'), company.userId, company.userName],
      );
      if (!made.rows[0]) throw new ApiError(409, 'page_domain_taken');
      await this.audit.record(client, { action: 'create', record: { type: 'page_domain', id: made.rows[0].id, label: domain }, after: { domain: domain!, brand: brand.rows[0].name, status: 'pending' } });
      return made.rows[0].id;
    });
    return this.get(company, id);
  }

  /** PUT /v1/pages-domains/:id { homePageId } */
  async update(company: CompanyContext, id: string, body: unknown): Promise<DomainView> {
    const input = objectWithOnly(body, ['homePageId']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      const home = await this.homePage(client, row.brand_id, input.homePageId);
      await client.query('UPDATE pages.domains SET home_page_id = $2, updated_at = now() WHERE id = $1', [row.id, home]);
      await this.audit.record(client, { action: 'update', record: { type: 'page_domain', id: row.id, label: row.domain }, before: { homePage: row.home_page_name ?? '' }, after: { homePage: home ?? '' } });
    });
    return this.get(company, id);
  }

  /** POST /v1/pages-domains/:id/check: "Check now" (DNS), then the certificate once verified. */
  async check(company: CompanyContext, id: string, now = new Date()): Promise<DomainView> {
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    const resolver = isReservedName(row.domain) ? new MockZoneResolver(this.database, company.tenantId) : this.resolver;
    const records = await checkRecords(row.domain, domainRecords(row.domain, row.verify_token, cnameTarget()), resolver);
    const verified = domainVerified(records);
    const status: DomainRow['status'] = verified ? 'verified' : row.status === 'verified' || row.status === 'failed' ? 'failed' : 'pending';
    // A newly verified domain (or one whose certificate failed or ran out) asks for a certificate.
    const needsCert = verified && (row.ssl_status !== 'issued' || !row.ssl_expires_at || row.ssl_expires_at.getTime() - now.getTime() < 30 * 86_400_000);
    const cert = needsCert ? await this.issuer.request(row.domain, now) : null;
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(
        `UPDATE pages.domains SET records = $2, status = $3, last_checked_at = $4, verified_at = CASE WHEN $3 = 'verified' THEN coalesce(verified_at, $4) ELSE verified_at END,
                ssl_status = coalesce($5, CASE WHEN $3 = 'verified' THEN ssl_status ELSE 'none' END), ssl_issuer = coalesce($6, ssl_issuer), ssl_reason = CASE WHEN $5 IS NULL THEN ssl_reason ELSE $7 END,
                ssl_expires_at = CASE WHEN $5 IS NULL THEN ssl_expires_at ELSE $8 END, updated_at = now()
          WHERE id = $1`,
        [row.id, JSON.stringify(records), status, now, cert?.status ?? null, cert?.issuer ?? null, cert?.reason ?? null, cert?.expiresAt ?? null],
      );
      await this.audit.record(client, {
        action: 'check',
        record: { type: 'page_domain', id: row.id, label: row.domain },
        before: { status: row.status, ssl: row.ssl_status },
        after: { status, ssl: cert?.status ?? (verified ? row.ssl_status : 'none'), ...Object.fromEntries(records.map((record) => [`${record.type}:${record.name}`, record.status])) },
      });
    });
    return this.get(company, id);
  }

  /** POST /v1/pages-domains/:id/mock-dns: local only — the records go into the mock DNS zone. */
  async publishMockDns(company: CompanyContext, id: string): Promise<DomainView> {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      if (!isReservedName(row.domain)) throw new ApiError(409, 'page_mock_only');
      for (const spec of domainRecords(row.domain, row.verify_token, cnameTarget())) {
        await client.query(`INSERT INTO email.mock_dns_records (type, name, value) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [spec.type, spec.name.toLowerCase(), spec.value]);
      }
      await this.audit.record(client, { action: 'update', record: { type: 'page_domain', id: row.id, label: row.domain }, after: { mockDns: 'published' } });
    });
    return this.get(company, id);
  }

  /** DELETE /v1/pages-domains/:id: the domain stops serving pages at once. */
  async remove(company: CompanyContext, id: string): Promise<{ removed: true }> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      await client.query('DELETE FROM pages.domains WHERE id = $1', [row.id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'page_domain', id: row.id, label: row.domain }, before: { domain: row.domain, status: row.status, ssl: row.ssl_status } });
    });
    return { removed: true };
  }
}
