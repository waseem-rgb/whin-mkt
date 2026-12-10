// M08-09: the lead sources wired in this wave besides forms (M08-01):
//  - a generic signed webhook per brand, and Zapier / Make (the same webhook plus an API key):
//    POST /v1/public/lead-sources/<id> with `Whinora-Signature` (HMAC-SHA256 over "<t>.<raw body>"
//    with the source's secret, 5-minute window), `Idempotency-Key` (the same key twice makes one
//    lead) and, for Zapier / Make, `X-Api-Key`. The secret is sealed (only its last 4 shown), the
//    API key kept as a keyed hash (only its last 4 shown). A field mapping names which payload
//    field fills which lead field (docs/integrations/lead-webhook.md);
//  - CSV upload (the M01 sheet reader): columns mapped, consent basis per row (consent counts only
//    when the uploader confirms they hold the proof), duplicates folded by the intake;
//  - WhatsApp messages from new people, for brands that switch it on (Conversations, M07-04).
// Landing pages, ad lead forms, directory sites, click-to-WhatsApp, missed calls and website chat
// come in waves 3–5: their source codes are registered (pipeline-rules.ts SOURCES) and they will
// call the same LeadIntakeService.intake.
// Every lead goes through LeadIntakeService (dedupe by email, phone, platform id; source and
// campaign tags; consent basis), then the pipeline hooks (owner, SLA, auto-reply).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { CONTACT_LANGUAGES, type ContactLanguage, isUuid, type LedgerPurpose, normaliseEmail, objectWithOnly, toE164 } from '../contacts/contact-input.js';
import { formatOf, readSheet } from '../contacts/spreadsheet.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { lastFour, SecretBox } from '../integrations/secret-box.js';
import { signWebhookBody, verifyWebhookSignature } from '../integrations/webhook-signature.js';
import { ConversationsService } from '../messaging/conversations.service.js';
import type { AdReferral } from '../messaging/providers/types.js';
import { type IntakeConsent, type IntakeInput, type IntakeResult, LeadIntakeService, type LeadDetails } from './lead-intake.service.js';
import { companyActive } from '../platform/site-settings.js';
import type { ConsentChannel } from './manual-person.js';
import { ProofQueueService } from './proof-queue.service.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
export const SOURCE_KINDS = ['webhook', 'zapier', 'make'] as const;
type SourceKind = (typeof SOURCE_KINDS)[number];
/** The lead fields a payload (or CSV column) can fill. */
export const LEAD_FIELDS = ['name', 'firstName', 'lastName', 'email', 'phone', 'whatsapp', 'city', 'company', 'language', 'need', 'budget', 'urgency', 'message', 'platformId', 'utmSource', 'utmMedium', 'utmCampaign', 'consentBasis'] as const;
type LeadField = (typeof LEAD_FIELDS)[number];
const CONSENT_PURPOSES: LedgerPurpose[] = ['email', 'whatsapp', 'sms', 'calls'];
const MAX_CSV_ROWS = 2000;

const HEADINGS: Partial<Record<LeadField, string[]>> = {
  name: ['name', 'full name', 'contact name', 'الاسم', 'الاسم الكامل', 'नाम', 'पूरा नाम'],
  firstName: ['first name', 'firstname', 'الاسم الأول', 'पहला नाम'],
  lastName: ['last name', 'surname', 'اسم العائلة', 'उपनाम'],
  email: ['email', 'e mail', 'email address', 'البريد الإلكتروني', 'ईमेल'],
  phone: ['phone', 'mobile', 'phone number', 'mobile number', 'الهاتف', 'الجوال', 'फ़ोन', 'फोन', 'मोबाइल'],
  whatsapp: ['whatsapp', 'whatsapp number', 'واتساب', 'व्हाट्सऐप'],
  city: ['city', 'المدينة', 'शहर'],
  company: ['company', 'company name', 'الشركة', 'कंपनी'],
  language: ['language', 'اللغة', 'भाषा'],
  need: ['need', 'requirement', 'interest', 'product', 'الحاجة', 'ज़रूरत', 'जरूरत'],
  budget: ['budget', 'الميزانية', 'बजट'],
  urgency: ['urgency', 'timeline', 'when', 'الاستعجال', 'कब तक'],
  message: ['message', 'notes', 'comment', 'الرسالة', 'संदेश'],
  platformId: ['lead id', 'platform id', 'enquiry id', 'id'],
  utmCampaign: ['campaign', 'utm campaign', 'utm_campaign', 'الحملة', 'अभियान'],
  utmSource: ['utm source', 'utm_source', 'source'],
  utmMedium: ['utm medium', 'utm_medium', 'medium'],
  consentBasis: ['consent basis', 'consent', 'basis', 'الموافقة', 'सहमति'],
};

type SourceRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name?: string;
  kind: SourceKind;
  name: string;
  status: 'active' | 'paused' | 'archived';
  secret_sealed: string;
  secret_last4: string;
  api_key_hash: string | null;
  api_key_last4: string | null;
  mapping: Partial<Record<LeadField, string>>;
  default_basis: 'service_reply_only' | 'none';
  campaign_id: string | null;
  received: number;
  last_received_at: Date | null;
  created_by_name: string;
  created_at: Date;
};

const fold = (text: string) => text.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
const str = (value: unknown, max = 200): string | null => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) || null : null);

/** Reads `a.b.c` from a payload. */
function pick(payload: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), payload);
}

/** M08-08: the ad attribution of a click-to-WhatsApp referral (ids and the ad's own words only). */
export function ctwaAd(referral: AdReferral): Record<string, string> {
  const out: Record<string, string | null> = { platform: 'meta', kind: 'click_to_whatsapp', sourceType: referral.sourceType, adId: referral.sourceId, headline: referral.headline, sourceUrl: referral.sourceUrl, ctwaClid: referral.ctwaClid };
  return Object.fromEntries(Object.entries(out).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''));
}

export function readBasis(value: unknown): 'consent' | 'service_reply_only' | 'none' | null {
  const text = typeof value === 'string' ? fold(value) : '';
  if (['consent', 'yes', 'given', 'opt in', 'opted in', 'نعم', 'موافق', 'हाँ', 'हां', 'सहमत'].includes(text)) return 'consent';
  if (['service reply only', 'service', 'service only', 'reply only'].includes(text)) return 'service_reply_only';
  if (['none', 'no', 'لا', 'नहीं'].includes(text)) return 'none';
  return null;
}

@Injectable()
export class LeadSourcesService implements OnModuleInit {
  private readonly box: SecretBox;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(ConversationsService) private readonly conversations: ConversationsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ProofQueueService) private readonly proofs: ProofQueueService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
  }

  onModuleInit(): void {
    this.conversations.onInbound((client, input) => this.fromWhatsApp(client, input));
  }

  private context(tenantId: string, sourceId: string): string {
    return `${tenantId}/lead-source/${sourceId}`;
  }

  private keyHash(apiKey: string): string {
    return createHmac('sha256', this.config.integrationsKey).update(`lead-source-api-key:${apiKey}`).digest('hex');
  }

  private view(row: SourceRow) {
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name ?? '' },
      kind: row.kind,
      name: row.name,
      status: row.status,
      secretLast4: row.secret_last4,
      apiKeyLast4: row.api_key_last4,
      mapping: row.mapping,
      defaultBasis: row.default_basis,
      campaignId: row.campaign_id,
      received: row.received,
      lastReceivedAt: row.last_received_at?.toISOString() ?? null,
      url: `${this.config.apiPublicUrl}/v1/public/lead-sources/${row.id}`,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
    };
  }

  private readMapping(value: unknown): Partial<Record<LeadField, string>> {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' || Array.isArray(value)) throw ApiError.invalidFields([{ field: 'mapping', code: 'field_invalid' }]);
    const out: Partial<Record<LeadField, string>> = {};
    for (const [field, path] of Object.entries(value as Record<string, unknown>)) {
      if (!(LEAD_FIELDS as readonly string[]).includes(field) || typeof path !== 'string' || !/^[A-Za-z0-9_$-]{1,60}(\.[A-Za-z0-9_$-]{1,60}){0,4}$/.test(path)) throw ApiError.invalidFields([{ field: `mapping.${field}`, code: 'field_invalid' }]);
      out[field as LeadField] = path;
    }
    return out;
  }

  /** GET /v1/lead-sources: the brands' webhook / Zapier / Make sources (never the secret or key). */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<SourceRow>(`SELECT s.*, b.name AS brand_name FROM leads.sources s JOIN tenant.brands b ON b.id = s.brand_id WHERE s.status <> 'archived' ORDER BY s.created_at`);
      return { items: rows.filter((row) => mayUseBrand(company, row.brand_id)).map((row) => this.view(row)), canEdit: can(company, 'company:edit') };
    });
  }

  /** POST /v1/lead-sources { brandId, kind, name, mapping?, defaultBasis?, campaignId? }: the secret (and API key) shown this once. */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'kind', 'name', 'mapping', 'defaultBasis', 'campaignId']);
    const problems: FieldProblem[] = [];
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    if (!(SOURCE_KINDS as readonly unknown[]).includes(input.kind)) problems.push({ field: 'kind', code: 'invalid_choice' });
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_too_long' : 'field_required' });
    const defaultBasis = input.defaultBasis ?? 'service_reply_only';
    if (defaultBasis !== 'service_reply_only' && defaultBasis !== 'none') problems.push({ field: 'defaultBasis', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const mapping = this.readMapping(input.mapping);
    const kind = input.kind as SourceKind;
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const apiKey = kind === 'webhook' ? null : `whlk_${randomBytes(24).toString('base64url')}`;
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      if (!(await client.query('SELECT 1 FROM tenant.brands WHERE id = $1', [input.brandId])).rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      if (input.campaignId !== undefined && input.campaignId !== null && !(isUuid(input.campaignId) && (await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [input.campaignId])).rowCount)) {
        throw ApiError.invalidFields([{ field: 'campaignId', code: 'invalid_choice' }]);
      }
      const made = (await client.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
      const tenantId = company.tenantId;
      await client.query(
        `INSERT INTO leads.sources (id, brand_id, kind, name, secret_sealed, secret_last4, api_key_hash, api_key_last4, mapping, default_basis, campaign_id, created_by, created_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [made, input.brandId, kind, name, this.box.seal(secret, this.context(tenantId, made)), lastFour(secret), apiKey ? this.keyHash(apiKey) : null, apiKey ? lastFour(apiKey) : null, JSON.stringify(mapping), defaultBasis, input.campaignId ?? null, company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'lead_source', id: made, label: name }, after: { kind, brandId: input.brandId as string, defaultBasis: defaultBasis as string, secret: 'set', apiKey: apiKey ? 'set' : null } });
      return made;
    });
    const view = (await this.list(company)).items.find((item) => item.id === id)!;
    return { ...view, secret, apiKey };
  }

  /** PUT /v1/lead-sources/:id { name, mapping, defaultBasis, status, campaignId }. */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['name', 'mapping', 'defaultBasis', 'status', 'campaignId']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const name = input.name === undefined ? row.name : typeof input.name === 'string' && input.name.trim() && input.name.length <= 120 ? input.name.trim() : null;
      if (!name) throw ApiError.invalidFields([{ field: 'name', code: 'field_invalid' }]);
      const status = input.status ?? row.status;
      if (!['active', 'paused', 'archived'].includes(status as string)) throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
      const basis = input.defaultBasis ?? row.default_basis;
      if (basis !== 'service_reply_only' && basis !== 'none') throw ApiError.invalidFields([{ field: 'defaultBasis', code: 'invalid_choice' }]);
      const mapping = input.mapping === undefined ? row.mapping : this.readMapping(input.mapping);
      await client.query(`UPDATE leads.sources SET name = $2, status = $3, default_basis = $4, mapping = $5, updated_at = now() WHERE id = $1`, [id, name, status, basis, JSON.stringify(mapping)]);
      await this.audit.record(client, { action: 'update', record: { type: 'lead_source', id, label: name }, before: { name: row.name, status: row.status, defaultBasis: row.default_basis }, after: { name, status: status as string, defaultBasis: basis as string } });
    });
    return (await this.list(company)).items.find((item) => item.id === id) ?? { id, status: 'archived' };
  }

  /** POST /v1/lead-sources/:id/roll: a new secret (and API key); the old ones stop at once. */
  async roll(company: CompanyContext, id: string) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    let apiKey: string | null = null;
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      apiKey = row.kind === 'webhook' ? null : `whlk_${randomBytes(24).toString('base64url')}`;
      await client.query(`UPDATE leads.sources SET secret_sealed = $2, secret_last4 = $3, api_key_hash = $4, api_key_last4 = $5, updated_at = now() WHERE id = $1`, [
        id,
        this.box.seal(secret, this.context(company.tenantId, id)),
        lastFour(secret),
        apiKey ? this.keyHash(apiKey) : null,
        apiKey ? lastFour(apiKey) : null,
      ]);
      await this.audit.record(client, { action: 'rotate', record: { type: 'lead_source', id, label: row.name }, after: { secret: 'replaced', apiKey: apiKey ? 'replaced' : null } });
    });
    return { secret, apiKey };
  }

  /**
   * POST /v1/lead-sources/:id/test — on this computer: a signed sample lead (a fake .example
   * address) sent through the same public path a real sender uses.
   */
  async sendTest(company: CompanyContext, id: string, now = new Date()) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const { row, secret } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.row(client, company, id);
      return { row: found, secret: this.box.open(found.secret_sealed, this.context(company.tenantId, id)) };
    });
    const suffix = randomBytes(3).toString('hex');
    const payload = { id: `test-${suffix}`, name: `Test Lead ${suffix}`, email: `test.lead.${suffix}@example.com`, need: 'Sofa set for a new flat', budget: '50000', urgency: 'This month', consent: { basis: 'service_reply_only' } };
    const body = JSON.stringify(payload);
    // A test from Zapier / Make proves the signature only: the API key is never kept to send it.
    return this.receive(id, Buffer.from(body), { signature: signWebhookBody([secret], body, now), idempotencyKey: payload.id, apiKey: undefined, clientIp: null, testOf: row.kind === 'webhook' ? undefined : company.tenantId }, now);
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<SourceRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<SourceRow>(`SELECT * FROM leads.sources WHERE id = $1 AND status <> 'archived' FOR UPDATE`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  // ------------------------------------------------------------ the public webhook

  async receive(
    sourceId: string,
    raw: Buffer,
    headers: { signature?: string; idempotencyKey?: string; apiKey?: string; clientIp: string | null; testOf?: string },
    now = new Date(),
  ): Promise<{ status: IntakeResult['status']; leadId: string | null; duplicate: boolean }> {
    await checkLimits(this.database.pool, [{ key: `lead-webhook:ip:${headers.clientIp ?? 'unknown'}`, max: 600, seconds: 10 * 60 }]);
    if (!isUuid(sourceId)) throw new ApiError(401, 'webhook_signature_invalid');
    const source = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.lead_source_id', $1, true)`, [sourceId]);
      return (await client.query<SourceRow>('SELECT * FROM leads.sources WHERE id = $1', [sourceId])).rows[0] ?? null;
    });
    if (!source || source.status === 'archived') throw new ApiError(401, 'webhook_signature_invalid');
    // A company the platform team disabled or deleted takes no leads (as if it were not there).
    if (!(await companyActive(this.database.pool, source.tenant_id))) throw ApiError.notFound();
    let secret: string;
    try {
      secret = this.box.open(source.secret_sealed, this.context(source.tenant_id, source.id));
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const body = raw.toString('utf8');
    const check = verifyWebhookSignature(headers.signature, body, [secret], now);
    if (!check.ok) throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    if (source.kind !== 'webhook' && headers.testOf !== source.tenant_id) {
      const given = Buffer.from(this.keyHash(headers.apiKey ?? ''), 'hex');
      const stored = Buffer.from(source.api_key_hash ?? '', 'hex');
      if (!headers.apiKey || given.length !== stored.length || !timingSafeEqual(given, stored)) throw new ApiError(401, 'lead_source_key_invalid');
    }
    await checkLimits(this.database.pool, [{ key: `lead-webhook:source:${sourceId}`, max: 300, seconds: 10 * 60 }]);
    if (source.status === 'paused') throw new ApiError(409, 'lead_source_paused');
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw new ApiError(400, 'webhook_body_invalid');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ApiError(400, 'webhook_body_invalid');
    const key = str(headers.idempotencyKey, 200) ?? str(payload.id, 200);
    if (!key) throw ApiError.invalidFields([{ field: 'Idempotency-Key', code: 'field_required' }]);
    return this.database.inTenant(source.tenant_id, async (client) => {
      // Two deliveries with the same key wait for each other here; the second sees the first's lead.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`lead-source:${source.id}:${key}`]);
      const seen = await client.query<{ lead_id: string | null; outcome: string }>('SELECT lead_id, outcome FROM leads.source_deliveries WHERE source_id = $1 AND idempotency_key = $2', [source.id, key]);
      if (seen.rows[0]) return { status: 'repeat' as const, leadId: seen.rows[0].lead_id, duplicate: true };
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const field = (name: LeadField) => {
        const path = source.mapping[name] ?? name;
        return pick(payload, path) ?? (name.startsWith('utm') ? pick(payload, `utm.utm_${name.slice(3).toLowerCase()}`) : undefined);
      };
      const consent = (payload.consent && typeof payload.consent === 'object' ? payload.consent : {}) as Record<string, unknown>;
      const basis = readBasis(field('consentBasis') ?? consent.basis) ?? source.default_basis;
      const wording = str(consent.wording, 800);
      const purposes = Array.isArray(consent.purposes) ? (consent.purposes as unknown[]).filter((item): item is LedgerPurpose => CONSENT_PURPOSES.includes(item as LedgerPurpose)) : [];
      // Consent counts only with the words the person agreed to and the channels they covered (WD-69).
      const consents: IntakeConsent[] = basis === 'consent' && wording && purposes.length ? purposes.map((purpose) => ({ purpose, wording, noticeVersionId: null })) : [];
      const input = this.person(field, country);
      if (!input.person.email && !input.person.phone && !input.person.whatsapp) throw ApiError.invalidFields([{ field: 'email', code: 'field_required' }]);
      const result = await this.intake.intake(client, source.tenant_id, {
        brandId: source.brand_id,
        source: source.kind,
        title: source.name,
        externalRef: str(field('platformId'), 200),
        person: input.person,
        utm: input.utm,
        consents,
        consentPending: false,
        noConsentBasis: basis === 'none' ? 'none' : 'service_reply_only',
        proof: `Lead ${source.kind} "${source.name}" delivery ${key}`,
        ledgerSource: 'lead_webhook',
        ip: headers.clientIp,
        userAgent: null,
        event: { type: 'lead_received', channel: null, summary: { via: source.name.slice(0, 120), source: source.kind } },
        occurredAt: now,
        details: input.details,
        channel: input.person.email ? 'email' : input.person.whatsapp ? 'whatsapp' : 'sms',
        campaignId: source.campaign_id,
      });
      // M18-04 (WD-233): consent claimed without the words or channels is held for proof.
      if (basis === 'consent' && !consents.length && result.leadId && result.contactId) {
        await this.proofs.hold(client, { leadId: result.leadId, contactId: result.contactId, brandId: source.brand_id, source: source.kind, channels: purposes as ConsentChannel[], reason: wording ? 'no_channels' : 'no_wording', detail: `${source.name} delivery ${key}` });
      }
      await client.query('INSERT INTO leads.source_deliveries (source_id, idempotency_key, lead_id, outcome) VALUES ($1, $2, $3, $4)', [source.id, key, result.leadId, result.status]);
      await client.query('UPDATE leads.sources SET received = received + 1, last_received_at = $2 WHERE id = $1', [source.id, now]);
      await this.audit.record(client, { action: 'receive', actor: SYSTEM, record: { type: 'lead_source', id: source.id, label: source.name }, after: { outcome: result.status, leadId: result.leadId, consentBasis: consents.length ? 'consent' : basis } });
      return { status: result.status, leadId: result.leadId, duplicate: false };
    });
  }

  /** The person, UTM tags and details from a payload / CSV row (email and phone checked; bad ones dropped). */
  private person(field: (name: LeadField) => unknown, country: string): { person: IntakeInput['person']; utm: Record<string, string>; details: LeadDetails; invalid: string[] } {
    const invalid: string[] = [];
    const emailText = str(field('email'), 254);
    const email = emailText ? normaliseEmail(emailText) : null;
    if (emailText && !email) invalid.push('email');
    const phoneText = str(field('phone'), 40);
    const phone = phoneText ? toE164(phoneText, country) : null;
    if (phoneText && !phone) invalid.push('phone');
    const whatsappText = str(field('whatsapp'), 40);
    const whatsapp = whatsappText ? toE164(whatsappText, country) : null;
    if (whatsappText && !whatsapp) invalid.push('whatsapp');
    const language = str(field('language'), 5)?.toLowerCase().slice(0, 2);
    const utm: Record<string, string> = {};
    for (const [name, key] of [['utmSource', 'utm_source'], ['utmMedium', 'utm_medium'], ['utmCampaign', 'utm_campaign']] as const) {
      const value = str(field(name), 100);
      if (value) utm[key] = value.toLowerCase();
    }
    const details: LeadDetails = {};
    for (const name of ['need', 'budget', 'urgency', 'message'] as const) {
      const value = str(field(name), name === 'message' ? 1000 : 200);
      if (value) details[name] = value;
    }
    return {
      person: {
        email,
        phone,
        whatsapp,
        firstName: str(field('firstName'), 80),
        lastName: str(field('lastName'), 80),
        name: str(field('name'), 160),
        companyName: str(field('company'), 160),
        city: str(field('city'), 80),
        language: (CONTACT_LANGUAGES as readonly string[]).includes(language ?? '') ? (language as ContactLanguage) : 'en',
      },
      utm,
      details,
      invalid,
    };
  }

  // ------------------------------------------------------------ WhatsApp

  /** A WhatsApp message opened a conversation in a brand that takes WhatsApp leads: a lead (service reply only). */
  private async fromWhatsApp(client: pg.PoolClient, input: { brandId: string; channel: 'whatsapp' | 'sms'; phone: string; contactId: string | null; at: Date; conversationId: string; opened: boolean; text: string | null; referral: AdReferral | null }): Promise<void> {
    if (input.channel !== 'whatsapp') return;
    // M08-08: a message from a click-to-WhatsApp ad always creates or updates a lead (any brand, open
    // conversation or not), with the ad it came from (WD-82). Other first messages only where switched on.
    const ad = input.referral ? ctwaAd(input.referral) : null;
    if (!ad && !input.opened) return;
    const brand = await client.query<{ whatsapp_leads: boolean; name: string }>('SELECT whatsapp_leads, name FROM tenant.brands WHERE id = $1', [input.brandId]);
    if (!ad && !brand.rows[0]?.whatsapp_leads) return;
    const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
    const result = await this.intake.intake(client, tenantId, {
      brandId: input.brandId,
      source: ad ? 'click_to_whatsapp' : 'whatsapp',
      title: ad ? `Click-to-WhatsApp: ${ad.headline ?? ad.adId ?? 'ad'}`.slice(0, 200) : 'WhatsApp enquiry',
      externalRef: ad?.ctwaClid ? `ctwa:${ad.ctwaClid}` : null,
      ad,
      utm: ad ? { utm_source: 'facebook', utm_medium: 'click_to_whatsapp' } : {},
      person: { email: null, phone: null, whatsapp: input.phone, firstName: null, lastName: null, name: null, companyName: null, city: null, language: 'en' },
      consents: [],
      consentPending: false,
      // The person wrote to us: we may answer them (a service reply), nothing more (WD-69).
      noConsentBasis: 'service_reply_only',
      proof: ad ? 'WhatsApp message from a click-to-WhatsApp ad' : 'WhatsApp message',
      ledgerSource: 'api',
      ip: null,
      userAgent: null,
      event: { type: 'lead_received', channel: 'whatsapp', summary: { via: ad ? 'Click-to-WhatsApp' : 'WhatsApp', ...(ad?.adId ? { adId: ad.adId } : {}) } },
      occurredAt: input.at,
      details: input.text ? { message: input.text.slice(0, 1000) } : {},
      channel: 'whatsapp',
    });
    if (result.status === 'held_erased') return;
    await client.query('UPDATE messaging.conversations SET contact_id = coalesce(contact_id, $2) WHERE id = $1', [input.conversationId, result.contactId]);
    await client.query(`UPDATE messaging.inbound_messages SET contact_id = $1 WHERE contact_id IS NULL AND brand_id = $2 AND channel = 'whatsapp' AND from_phone = $3`, [result.contactId, input.brandId, input.phone]);
    await client.query('UPDATE pipeline.records SET conversation_id = coalesce(conversation_id, $2) WHERE id = $1', [result.leadId, input.conversationId]);
  }

  // ------------------------------------------------------------ CSV upload

  private async sheetOf(body: Record<string, unknown>) {
    if (typeof body.fileName !== 'string' || typeof body.data !== 'string') throw ApiError.invalidFields([{ field: 'data', code: 'field_required' }]);
    const data = Buffer.from(body.data, 'base64');
    if (data.length > 10 * 1024 * 1024) throw new ApiError(413, 'import_file_too_large');
    return readSheet(data, formatOf(data, body.fileName));
  }

  /** POST /v1/leads/import/preview { brandId, fileName, data }: headings, suggested mapping, 5 rows. */
  async preview(company: CompanyContext, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'fileName', 'data']);
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const sheet = await this.sheetOf(input);
    const suggested: Partial<Record<LeadField, string>> = {};
    for (const heading of sheet.headings) {
      const target = (Object.entries(HEADINGS) as [LeadField, string[]][]).find(([name, aliases]) => !suggested[name] && aliases.some((alias) => fold(alias) === fold(heading)))?.[0];
      if (target) suggested[target] = heading;
    }
    return { headings: sheet.headings, rows: sheet.rows.length, sample: sheet.rows.slice(0, 5).map((row) => row.cells), suggested, fields: LEAD_FIELDS, maxRows: MAX_CSV_ROWS };
  }

  /**
   * POST /v1/leads/import { brandId, fileName, data, mapping, confirmProof, consentPurposes?,
   * defaultBasis?, autoReply?, campaignId? }: every row through the lead intake (source "csv").
   */
  async importCsv(company: CompanyContext, body: unknown, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'fileName', 'data', 'mapping', 'confirmProof', 'consentPurposes', 'defaultBasis', 'autoReply', 'campaignId']);
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const sheet = await this.sheetOf(input);
    if (sheet.rows.length > MAX_CSV_ROWS) throw new ApiError(400, 'import_too_many_rows');
    const mapping = (input.mapping ?? {}) as Record<string, unknown>;
    const columns = new Map<LeadField, number>();
    for (const [name, heading] of Object.entries(mapping)) {
      const index = sheet.headings.indexOf(heading as string);
      if (!(LEAD_FIELDS as readonly string[]).includes(name) || index < 0) throw ApiError.invalidFields([{ field: `mapping.${name}`, code: 'invalid_choice' }]);
      columns.set(name as LeadField, index);
    }
    if (!columns.has('email') && !columns.has('phone') && !columns.has('whatsapp')) throw ApiError.invalidFields([{ field: 'mapping.email', code: 'field_required' }]);
    const purposes = Array.isArray(input.consentPurposes) ? (input.consentPurposes as unknown[]).filter((item): item is LedgerPurpose => CONSENT_PURPOSES.includes(item as LedgerPurpose)) : ['email' as LedgerPurpose];
    const confirmProof = input.confirmProof === true;
    const defaultBasis = input.defaultBasis === 'service_reply_only' ? 'service_reply_only' : 'none';
    const autoReply = input.autoReply === true;
    const fileName = (input.fileName as string).slice(0, 120);
    const counts = { created: 0, updated: 0, repeat: 0, held: 0, invalid: 0, notVisible: 0, consentRecorded: 0, consentNotRecorded: 0 };
    const problems: { row: number; fields: string[] }[] = [];
    await this.database.inTenant(company.tenantId, async (client) => {
      if (input.campaignId !== undefined && input.campaignId !== null && !(isUuid(input.campaignId) && (await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [input.campaignId])).rowCount)) {
        throw ApiError.invalidFields([{ field: 'campaignId', code: 'invalid_choice' }]);
      }
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      for (const row of sheet.rows) {
        const cell = (name: LeadField) => {
          const index = columns.get(name);
          return index === undefined ? undefined : (row.cells[index] ?? '').trim() || undefined;
        };
        const parsed = this.person(cell, country);
        if (parsed.invalid.length || (!parsed.person.email && !parsed.person.phone && !parsed.person.whatsapp)) {
          counts.invalid += 1;
          if (problems.length < 50) problems.push({ row: row.row, fields: parsed.invalid.length ? parsed.invalid : ['email'] });
          continue;
        }
        const basis = readBasis(cell('consentBasis')) ?? defaultBasis;
        // Consent from a file counts only when the uploader confirms they hold the proof (WD-69).
        const consents: IntakeConsent[] =
          basis === 'consent' && confirmProof ? purposes.map((purpose) => ({ purpose, wording: `Consent held by ${company.userName} (confirmed at upload of ${fileName})`, noticeVersionId: null })) : [];
        await client.query('SAVEPOINT lead_row');
        try {
          const result = await this.intake.intake(client, company.tenantId, {
            brandId: input.brandId as string,
            source: 'csv',
            title: `CSV: ${fileName}`.slice(0, 200),
            externalRef: str(cell('platformId'), 200),
            person: parsed.person,
            utm: parsed.utm,
            consents,
            consentPending: false,
            noConsentBasis: basis === 'none' ? 'none' : 'service_reply_only',
            proof: `Lead CSV "${fileName}" row ${row.row}, uploaded by ${company.userName}`,
            ledgerSource: 'import',
            ip: null,
            userAgent: null,
            event: { type: 'lead_received', channel: null, summary: { via: fileName, source: 'csv' } },
            occurredAt: now,
            details: parsed.details,
            channel: parsed.person.email ? 'email' : parsed.person.whatsapp ? 'whatsapp' : 'sms',
            campaignId: (input.campaignId as string | undefined) ?? null,
            // WD-90: an Agency upload never reaches a contact of brands it cannot see.
            visibleBrandIds: company.brandIds,
          });
          await client.query('RELEASE SAVEPOINT lead_row');
          if (result.status === 'not_visible') {
            // Skipped: no brand added, no consent, no lead (the refusal is in the audit log).
            counts.notVisible += 1;
            if (problems.length < 50) problems.push({ row: row.row, fields: ['contact_not_visible'] });
            continue;
          }
          if (basis === 'consent') counts[consents.length ? 'consentRecorded' : 'consentNotRecorded'] += 1;
          // M18-04 (WD-233): consent claimed without the uploader's confirmation is held for proof.
          if (basis === 'consent' && !consents.length && result.leadId && result.contactId) {
            await this.proofs.hold(client, { leadId: result.leadId, contactId: result.contactId, brandId: input.brandId as string, source: 'csv', channels: purposes as ConsentChannel[], reason: 'not_confirmed', detail: `${fileName} row ${row.row}` });
          }
          if (result.status === 'held_erased' || result.status === 'held_unverified') counts.held += 1;
          else counts[result.status] += 1;
          // An uploaded list is not answered automatically unless asked (WD-69).
          if (result.status === 'created' && !autoReply) await client.query('UPDATE pipeline.records SET auto_reply_due_at = NULL WHERE id = $1', [result.leadId]);
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT lead_row');
          if (!(error instanceof ApiError)) throw error;
          counts.invalid += 1;
          if (problems.length < 50) problems.push({ row: row.row, fields: [error.code] });
        }
      }
      await this.audit.record(client, { action: 'import', record: { type: 'lead_import', id: null, label: fileName }, after: { brandId: input.brandId as string, rows: sheet.rows.length, ...counts, confirmProof, autoReply } });
    });
    return { ...counts, rows: sheet.rows.length, problems };
  }
}
