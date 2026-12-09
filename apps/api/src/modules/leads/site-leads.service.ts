// M08-07: lead site connections (directories, B2B marketplaces, property portals). One generic
// connector per brand and site with three ways in:
//  - a signed webhook: POST /v1/public/site-leads/<connection id> with Whinora-Signature (HMAC-
//    SHA256 over "<t>.<raw body>", 5-minute window) — our documented JSON, or a lead notification
//    email forwarded as { type: "email", from, subject, text } by the mail receiver;
//  - email parsing: the site's notification emails forwarded to the connection's own address
//    (on .example here), read by the site's parser; Settings has a "paste an email" box that shows
//    what the parser reads and can take it as a lead;
//  - CSV: the site's export, with the column mapping saved per connection.
// Every enquiry is taken once per connection and enquiry id (the health log's unique row) and goes
// through the one lead intake: dedupe into contacts, the lead inbox with the site as source, the
// listing it was about, scoring, owner rules, SLA and the auto-reply. Consent: only a "Consent"
// line with the site's words, for the channels they name (ledger source "lead_site"); otherwise
// service reply only (or nothing, per connection) — WD-85. Nothing here calls a site (WD-86).
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, normaliseEmail, objectWithOnly, toE164 } from '../contacts/contact-input.js';
import { formatOf, readSheet } from '../contacts/spreadsheet.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { lastFour, SecretBox } from '../integrations/secret-box.js';
import { signWebhookBody, verifyWebhookSignature } from '../integrations/webhook-signature.js';
import { type IntakeConsent, LeadIntakeService } from './lead-intake.service.js';
import { parseSiteEmail, parseSitePayload, parseSiteRow, SITE_CODES, SITE_FIELDS, SITE_METHODS, SITES, type SiteCode, type SiteEmail, type SiteField, type SiteLead, type SiteMethod } from './site-lead-sites.js';
import { mocksAllowed } from '../../mocks.js';
import { companyActive } from '../platform/site-settings.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const MAX_CSV_ROWS = 2000;
const INBOUND_DOMAIN = 'leads.whin-mkt.example';

type ConnectionRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name?: string;
  site: SiteCode;
  name: string;
  method: SiteMethod;
  status: 'active' | 'paused' | 'archived';
  secret_sealed: string;
  secret_last4: string;
  inbound_address: string;
  csv_mapping: Partial<Record<SiteField, string>>;
  default_basis: 'service_reply_only' | 'none';
  campaign_id: string | null;
  campaign_name?: string | null;
  received: number;
  last_lead_at: Date | null;
  last_error: string | null;
  last_error_at: Date | null;
  signature_failures: number;
  last_signature_failure_at: Date | null;
  created_by_name: string;
  created_at: Date;
};
type LogRow = { id: string; kind: 'lead' | 'error'; via: string; enquiry_id: string | null; lead_id: string | null; outcome: string; listing: string | null; consent: boolean; occurred_at: Date };
type Via = 'webhook' | 'email' | 'paste' | 'csv' | 'test';
export type SiteCounts = { received: number; created: number; updated: number; repeat: number; held: number; errors: number };

export function siteHealthOf(row: Pick<ConnectionRow, 'status' | 'last_lead_at' | 'last_error_at'>): 'paused' | 'error' | 'waiting' | 'healthy' {
  if (row.status === 'paused') return 'paused';
  if (row.last_error_at && (!row.last_lead_at || row.last_error_at > row.last_lead_at)) return 'error';
  return row.last_lead_at ? 'healthy' : 'waiting';
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30) || 'brand';

@Injectable()
export class SiteLeadsService {
  private readonly box: SecretBox;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.box = new SecretBox(config.integrationsKey);
  }

  private context(tenantId: string, id: string): string {
    return `${tenantId}/site-connection/${id}`;
  }

  /** The candidate sites (all "to confirm with the owner"), with a sample email each for the paste box. */
  catalogue() {
    return SITE_CODES.map((code) => ({ code, label: SITES[code].label, country: SITES[code].country, kind: SITES[code].kind, source: SITES[code].source, methods: SITE_METHODS, status: 'to_confirm' as const, sample: SITES[code].sample('01') }));
  }

  private view(row: ConnectionRow) {
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name ?? '' },
      site: row.site,
      siteLabel: SITES[row.site]?.label ?? row.site,
      source: SITES[row.site]?.source ?? 'directory',
      name: row.name,
      method: row.method,
      status: row.status,
      secretLast4: row.secret_last4,
      inboundAddress: row.inbound_address,
      csvMapping: row.csv_mapping,
      defaultBasis: row.default_basis,
      campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
      received: row.received,
      lastLeadAt: row.last_lead_at?.toISOString() ?? null,
      lastError: row.last_error ? { code: row.last_error, at: row.last_error_at?.toISOString() ?? null } : null,
      signatureFailures: { count: row.signature_failures, lastAt: row.last_signature_failure_at?.toISOString() ?? null },
      health: siteHealthOf(row),
      url: `${this.config.apiPublicUrl}/v1/public/site-leads/${row.id}`,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
    };
  }

  private readonly select = `SELECT s.*, b.name AS brand_name, c.name AS campaign_name FROM leads.site_connections s JOIN tenant.brands b ON b.id = s.brand_id LEFT JOIN campaigns.campaigns c ON c.id = s.campaign_id`;

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<ConnectionRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<ConnectionRow>(`${this.select} WHERE s.id = $1 AND s.status <> 'archived'${lock ? ' FOR UPDATE OF s' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  private readMapping(value: unknown): Partial<Record<SiteField, string>> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw ApiError.invalidFields([{ field: 'mapping', code: 'field_invalid' }]);
    const out: Partial<Record<SiteField, string>> = {};
    for (const [field, heading] of Object.entries(value as Record<string, unknown>)) {
      if (heading === '' || heading === null) continue;
      if (!(SITE_FIELDS as readonly string[]).includes(field) || typeof heading !== 'string' || heading.length > 120) throw ApiError.invalidFields([{ field: `mapping.${field}`, code: 'field_invalid' }]);
      out[field as SiteField] = heading;
    }
    return out;
  }

  private async campaignFor(client: pg.PoolClient, campaignId: unknown, brandId: string): Promise<string | null> {
    if (campaignId === undefined || campaignId === null || campaignId === '') return null;
    if (!isUuid(campaignId) || !(await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1 AND (brand_id IS NULL OR brand_id = $2)', [campaignId, brandId])).rowCount) {
      throw ApiError.invalidFields([{ field: 'campaignId', code: 'invalid_choice' }]);
    }
    return campaignId;
  }

  // ------------------------------------------------------------ settings

  /** GET /v1/site-leads/connections: the brands' site connections with their health, and the catalogue. */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<ConnectionRow>(`${this.select} WHERE s.status <> 'archived' ORDER BY s.created_at`);
      return { items: rows.filter((row) => mayUseBrand(company, row.brand_id)).map((row) => this.view(row)), canEdit: can(company, 'company:edit'), sites: this.catalogue() };
    });
  }

  /** GET /v1/site-leads/connections/:id: the health page (status, last lead, errors, the last 30 log lines). */
  async get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const log = await client.query<LogRow>('SELECT id, kind, via, enquiry_id, lead_id, outcome, listing, consent, occurred_at FROM leads.site_lead_log WHERE connection_id = $1 ORDER BY seq DESC LIMIT 30', [id]);
      const errors24h = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM leads.site_lead_log WHERE connection_id = $1 AND kind = 'error' AND occurred_at > now() - interval '24 hours'`, [id])).rows[0]!.n;
      return {
        ...this.view(row),
        errors24h,
        log: log.rows.map((item) => ({ id: item.id, kind: item.kind, via: item.via, enquiryId: item.enquiry_id, leadId: item.lead_id, outcome: item.outcome, listing: item.listing, consent: item.consent, at: item.occurred_at.toISOString() })),
        sample: SITES[row.site].sample('01'),
        fields: SITE_FIELDS,
        canEdit: can(company, 'company:edit'),
        canImport: can(company, 'contacts:edit') && can(company, 'company:edit'),
        canTest: mocksAllowed(this.config),
      };
    });
  }

  /** POST /v1/site-leads/connections { brandId, site, name, method, defaultBasis?, campaignId? }: the signing secret shown this once. */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'site', 'name', 'method', 'defaultBasis', 'campaignId']);
    const problems: FieldProblem[] = [];
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    if (!(SITE_CODES as readonly unknown[]).includes(input.site)) problems.push({ field: 'site', code: 'invalid_choice' });
    const method = input.method ?? 'email';
    if (!(SITE_METHODS as readonly unknown[]).includes(method)) problems.push({ field: 'method', code: 'invalid_choice' });
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_too_long' : 'field_required' });
    const basis = input.defaultBasis ?? 'service_reply_only';
    if (basis !== 'service_reply_only' && basis !== 'none') problems.push({ field: 'defaultBasis', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const site = input.site as SiteCode;
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = (await client.query<{ name: string }>(`SELECT name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rows[0];
      if (!brand) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const campaignId = await this.campaignFor(client, input.campaignId, input.brandId as string);
      const newId = (await client.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
      // The brand's forwarding address for this site: <brand>+<site>-<random>@leads.whin-mkt.example.
      const address = `${slug(brand.name)}+${site}-${randomBytes(4).toString('hex')}@${INBOUND_DOMAIN}`;
      await client.query(
        `INSERT INTO leads.site_connections (id, brand_id, site, name, method, secret_sealed, secret_last4, inbound_address, default_basis, campaign_id, created_by, created_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [newId, input.brandId, site, name, method, this.box.seal(secret, this.context(company.tenantId, newId)), lastFour(secret), address, basis, campaignId, company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'site_lead_connection', id: newId, label: name }, after: { site, method: method as string, brandId: input.brandId as string, defaultBasis: basis as string, campaignId, inboundAddress: address, secret: 'set' } });
      return newId;
    });
    return { ...(await this.get(company, id)), secret };
  }

  /** PUT /v1/site-leads/connections/:id { name, status, method, defaultBasis, campaignId, csvMapping }. */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['name', 'status', 'method', 'defaultBasis', 'campaignId', 'csvMapping']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      const name = input.name === undefined ? row.name : typeof input.name === 'string' && input.name.trim() && input.name.trim().length <= 120 ? input.name.trim() : null;
      if (!name) throw ApiError.invalidFields([{ field: 'name', code: 'field_invalid' }]);
      const status = input.status ?? row.status;
      if (!['active', 'paused', 'archived'].includes(status as string)) throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
      const method = input.method ?? row.method;
      if (!(SITE_METHODS as readonly unknown[]).includes(method)) throw ApiError.invalidFields([{ field: 'method', code: 'invalid_choice' }]);
      const basis = input.defaultBasis ?? row.default_basis;
      if (basis !== 'service_reply_only' && basis !== 'none') throw ApiError.invalidFields([{ field: 'defaultBasis', code: 'invalid_choice' }]);
      const campaignId = input.campaignId === undefined ? row.campaign_id : await this.campaignFor(client, input.campaignId, row.brand_id);
      const mapping = input.csvMapping === undefined ? row.csv_mapping : this.readMapping(input.csvMapping);
      await client.query(`UPDATE leads.site_connections SET name = $2, status = $3, method = $4, default_basis = $5, campaign_id = $6, csv_mapping = $7, updated_at = now() WHERE id = $1`, [id, name, status, method, basis, campaignId, JSON.stringify(mapping)]);
      await this.audit.record(client, {
        action: status === 'archived' ? 'archive' : 'update',
        record: { type: 'site_lead_connection', id, label: name },
        before: { name: row.name, status: row.status, method: row.method, defaultBasis: row.default_basis, campaignId: row.campaign_id, csvMapping: JSON.stringify(row.csv_mapping) },
        after: { name, status: status as string, method: method as string, defaultBasis: basis as string, campaignId, csvMapping: JSON.stringify(mapping) },
      });
    });
    if (input.status === 'archived') return { id, status: 'archived' };
    return this.get(company, id);
  }

  /**
   * POST /v1/site-leads/connections/:id/parse { from?, subject?, text, save? }: the "paste an email"
   * box. Shows what the site's parser reads (nothing saved); with `save` (contacts:edit and
   * company:edit) the lead is taken like a forwarded email (once per enquiry id).
   */
  async parse(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['from', 'subject', 'text', 'save']);
    if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 20_000) throw ApiError.invalidFields([{ field: 'text', code: input.text ? 'field_too_long' : 'field_required' }]);
    const email: SiteEmail = { from: typeof input.from === 'string' ? input.from.slice(0, 200) : '', subject: typeof input.subject === 'string' ? input.subject.slice(0, 300) : '', text: input.text };
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    const lead = parseSiteEmail(row.site, email);
    const masked = !can(company, 'contacts:view');
    const preview = lead
      ? {
          enquiryId: lead.enquiryId,
          fields: masked ? Object.fromEntries(Object.entries(lead.fields).map(([key, value]) => [key, ['email', 'phone', 'whatsapp', 'name'].includes(key) ? '•••' : value])) : lead.fields,
          consent: lead.consent,
          basis: lead.consent ? 'consent' : row.default_basis,
        }
      : null;
    if (input.save !== true) return { parsed: preview !== null, preview, outcome: null };
    if (!can(company, 'company:edit') || !can(company, 'contacts:edit')) throw ApiError.forbidden();
    if (row.status !== 'active') throw new ApiError(409, 'lead_source_paused');
    if (!lead) {
      await this.database.inTenant(company.tenantId, (client) => this.logError(client, row.id, 'paste', null, 'site_lead_parse_failed', now));
      throw new ApiError(400, 'site_lead_parse_failed');
    }
    const outcome = await this.ingestOne(row, lead, 'paste', now, company.userName);
    await this.database.inTenant(company.tenantId, (client) => this.audit.record(client, { action: 'import', record: { type: 'site_lead_connection', id: row.id, label: row.name }, after: { via: 'paste', enquiryId: lead.enquiryId, outcome } }));
    return { parsed: true, preview, outcome };
  }

  /**
   * POST /v1/site-leads/connections/:id/test — on this computer: the site's sample notification
   * email (fake values) forwarded through the same signed public address the mail receiver uses.
   */
  async sendTest(company: CompanyContext, id: string, now = new Date()) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    if (!mocksAllowed(this.config)) throw new ApiError(409, 'ad_leads_mock_only');
    const { row, secret } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.row(client, company, id);
      return { row: found, secret: this.box.open(found.secret_sealed, this.context(company.tenantId, id)) };
    });
    if (row.status !== 'active') throw new ApiError(409, 'lead_source_paused');
    const suffix = randomBytes(3).toString('hex');
    const email = SITES[row.site].sample(suffix);
    const body = JSON.stringify({ type: 'email', ...email });
    await this.database.inTenant(company.tenantId, (client) => this.audit.record(client, { action: 'test', record: { type: 'site_lead_connection', id, label: row.name }, after: { site: row.site } }));
    return this.receive(id, Buffer.from(body), { 'whinora-signature': signWebhookBody([secret], body, now) }, null, now, 'test');
  }

  // ------------------------------------------------------------ CSV

  private async sheetOf(body: Record<string, unknown>) {
    if (typeof body.fileName !== 'string' || typeof body.data !== 'string') throw ApiError.invalidFields([{ field: 'data', code: 'field_required' }]);
    const data = Buffer.from(body.data, 'base64');
    if (data.length > 10 * 1024 * 1024) throw new ApiError(413, 'import_file_too_large');
    return readSheet(data, formatOf(data, body.fileName));
  }

  /** POST /v1/site-leads/connections/:id/csv/preview { fileName, data }: headings, the saved (or guessed) mapping, 5 rows. */
  async csvPreview(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'contacts:edit') || !can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['fileName', 'data']);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    const sheet = await this.sheetOf(input);
    const labels = SITES[row.site].labels;
    const suggested: Partial<Record<SiteField, string>> = {};
    for (const field of SITE_FIELDS) {
      const saved = row.csv_mapping[field];
      if (saved && sheet.headings.includes(saved)) {
        suggested[field] = saved;
        continue;
      }
      const names = [field.toLowerCase(), ...(labels[field] ?? [])];
      const heading = sheet.headings.find((item) => names.includes(item.trim().toLowerCase().replace(/[\s_]+/g, ' ')));
      if (heading) suggested[field] = heading;
    }
    return { headings: sheet.headings, rows: sheet.rows.length, sample: sheet.rows.slice(0, 5).map((item) => item.cells), suggested, fields: SITE_FIELDS, maxRows: MAX_CSV_ROWS };
  }

  /** POST /v1/site-leads/connections/:id/csv { fileName, data, mapping }: every row once into the lead intake; the mapping is saved for next time. */
  async csvImport(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    if (!can(company, 'contacts:edit') || !can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['fileName', 'data', 'mapping']);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    if (row.status !== 'active') throw new ApiError(409, 'lead_source_paused');
    const sheet = await this.sheetOf(input);
    if (sheet.rows.length > MAX_CSV_ROWS) throw new ApiError(400, 'import_too_many_rows');
    const mapping = this.readMapping(input.mapping ?? {});
    const columns = new Map<SiteField, number>();
    for (const [field, heading] of Object.entries(mapping) as [SiteField, string][]) {
      const index = sheet.headings.indexOf(heading);
      if (index < 0) throw ApiError.invalidFields([{ field: `mapping.${field}`, code: 'invalid_choice' }]);
      columns.set(field, index);
    }
    if (!columns.has('email') && !columns.has('phone') && !columns.has('whatsapp')) throw ApiError.invalidFields([{ field: 'mapping.email', code: 'field_required' }]);
    const fileName = (input.fileName as string).slice(0, 120);
    const counts: SiteCounts = { received: 0, created: 0, updated: 0, repeat: 0, held: 0, errors: 0 };
    const problems: { row: number; code: string }[] = [];
    for (const item of sheet.rows) {
      const cell = (field: SiteField) => {
        const index = columns.get(field);
        return index === undefined ? undefined : (item.cells[index] ?? '').trim() || undefined;
      };
      const lead = parseSiteRow(row.site, cell, item.row, fileName);
      if (!lead) {
        counts.received += 1;
        counts.errors += 1;
        if (problems.length < 50) problems.push({ row: item.row, code: 'ad_lead_no_contact_field' });
        continue;
      }
      const outcome = await this.ingestOne(row, lead, 'csv', now, company.userName);
      this.add(counts, outcome);
      if (!['created', 'updated', 'repeat', 'held_erased'].includes(outcome) && problems.length < 50) problems.push({ row: item.row, code: outcome });
    }
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query('UPDATE leads.site_connections SET csv_mapping = $2, updated_at = now() WHERE id = $1', [row.id, JSON.stringify(mapping)]);
      await this.audit.record(client, { action: 'import', record: { type: 'site_lead_connection', id: row.id, label: row.name }, after: { via: 'csv', fileName, rows: sheet.rows.length, ...counts, csvMapping: JSON.stringify(mapping) } });
    });
    return { ...counts, rows: sheet.rows.length, problems };
  }

  private add(counts: SiteCounts, outcome: string): void {
    counts.received += 1;
    if (outcome === 'created') counts.created += 1;
    else if (outcome === 'updated') counts.updated += 1;
    else if (outcome === 'repeat') counts.repeat += 1;
    else if (outcome === 'held_erased') counts.held += 1;
    else counts.errors += 1;
  }

  private async logError(client: pg.PoolClient, connectionId: string, via: Via, enquiryId: string | null, code: string, now: Date): Promise<void> {
    await client.query(`INSERT INTO leads.site_lead_log (connection_id, kind, via, enquiry_id, outcome, occurred_at) VALUES ($1, 'error', $2, $3, $4, $5)`, [connectionId, via, enquiryId, code, now]);
    await client.query('UPDATE leads.site_connections SET last_error = $2, last_error_at = $3 WHERE id = $1', [connectionId, code, now]);
  }

  // ------------------------------------------------------------ the public webhook

  /** POST /v1/public/site-leads/:id: a signed enquiry (our JSON) or a forwarded notification email. */
  async receive(id: string, raw: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date(), via: 'webhook' | 'test' = 'webhook'): Promise<SiteCounts & { enquiryId: string | null }> {
    await checkLimits(this.database.pool, [{ key: `site-leads:ip:${clientIp ?? 'unknown'}`, max: 600, seconds: 10 * 60 }]);
    if (!isUuid(id)) throw new ApiError(401, 'webhook_signature_invalid');
    const row = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.site_connection_id', $1, true)`, [id]);
      return (await client.query<ConnectionRow>('SELECT * FROM leads.site_connections WHERE id = $1', [id])).rows[0] ?? null;
    });
    if (!row || row.status === 'archived') throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, row.tenant_id))) throw ApiError.notFound();
    let secret: string;
    try {
      secret = this.box.open(row.secret_sealed, this.context(row.tenant_id, row.id));
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const body = raw.toString('utf8');
    const check = verifyWebhookSignature(headers['whinora-signature'], body, [secret], now);
    if (!check.ok) {
      await checkLimits(this.database.pool, [{ key: `site-leads:failed:${row.id}`, max: 60, seconds: 10 * 60 }]);
      // CW-3: anyone who knows the address can send this: it is counted, but the connection's health
      // and last error are not changed (only a signed delivery can turn it red).
      await this.database.inTenant(row.tenant_id, (client) => client.query('UPDATE leads.site_connections SET signature_failures = signature_failures + 1, last_signature_failure_at = $2 WHERE id = $1', [row.id, now]));
      throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    }
    await checkLimits(this.database.pool, [{ key: `site-leads:connection:${row.id}`, max: 600, seconds: 10 * 60 }]);
    if (row.status === 'paused') throw new ApiError(409, 'lead_source_paused');
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      payload = null;
    }
    const isEmail = !!payload && typeof payload === 'object' && (payload as Record<string, unknown>).type === 'email';
    const logVia: Via = via === 'test' ? 'test' : isEmail ? 'email' : 'webhook';
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      await this.database.inTenant(row.tenant_id, (client) => this.logError(client, row.id, logVia, null, 'webhook_body_invalid', now));
      throw new ApiError(400, 'webhook_body_invalid');
    }
    const lead = parseSitePayload(row.site, payload as Record<string, unknown>);
    if (!lead) {
      await this.database.inTenant(row.tenant_id, (client) => this.logError(client, row.id, logVia, null, 'site_lead_parse_failed', now));
      throw new ApiError(400, 'site_lead_parse_failed');
    }
    const counts: SiteCounts = { received: 0, created: 0, updated: 0, repeat: 0, held: 0, errors: 0 };
    this.add(counts, await this.ingestOne(row, lead, logVia, now, null));
    return { ...counts, enquiryId: lead.enquiryId };
  }

  /** One enquiry, once (the health log's unique row), into the lead intake. Returns the outcome or an error code. */
  private async ingestOne(row: ConnectionRow, lead: SiteLead, via: Via, now: Date, by: string | null): Promise<string> {
    try {
      return await this.ingestInside(row, lead, via, now, by);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      await this.database.inTenant(row.tenant_id, (client) => this.logError(client, row.id, via, lead.enquiryId, error.code.slice(0, 100), now));
      return error.code;
    }
  }

  private async ingestInside(row: ConnectionRow, lead: SiteLead, via: Via, now: Date, by: string | null): Promise<string> {
    const site = SITES[row.site];
    return this.database.inTenant(row.tenant_id, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`site-lead:${row.id}:${lead.enquiryId}`]);
      const seen = await client.query(`SELECT 1 FROM leads.site_lead_log WHERE connection_id = $1 AND enquiry_id = $2 AND kind = 'lead'`, [row.id, lead.enquiryId]);
      if (seen.rowCount) return 'repeat';
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const f = lead.fields;
      const email = f.email ? normaliseEmail(f.email) : null;
      const phone = f.phone ? toE164(f.phone, country) : null;
      const whatsapp = f.whatsapp ? toE164(f.whatsapp, country) : null;
      if (!email && !phone && !whatsapp) {
        await this.logError(client, row.id, via, lead.enquiryId, 'ad_lead_no_contact_field', now);
        return 'ad_lead_no_contact_field';
      }
      // Consent only with the site's own words, for the channels they name (WD-85).
      const consents: IntakeConsent[] = lead.consent ? lead.consent.purposes.map((purpose) => ({ purpose, wording: lead.consent!.wording, noticeVersionId: null })) : [];
      const listing = f.listing ?? null;
      const details = Object.fromEntries((['need', 'budget', 'urgency', 'message'] as const).filter((key) => f[key]).map((key) => [key, f[key]!]));
      if (!details.need && listing) details.need = listing;
      const [first, ...rest] = (f.name ?? '').split(/\s+/).filter(Boolean);
      const result = await this.intake.intake(client, row.tenant_id, {
        brandId: row.brand_id,
        source: site.source,
        title: `${site.label}: ${listing ?? row.name}`.slice(0, 200),
        externalRef: `${row.site}:${lead.enquiryId}`.slice(0, 200),
        person: { email, phone, whatsapp, firstName: first ?? null, lastName: rest.join(' ') || null, name: f.name ?? null, companyName: f.company ?? null, city: f.city?.split(',')[0]?.trim().slice(0, 80) ?? null, language: 'en' },
        utm: { utm_source: row.site, utm_medium: 'directory' },
        consents,
        consentPending: false,
        noConsentBasis: row.default_basis,
        proof: `${site.label} enquiry ${lead.enquiryId}${listing ? ` ("${listing}")` : ''}, connection "${row.name}", by ${via}${by ? ` (${by})` : ''}`,
        ledgerSource: 'lead_site',
        ip: null,
        userAgent: null,
        event: { type: 'lead_received', channel: null, summary: { via: `${site.label}${listing ? `: ${listing}` : ''}`.slice(0, 120), source: site.source } },
        occurredAt: now,
        details,
        channel: email ? 'email' : whatsapp ? 'whatsapp' : 'sms',
        campaignId: row.campaign_id,
        // The site and the listing the enquiry was about (the site's words, not the person's).
        ad: { platform: 'site', kind: 'site', site: row.site, siteName: site.label, enquiryId: lead.enquiryId, ...(listing ? { listing } : {}), connection: row.name },
      });
      await client.query(`INSERT INTO leads.site_lead_log (connection_id, kind, via, enquiry_id, lead_id, outcome, listing, consent, occurred_at) VALUES ($1, 'lead', $2, $3, $4, $5, $6, $7, $8)`, [
        row.id,
        via,
        lead.enquiryId,
        result.leadId,
        result.status,
        listing,
        consents.length > 0,
        now,
      ]);
      await client.query('UPDATE leads.site_connections SET received = received + 1, last_lead_at = $2 WHERE id = $1', [row.id, now]);
      await this.audit.record(client, { action: 'receive', actor: SYSTEM, record: { type: 'site_lead_connection', id: row.id, label: row.name }, after: { outcome: result.status, leadId: result.leadId, via, enquiryId: lead.enquiryId, consents: consents.length } });
      return result.status;
    });
  }
}
