// M08-06: ad lead form connections (Meta Lead Ads, Google Ads lead forms, LinkedIn Lead Gen Forms).
// A brand connects a page / ad account once; the platform posts each new lead to
// /v1/public/ad-leads/<connection id> (signed with the platform's own scheme, ad-lead-providers.ts),
// and a backfill job (every 5 minutes, and "Poll now") asks the platform for leads the webhook
// missed. Every lead is taken once per platform lead id (the health log's unique row), mapped to
// lead fields (Settings › Ad lead forms › field mapping, with a preview), tagged with the ad
// (platform, campaign, ad set, ad, form) and the WHIN campaign, its ticked consent questions
// recorded in the consent ledger (source "ad_lead_form", the form id and words as proof), and it
// goes through the one lead intake: dedupe into contacts, the lead inbox (source "Meta ads",
// "Google ads", "LinkedIn ads"), scoring, owner rules, SLA and the auto-reply.
// Mock connections simulate the platform on this computer. Live connections verify real
// signatures but never call a platform: reading a Meta / LinkedIn lead and polling are not built,
// and stay off behind MESSAGING_PROVIDER_LIVE (WD-80).
import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, type LedgerPurpose, normaliseEmail, objectWithOnly, toE164 } from '../contacts/contact-input.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { lastFour, SecretBox } from '../integrations/secret-box.js';
import { AD_LEAD_FIELDS, AD_PLATFORMS, AD_PROVIDERS, AD_SOURCE, type AdLead, type AdLeadField, type AdPlatform, adRefOf, applyMapping, newSecrets, noticesOf, utmOf } from './ad-lead-providers.js';
import { type IntakeConsent, LeadIntakeService } from './lead-intake.service.js';
import { mocksAllowed } from '../../mocks.js';
import { companyActive } from '../platform/site-settings.js';
import { onlyActive } from '../platform/site-settings.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const PURPOSES: LedgerPurpose[] = ['email', 'whatsapp', 'sms', 'calls'];
const PLATFORM_LABEL: Record<AdPlatform, string> = { meta: 'Meta ads', google: 'Google ads', linkedin: 'LinkedIn ads' };
/** Consent questions of the mock platform's sample forms, mapped to purposes by default. */
const DEFAULT_CONSENT_MAP: Record<AdPlatform, Record<string, LedgerPurpose[]>> = {
  meta: { consent_email: ['email'], consent_whatsapp: ['whatsapp'] },
  google: { CONSENT_EMAIL: ['email'] },
  linkedin: { 'consent-1': ['email'] },
};
const POLL_EVERY_MS = 5 * 60_000;
const JOB_EVERY_MS = 60_000;
const background = process.env.NODE_ENV !== 'test' && !process.env.VITEST;
const NAME = /^[A-Za-z0-9_ .:/-]{1,100}$/;

type ConnectionRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name?: string;
  platform: AdPlatform;
  name: string;
  mode: 'mock' | 'live';
  status: 'active' | 'paused' | 'archived';
  account_ref: string;
  secret_sealed: string;
  secret_last4: string;
  verify_token_sealed: string | null;
  mapping: Partial<Record<AdLeadField, string>>;
  consent_map: Record<string, LedgerPurpose[]>;
  campaign_id: string | null;
  campaign_name?: string | null;
  received: number;
  last_lead_at: Date | null;
  last_error: string | null;
  last_error_at: Date | null;
  signature_failures: number;
  last_signature_failure_at: Date | null;
  last_polled_at: Date | null;
  created_by_name: string;
  created_at: Date;
};

type LogRow = { id: string; kind: string; via: string; platform_lead_id: string | null; lead_id: string | null; outcome: string; ad: Record<string, string> | null; consents: number; occurred_at: Date };
export type IngestCounts = { received: number; created: number; updated: number; repeat: number; held: number; errors: number };

export function healthOf(row: Pick<ConnectionRow, 'status' | 'last_lead_at' | 'last_error_at'>): 'paused' | 'error' | 'waiting' | 'healthy' {
  if (row.status === 'paused') return 'paused';
  if (row.last_error_at && (!row.last_lead_at || row.last_error_at > row.last_lead_at)) return 'error';
  return row.last_lead_at ? 'healthy' : 'waiting';
}

@Injectable()
export class AdLeadsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AdLeads');
  private readonly box: SecretBox;
  private timer: NodeJS.Timeout | null = null;
  /** The mock platforms' own lead lists (what "Poll now" finds), per connection. On this computer only. */
  private readonly mockPlatform = new Map<string, AdLead[]>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.box = new SecretBox(config.integrationsKey);
  }

  onModuleInit(): void {
    if (!background) return;
    this.timer = setInterval(() => void this.pollDue().catch((error: Error) => this.logger.warn(`Ad lead backfill failed: ${error.message.split('\n')[0]}`)), JOB_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private context(tenantId: string, id: string, what: 'secret' | 'verify'): string {
    return `${tenantId}/ad-connection/${id}/${what}`;
  }

  private view(row: ConnectionRow) {
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name ?? '' },
      platform: row.platform,
      name: row.name,
      mode: row.mode,
      status: row.status,
      accountRef: row.account_ref,
      secretLast4: row.secret_last4,
      hasVerifyToken: row.verify_token_sealed !== null,
      mapping: row.mapping,
      consentMap: row.consent_map,
      campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
      received: row.received,
      lastLeadAt: row.last_lead_at?.toISOString() ?? null,
      lastError: row.last_error ? { code: row.last_error, at: row.last_error_at?.toISOString() ?? null } : null,
      signatureFailures: { count: row.signature_failures, lastAt: row.last_signature_failure_at?.toISOString() ?? null },
      lastPolledAt: row.last_polled_at?.toISOString() ?? null,
      health: healthOf(row),
      url: `${this.config.apiPublicUrl}/v1/public/ad-leads/${row.id}`,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
    };
  }

  private readonly select = `SELECT a.*, b.name AS brand_name, c.name AS campaign_name FROM leads.ad_connections a JOIN tenant.brands b ON b.id = a.brand_id LEFT JOIN campaigns.campaigns c ON c.id = a.campaign_id`;

  private readMapping(value: unknown): Partial<Record<AdLeadField, string>> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw ApiError.invalidFields([{ field: 'mapping', code: 'field_invalid' }]);
    const out: Partial<Record<AdLeadField, string>> = {};
    for (const [field, name] of Object.entries(value as Record<string, unknown>)) {
      if (name === '' || name === null) continue;
      if (!(AD_LEAD_FIELDS as readonly string[]).includes(field) || typeof name !== 'string' || !NAME.test(name)) throw ApiError.invalidFields([{ field: `mapping.${field}`, code: 'field_invalid' }]);
      out[field as AdLeadField] = name;
    }
    if (!out.email && !out.phone && !out.whatsapp) throw ApiError.invalidFields([{ field: 'mapping.email', code: 'field_required' }]);
    return out;
  }

  private readConsentMap(value: unknown): Record<string, LedgerPurpose[]> {
    if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.keys(value).length > 10) throw ApiError.invalidFields([{ field: 'consentMap', code: 'field_invalid' }]);
    const out: Record<string, LedgerPurpose[]> = {};
    for (const [key, purposes] of Object.entries(value as Record<string, unknown>)) {
      if (!NAME.test(key) || !Array.isArray(purposes) || purposes.some((item) => !PURPOSES.includes(item as LedgerPurpose))) throw ApiError.invalidFields([{ field: `consentMap.${key}`, code: 'field_invalid' }]);
      if (purposes.length) out[key] = [...new Set(purposes as LedgerPurpose[])];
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

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<ConnectionRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<ConnectionRow>(`${this.select} WHERE a.id = $1 AND a.status <> 'archived'${lock ? ' FOR UPDATE OF a' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  // ------------------------------------------------------------ settings

  /** GET /v1/ad-leads/connections: the brands' connections with their health (never a secret). */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<ConnectionRow>(`${this.select} WHERE a.status <> 'archived' ORDER BY a.created_at`);
      return { items: rows.filter((row) => mayUseBrand(company, row.brand_id)).map((row) => this.view(row)), canEdit: can(company, 'company:edit'), platforms: AD_PLATFORMS, fields: AD_LEAD_FIELDS };
    });
  }

  /** GET /v1/ad-leads/connections/:id: the health page (status, last lead, errors, the last 30 log lines). */
  async get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const log = await client.query<LogRow>('SELECT id, kind, via, platform_lead_id, lead_id, outcome, ad, consents, occurred_at FROM leads.ad_lead_log WHERE connection_id = $1 ORDER BY seq DESC LIMIT 30', [id]);
      const errors24h = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM leads.ad_lead_log WHERE connection_id = $1 AND kind = 'error' AND occurred_at > now() - interval '24 hours'`, [id])).rows[0]!.n;
      return {
        ...this.view(row),
        errors24h,
        log: log.rows.map((item) => ({ id: item.id, kind: item.kind, via: item.via, platformLeadId: item.platform_lead_id, leadId: item.lead_id, outcome: item.outcome, ad: item.ad, consents: item.consents, at: item.occurred_at.toISOString() })),
        canEdit: can(company, 'company:edit'),
        canTest: row.mode === 'mock' && mocksAllowed(this.config),
        // The mapping read on the platform's sample lead (fake values), for the mapping screen.
        preview: this.previewOf(row.platform, row.mapping, row.consent_map),
      };
    });
  }

  /**
   * POST /v1/ad-leads/connections { brandId, platform, name, mode?, accountRef?, secret? (live),
   * campaignId?, mapping?, consentMap? }: the webhook secret (and Meta's verify token) shown this once.
   */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'platform', 'name', 'mode', 'accountRef', 'secret', 'campaignId', 'mapping', 'consentMap']);
    const problems: FieldProblem[] = [];
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    if (!(AD_PLATFORMS as readonly unknown[]).includes(input.platform)) problems.push({ field: 'platform', code: 'invalid_choice' });
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_too_long' : 'field_required' });
    const mode = input.mode ?? 'mock';
    if (mode !== 'mock' && mode !== 'live') problems.push({ field: 'mode', code: 'invalid_choice' });
    const accountRef = typeof input.accountRef === 'string' ? input.accountRef.trim() : '';
    if (input.accountRef !== undefined && (typeof input.accountRef !== 'string' || accountRef.length > 80 || (accountRef && !/^[A-Za-z0-9_.:-]+$/.test(accountRef)))) problems.push({ field: 'accountRef', code: 'field_invalid' });
    // A live connection types the platform's own secret (Meta app secret, LinkedIn client secret, the Google key).
    if (mode === 'live' && (typeof input.secret !== 'string' || input.secret.trim().length < 16 || input.secret.length > 200)) problems.push({ field: 'secret', code: 'field_required' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const platform = input.platform as AdPlatform;
    const made = newSecrets(platform);
    const secret = mode === 'live' ? (input.secret as string).trim() : made.secret;
    const verifyToken = made.verifyToken;
    const mapping = input.mapping === undefined ? { ...AD_PROVIDERS[platform].defaultMapping } : this.readMapping(input.mapping);
    const consentMap = input.consentMap === undefined ? (mode === 'mock' ? DEFAULT_CONSENT_MAP[platform] : {}) : this.readConsentMap(input.consentMap);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      if (!(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const campaignId = await this.campaignFor(client, input.campaignId, input.brandId as string);
      const newId = (await client.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
      await client.query(
        `INSERT INTO leads.ad_connections (id, brand_id, platform, name, mode, account_ref, secret_sealed, secret_last4, verify_token_sealed, mapping, consent_map, campaign_id, created_by, created_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          newId,
          input.brandId,
          platform,
          name,
          mode,
          accountRef,
          this.box.seal(secret, this.context(company.tenantId, newId, 'secret')),
          lastFour(secret),
          verifyToken ? this.box.seal(verifyToken, this.context(company.tenantId, newId, 'verify')) : null,
          JSON.stringify(mapping),
          JSON.stringify(consentMap),
          campaignId,
          company.userId,
          company.userName,
        ],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'ad_lead_connection', id: newId, label: name }, after: { platform, mode: mode as string, brandId: input.brandId as string, accountRef: accountRef || null, campaignId, secret: 'set', verifyToken: verifyToken ? 'set' : null } });
      return newId;
    });
    return { ...(await this.get(company, id)), secret: mode === 'mock' ? secret : null, verifyToken };
  }

  /** PUT /v1/ad-leads/connections/:id { name, status, mapping, consentMap, campaignId, accountRef }. */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['name', 'status', 'mapping', 'consentMap', 'campaignId', 'accountRef']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      const name = input.name === undefined ? row.name : typeof input.name === 'string' && input.name.trim() && input.name.trim().length <= 120 ? input.name.trim() : null;
      if (!name) throw ApiError.invalidFields([{ field: 'name', code: 'field_invalid' }]);
      const status = input.status ?? row.status;
      if (!['active', 'paused', 'archived'].includes(status as string)) throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
      const mapping = input.mapping === undefined ? row.mapping : this.readMapping(input.mapping);
      const consentMap = input.consentMap === undefined ? row.consent_map : this.readConsentMap(input.consentMap);
      const campaignId = input.campaignId === undefined ? row.campaign_id : await this.campaignFor(client, input.campaignId, row.brand_id);
      const accountRef = input.accountRef === undefined ? row.account_ref : typeof input.accountRef === 'string' && input.accountRef.length <= 80 && /^[A-Za-z0-9_.:-]*$/.test(input.accountRef.trim()) ? input.accountRef.trim() : null;
      if (accountRef === null) throw ApiError.invalidFields([{ field: 'accountRef', code: 'field_invalid' }]);
      await client.query(`UPDATE leads.ad_connections SET name = $2, status = $3, mapping = $4, consent_map = $5, campaign_id = $6, account_ref = $7, updated_at = now() WHERE id = $1`, [
        id,
        name,
        status,
        JSON.stringify(mapping),
        JSON.stringify(consentMap),
        campaignId,
        accountRef,
      ]);
      await this.audit.record(client, {
        action: status === 'archived' ? 'archive' : 'update',
        record: { type: 'ad_lead_connection', id, label: name },
        before: { name: row.name, status: row.status, mapping: JSON.stringify(row.mapping), consentMap: JSON.stringify(row.consent_map), campaignId: row.campaign_id },
        after: { name, status: status as string, mapping: JSON.stringify(mapping), consentMap: JSON.stringify(consentMap), campaignId },
      });
    });
    if (input.status === 'archived') return { id, status: 'archived' };
    return this.get(company, id);
  }

  /**
   * POST /v1/ad-leads/connections/:id/preview { mapping?, consentMap? }: the mock platform's sample
   * lead read with this mapping (fake values; nothing is saved).
   */
  async preview(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['mapping', 'consentMap']);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    const mapping = input.mapping === undefined ? row.mapping : this.readMapping(input.mapping);
    const consentMap = input.consentMap === undefined ? row.consent_map : this.readConsentMap(input.consentMap);
    return this.previewOf(row.platform, mapping, consentMap);
  }

  private previewOf(platform: AdPlatform, mapping: Partial<Record<AdLeadField, string>>, consentMap: Record<string, LedgerPurpose[]>) {
    const sample = AD_PROVIDERS[platform].sampleLead('a1b2c3', new Date());
    return {
      platformFields: Object.entries(sample.fields).map(([name, example]) => ({ name, example })),
      mapped: applyMapping(sample, mapping),
      consents: sample.consents.map((item) => ({ key: item.key, text: item.text, ticked: item.checked, purposes: consentMap[item.key] ?? [], recorded: item.checked && !!item.text && (consentMap[item.key]?.length ?? 0) > 0 })),
      ad: adRefOf(sample),
    };
  }

  /**
   * POST /v1/ad-leads/connections/:id/test { lostWebhook? } — mock only: the simulated platform makes
   * a sample lead and posts its signed webhook through the same public path a real one uses; with
   * `lostWebhook` the webhook is "lost" and only the backfill ("Poll now") finds the lead.
   */
  async sendTest(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['lostWebhook']);
    const { row, secret } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.row(client, company, id);
      return { row: found, secret: this.box.open(found.secret_sealed, this.context(company.tenantId, id, 'secret')) };
    });
    if (row.mode !== 'mock' || !mocksAllowed(this.config)) throw new ApiError(409, 'ad_leads_mock_only');
    if (row.status !== 'active') throw new ApiError(409, 'lead_source_paused');
    const provider = AD_PROVIDERS[row.platform];
    const lead = provider.sampleLead(randomBytes(3).toString('hex'), now);
    const held = this.mockPlatform.get(id) ?? [];
    held.push(lead);
    this.mockPlatform.set(id, held.slice(-50));
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, { action: 'test', record: { type: 'ad_lead_connection', id, label: row.name }, after: { platformLeadId: lead.platformLeadId, lostWebhook: input.lostWebhook === true } }),
    );
    if (input.lostWebhook === true) return { platformLeadId: lead.platformLeadId, delivered: false, received: 0, created: 0, updated: 0, repeat: 0, held: 0, errors: 0 };
    const request = provider.signedDelivery(lead, secret);
    const result = await this.receive(id, Buffer.from(request.rawBody), request.headers, null, now, 'test');
    return { platformLeadId: lead.platformLeadId, delivered: true, ...result };
  }

  /** POST /v1/ad-leads/connections/:id/poll: the backfill now (leads the webhook missed). */
  async pollNow(company: CompanyContext, id: string, now = new Date()) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    if (row.status !== 'active') throw new ApiError(409, 'lead_source_paused');
    const result = await this.poll(row, now);
    await this.database.inTenant(company.tenantId, (client) => this.audit.record(client, { action: 'sync', record: { type: 'ad_lead_connection', id, label: row.name }, after: { ...result } }));
    return result;
  }

  /** The job: every active connection not polled for 5 minutes. */
  async pollDue(now = new Date()): Promise<number> {
    const due = new Date(now.getTime() - POLL_EVERY_MS);
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ id: string }>('SELECT leads.companies_with_ad_polling($1) AS id', [due])).rows);
    let polled = 0;
    for (const { id: tenantId } of rows) {
      const connections = await this.database.inTenant(tenantId, async (client) => (await client.query<ConnectionRow>(`SELECT * FROM leads.ad_connections WHERE status = 'active' AND (last_polled_at IS NULL OR last_polled_at <= $1)`, [due])).rows);
      for (const connection of connections) {
        await this.poll(connection, now);
        polled += 1;
      }
    }
    return polled;
  }

  private async poll(row: ConnectionRow, now: Date): Promise<IngestCounts> {
    const counts: IngestCounts = { received: 0, created: 0, updated: 0, repeat: 0, held: 0, errors: 0 };
    if (row.mode === 'live') {
      // Reading a platform's lead list is not built: never a call (WD-80); the health page says why.
      const code = process.env.MESSAGING_PROVIDER_LIVE === 'on' ? 'ad_leads_live_not_built' : 'ad_leads_live_off';
      await this.database.inTenant(row.tenant_id, async (client) => {
        await this.logError(client, row.id, 'poll', null, code, now);
        await client.query('UPDATE leads.ad_connections SET last_polled_at = $2 WHERE id = $1', [row.id, now]);
      });
      counts.errors = 1;
      return counts;
    }
    const held = this.mockPlatform.get(row.id) ?? [];
    for (const lead of held) this.add(counts, await this.ingestOne(row, lead, 'poll', now));
    await this.database.inTenant(row.tenant_id, async (client) => {
      await client.query('UPDATE leads.ad_connections SET last_polled_at = $2 WHERE id = $1', [row.id, now]);
      if (counts.created + counts.updated + counts.held > 0) {
        await client.query(`INSERT INTO leads.ad_lead_log (connection_id, kind, via, outcome, occurred_at) VALUES ($1, 'poll', 'poll', 'backfill_found', $2)`, [row.id, now]);
      }
    });
    return counts;
  }

  private add(counts: IngestCounts, outcome: string): void {
    counts.received += 1;
    if (outcome === 'created') counts.created += 1;
    else if (outcome === 'updated') counts.updated += 1;
    else if (outcome === 'repeat') counts.repeat += 1;
    else if (outcome === 'held_erased') counts.held += 1;
    else counts.errors += 1;
  }

  private async logError(client: pg.PoolClient, connectionId: string, via: 'webhook' | 'poll' | 'test', platformLeadId: string | null, code: string, now: Date): Promise<void> {
    await client.query(`INSERT INTO leads.ad_lead_log (connection_id, kind, via, platform_lead_id, outcome, occurred_at) VALUES ($1, 'error', $2, $3, $4, $5)`, [connectionId, via, platformLeadId, code, now]);
    await client.query('UPDATE leads.ad_connections SET last_error = $2, last_error_at = $3 WHERE id = $1', [connectionId, code, now]);
  }

  // ------------------------------------------------------------ the public webhook

  private async publicRow(id: string): Promise<ConnectionRow | null> {
    if (!isUuid(id)) return null;
    return this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.ad_connection_id', $1, true)`, [id]);
      return (await client.query<ConnectionRow>('SELECT * FROM leads.ad_connections WHERE id = $1', [id])).rows[0] ?? null;
    });
  }

  /** GET /v1/public/ad-leads/:id: Meta's verify-token handshake, LinkedIn's challenge. */
  async handshake(id: string, query: Record<string, unknown>): Promise<{ type: 'text' | 'json'; body: string }> {
    const row = await this.publicRow(id);
    if (!row || row.status === 'archived') throw new ApiError(403, 'webhook_signature_invalid');
    let keys;
    try {
      keys = { secret: this.box.open(row.secret_sealed, this.context(row.tenant_id, row.id, 'secret')), verifyToken: row.verify_token_sealed ? this.box.open(row.verify_token_sealed, this.context(row.tenant_id, row.id, 'verify')) : null };
    } catch {
      throw new ApiError(403, 'webhook_signature_invalid');
    }
    const answer = AD_PROVIDERS[row.platform].handshake(query, keys);
    if (!answer) throw new ApiError(403, 'webhook_signature_invalid');
    return answer;
  }

  /** POST /v1/public/ad-leads/:id: the platform's signed lead notification. */
  async receive(id: string, raw: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date(), via: 'webhook' | 'test' = 'webhook'): Promise<IngestCounts> {
    await checkLimits(this.database.pool, [{ key: `ad-leads:ip:${clientIp ?? 'unknown'}`, max: 600, seconds: 10 * 60 }]);
    const row = await this.publicRow(id);
    if (!row || row.status === 'archived') throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, row.tenant_id))) throw ApiError.notFound();
    let secret: string;
    try {
      secret = this.box.open(row.secret_sealed, this.context(row.tenant_id, row.id, 'secret'));
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const rawBody = raw.toString('utf8');
    const check = AD_PROVIDERS[row.platform].verify({ headers, rawBody }, secret);
    if (!check.ok) {
      await checkLimits(this.database.pool, [{ key: `ad-leads:failed:${row.id}`, max: 60, seconds: 10 * 60 }]);
      // CW-3: anyone who knows the address can send this: it is counted, but the connection's health
      // and last error are not changed (only a signed delivery can turn it red).
      await this.database.inTenant(row.tenant_id, (client) => client.query('UPDATE leads.ad_connections SET signature_failures = signature_failures + 1, last_signature_failure_at = $2 WHERE id = $1', [row.id, now]));
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    await checkLimits(this.database.pool, [{ key: `ad-leads:connection:${row.id}`, max: 600, seconds: 10 * 60 }]);
    if (row.status === 'paused') throw new ApiError(409, 'lead_source_paused');
    const notices = noticesOf(row.platform, rawBody, row.mode === 'mock', Object.keys(row.consent_map));
    if (!notices.length) {
      await this.database.inTenant(row.tenant_id, (client) => this.logError(client, row.id, via, null, 'webhook_body_invalid', now));
      throw new ApiError(400, 'webhook_body_invalid');
    }
    const counts: IngestCounts = { received: 0, created: 0, updated: 0, repeat: 0, held: 0, errors: 0 };
    for (const notice of notices) {
      if (!notice.lead) {
        // A live Meta / LinkedIn webhook names the lead only; reading it from the platform is not built (WD-80).
        const code = process.env.MESSAGING_PROVIDER_LIVE === 'on' ? 'ad_leads_live_not_built' : 'ad_leads_live_off';
        await this.database.inTenant(row.tenant_id, (client) => this.logError(client, row.id, via, notice.platformLeadId, code, now));
        counts.received += 1;
        counts.errors += 1;
        continue;
      }
      this.add(counts, await this.ingestOne(row, notice.lead, via, now));
    }
    return counts;
  }

  /** One platform lead, once (the health log's unique row), into the lead intake. Returns the outcome or an error code. */
  private async ingestOne(row: ConnectionRow, lead: AdLead, via: 'webhook' | 'poll' | 'test', now: Date): Promise<string> {
    try {
      return await this.ingestInside(row, lead, via, now);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      await this.database.inTenant(row.tenant_id, (client) => this.logError(client, row.id, via, lead.platformLeadId, error.code.slice(0, 100), now));
      return error.code;
    }
  }

  private async ingestInside(row: ConnectionRow, lead: AdLead, via: 'webhook' | 'poll' | 'test', now: Date): Promise<string> {
    return this.database.inTenant(row.tenant_id, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`ad-lead:${row.id}:${lead.platformLeadId}`]);
      const seen = await client.query('SELECT 1 FROM leads.ad_lead_log WHERE connection_id = $1 AND platform_lead_id = $2 AND kind = $3', [row.id, lead.platformLeadId, 'lead']);
      if (seen.rowCount) return 'repeat';
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const mapped = applyMapping(lead, row.mapping);
      const email = mapped.email ? normaliseEmail(mapped.email) : null;
      const phone = mapped.phone ? toE164(mapped.phone, country) : null;
      const whatsapp = mapped.whatsapp ? toE164(mapped.whatsapp, country) : null;
      if (!email && !phone && !whatsapp) {
        await this.logError(client, row.id, via, lead.platformLeadId, 'ad_lead_no_contact_field', now);
        return 'ad_lead_no_contact_field';
      }
      // Consent: only a question the person ticked, whose words we have, mapped to its purposes (WD-81).
      const consents: IntakeConsent[] = [];
      const recorded = new Set<LedgerPurpose>();
      for (const answer of lead.consents) {
        if (!answer.checked || !answer.text) continue;
        for (const purpose of row.consent_map[answer.key] ?? []) {
          if (recorded.has(purpose)) continue;
          recorded.add(purpose);
          consents.push({ purpose, wording: answer.text.slice(0, 800), noticeVersionId: null });
        }
      }
      const ad = adRefOf(lead);
      const formLabel = lead.ad.formName ?? lead.ad.formId ?? row.name;
      const details = Object.fromEntries((['need', 'budget', 'urgency', 'message'] as const).filter((key) => mapped[key]).map((key) => [key, mapped[key]!.slice(0, key === 'message' ? 1000 : 200)]));
      const result = await this.intake.intake(client, row.tenant_id, {
        brandId: row.brand_id,
        source: AD_SOURCE[row.platform],
        title: `${PLATFORM_LABEL[row.platform]}: ${formLabel}`.slice(0, 200),
        externalRef: `${row.platform}:${lead.platformLeadId}`.slice(0, 200),
        person: {
          email,
          phone,
          whatsapp,
          firstName: mapped.firstName?.slice(0, 80) ?? null,
          lastName: mapped.lastName?.slice(0, 80) ?? null,
          name: mapped.name?.slice(0, 160) ?? null,
          companyName: mapped.company?.slice(0, 160) ?? null,
          city: mapped.city?.slice(0, 80) ?? null,
          language: 'en',
        },
        utm: utmOf(lead),
        consents,
        consentPending: false,
        // Filling in an ad form asks the brand to reply: a service reply, nothing more without a ticked consent.
        noConsentBasis: 'service_reply_only',
        proof: `${PLATFORM_LABEL[row.platform]} lead form ${lead.ad.formId ?? '?'} ("${formLabel}"), lead ${lead.platformLeadId}, connection "${row.name}"`,
        ledgerSource: 'ad_lead_form',
        ip: null,
        userAgent: null,
        event: { type: 'lead_received', channel: null, summary: { via: formLabel.slice(0, 120), source: AD_SOURCE[row.platform] } },
        occurredAt: now,
        details,
        channel: email ? 'email' : whatsapp ? 'whatsapp' : 'sms',
        campaignId: row.campaign_id,
        ad,
      });
      await client.query(`INSERT INTO leads.ad_lead_log (connection_id, kind, via, platform_lead_id, lead_id, outcome, ad, consents, occurred_at) VALUES ($1, 'lead', $2, $3, $4, $5, $6, $7, $8)`, [
        row.id,
        via,
        lead.platformLeadId,
        result.leadId,
        result.status,
        JSON.stringify(ad),
        consents.length,
        now,
      ]);
      await client.query('UPDATE leads.ad_connections SET received = received + 1, last_lead_at = $2 WHERE id = $1', [row.id, now]);
      await this.audit.record(client, { action: 'receive', actor: SYSTEM, record: { type: 'ad_lead_connection', id: row.id, label: row.name }, after: { outcome: result.status, leadId: result.leadId, via, platformLeadId: lead.platformLeadId, consents: consents.length } });
      return result.status;
    });
  }
}
