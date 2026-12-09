// M08-08: missed-call numbers. A brand sets up a number at a telephony provider (the mock on this
// computer); the provider posts each missed call, signed, to /v1/public/missed-calls/<number id>.
// Each call is taken once (per provider call id); the caller's number (E.164) goes through the one
// lead intake (source "missed_call"): de-duplicated against contacts by phone, an open lead of the
// brand updated or a new one made, owner rules, SLA and scoring. A missed call allows a service
// reply (or nothing, per number). The optional automatic callback message (SMS or WhatsApp) is the
// lead's auto-reply on that channel: the brand's service template, through MessagingSendService and
// the Compliance guard (consent, DND / NCPR / DNCR, quiet hours); with no basis nothing is sent (WD-83).
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly, toE164 } from '../contacts/contact-input.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { lastFour, SecretBox } from '../integrations/secret-box.js';
import { maskPhone } from '../messaging/messaging-send.service.js';
import { LeadIntakeService } from './lead-intake.service.js';
import { MISSED_CALL_PROVIDER, MISSED_CALL_PROVIDERS, type MissedCallProviderKind } from './missed-call-providers.js';
import { mocksAllowed } from '../../mocks.js';
import { companyActive } from '../platform/site-settings.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const CALLBACKS = ['off', 'sms', 'whatsapp'] as const;
const BASES = ['service_reply_only', 'none'] as const;

type NumberRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name?: string;
  name: string;
  number: string;
  provider: MissedCallProviderKind;
  status: 'active' | 'paused' | 'archived';
  secret_sealed: string;
  secret_last4: string;
  basis: (typeof BASES)[number];
  callback: (typeof CALLBACKS)[number];
  received: number;
  last_call_at: Date | null;
  created_by_name: string;
  created_at: Date;
};

type CallRow = { id: string; number_id: string; call_id: string; from_phone: string | null; lead_id: string | null; outcome: string; called_at: Date; auto_reply: { status?: string; channel?: string } | null; auto_reply_due_at: Date | null };
export type MissedCallCounts = { received: number; created: number; updated: number; repeat: number; held: number; invalid: number };

@Injectable()
export class MissedCallsService {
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
    return `${tenantId}/missed-call-number/${id}`;
  }

  private view(row: NumberRow, calls: CallRow[], seeNumbers: boolean) {
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name ?? '' },
      name: row.name,
      number: row.number,
      provider: row.provider,
      status: row.status,
      basis: row.basis,
      callback: row.callback,
      secretLast4: row.secret_last4,
      received: row.received,
      lastCallAt: row.last_call_at?.toISOString() ?? null,
      url: `${this.config.apiPublicUrl}/v1/public/missed-calls/${row.id}`,
      calls: calls
        .filter((call) => call.number_id === row.id)
        .map((call) => ({
          id: call.id,
          // The caller's number is personal data: masked for people who may not see contacts.
          from: seeNumbers ? call.from_phone : maskPhone(call.from_phone),
          leadId: call.lead_id,
          outcome: call.outcome,
          callback: call.auto_reply?.status ?? (call.auto_reply_due_at ? 'queued' : null),
          at: call.called_at.toISOString(),
        })),
    };
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<NumberRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<NumberRow>(`SELECT n.*, b.name AS brand_name FROM leads.missed_call_numbers n JOIN tenant.brands b ON b.id = n.brand_id WHERE n.id = $1 AND n.status <> 'archived' FOR UPDATE OF n`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/missed-calls/numbers: the brands' numbers and their last 10 calls (callers masked without contacts:view). */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const numbers = (await client.query<NumberRow>(`SELECT n.*, b.name AS brand_name FROM leads.missed_call_numbers n JOIN tenant.brands b ON b.id = n.brand_id WHERE n.status <> 'archived' ORDER BY n.created_at`)).rows.filter((row) =>
        mayUseBrand(company, row.brand_id),
      );
      const calls = (
        await client.query<CallRow>(
          `SELECT * FROM (SELECT m.id, m.number_id, m.call_id, m.from_phone, m.lead_id, m.outcome, m.called_at, r.auto_reply, r.auto_reply_due_at,
                  row_number() OVER (PARTITION BY m.number_id ORDER BY m.received_at DESC) AS n
             FROM leads.missed_calls m LEFT JOIN pipeline.records r ON r.id = m.lead_id WHERE m.number_id = ANY($1::uuid[])) x WHERE n <= 10 ORDER BY called_at DESC`,
          [numbers.map((row) => row.id)],
        )
      ).rows;
      const seeNumbers = can(company, 'contacts:view');
      return { items: numbers.map((row) => this.view(row, calls, seeNumbers)), canEdit: can(company, 'company:edit'), canTest: mocksAllowed(this.config), providers: MISSED_CALL_PROVIDERS };
    });
  }

  private readSettings(input: Record<string, unknown>, problems: FieldProblem[]) {
    if (input.basis !== undefined && !(BASES as readonly unknown[]).includes(input.basis)) problems.push({ field: 'basis', code: 'invalid_choice' });
    if (input.callback !== undefined && !(CALLBACKS as readonly unknown[]).includes(input.callback)) problems.push({ field: 'callback', code: 'invalid_choice' });
    if (input.basis === 'none' && input.callback !== undefined && input.callback !== 'off') problems.push({ field: 'callback', code: 'invalid_choice' });
  }

  /** POST /v1/missed-calls/numbers { brandId, name, number, provider?, basis?, callback? }: the webhook secret shown once. */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'name', 'number', 'provider', 'basis', 'callback']);
    const problems: FieldProblem[] = [];
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_too_long' : 'field_required' });
    const provider = input.provider ?? 'mock';
    if (!(MISSED_CALL_PROVIDERS as readonly unknown[]).includes(provider)) problems.push({ field: 'provider', code: 'invalid_choice' });
    this.readSettings(input, problems);
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const number = typeof input.number === 'string' ? toE164(input.number, country) : null;
      if (!number) problems.push({ field: 'number', code: 'phone_invalid' });
      if (problems.length) throw ApiError.invalidFields(problems);
      if (!(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      if ((await client.query(`SELECT 1 FROM leads.missed_call_numbers WHERE number = $1 AND status <> 'archived'`, [number])).rowCount) throw new ApiError(409, 'missed_call_number_taken');
      const made = (await client.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
      const basis = (input.basis as string | undefined) ?? 'service_reply_only';
      const callback = basis === 'none' ? 'off' : ((input.callback as string | undefined) ?? 'off');
      await client.query(
        `INSERT INTO leads.missed_call_numbers (id, brand_id, name, number, provider, secret_sealed, secret_last4, basis, callback, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [made, input.brandId, name, number, provider, this.box.seal(secret, this.context(company.tenantId, made)), lastFour(secret), basis, callback, company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'missed_call_number', id: made, label: name }, after: { brandId: input.brandId as string, number: number!, provider: provider as string, basis, callback, secret: 'set' } });
      return made;
    });
    const view = (await this.list(company)).items.find((item) => item.id === id)!;
    return { ...view, secret };
  }

  /** PUT /v1/missed-calls/numbers/:id { name, status, basis, callback }. */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['name', 'status', 'basis', 'callback']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const problems: FieldProblem[] = [];
      const name = input.name === undefined ? row.name : typeof input.name === 'string' && input.name.trim() && input.name.trim().length <= 120 ? input.name.trim() : null;
      if (!name) problems.push({ field: 'name', code: 'field_invalid' });
      const status = input.status ?? row.status;
      if (!['active', 'paused', 'archived'].includes(status as string)) problems.push({ field: 'status', code: 'invalid_choice' });
      this.readSettings({ basis: input.basis, callback: input.callback ?? (input.basis === 'none' ? 'off' : undefined) }, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const basis = (input.basis as NumberRow['basis'] | undefined) ?? row.basis;
      // With no basis to contact the caller, there is no automatic callback.
      const callback = basis === 'none' ? 'off' : ((input.callback as NumberRow['callback'] | undefined) ?? row.callback);
      await client.query('UPDATE leads.missed_call_numbers SET name = $2, status = $3, basis = $4, callback = $5, updated_at = now() WHERE id = $1', [id, name, status, basis, callback]);
      await this.audit.record(client, {
        action: status === 'archived' ? 'archive' : 'update',
        record: { type: 'missed_call_number', id, label: name! },
        before: { name: row.name, status: row.status, basis: row.basis, callback: row.callback },
        after: { name: name!, status: status as string, basis, callback },
      });
    });
    return (await this.list(company)).items.find((item) => item.id === id) ?? { id, status: 'archived' };
  }

  /** POST /v1/missed-calls/numbers/:id/test { phone? } — on this computer: the mock provider posts a signed missed call. */
  async sendTest(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    const input = objectWithOnly(body ?? {}, ['phone']);
    const { row, secret, country } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.row(client, company, id);
      const companyCountry = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      return { row: found, secret: this.box.open(found.secret_sealed, this.context(company.tenantId, id)), country: companyCountry };
    });
    if (row.provider !== 'mock') throw new ApiError(409, 'messaging_mock_only');
    const phone = input.phone === undefined ? `+91700${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}` : typeof input.phone === 'string' ? toE164(input.phone, country) : null;
    if (!phone) throw ApiError.invalidFields([{ field: 'phone', code: 'phone_invalid' }]);
    const call = { callId: `mock-call-${randomBytes(6).toString('hex')}`, from: phone, to: row.number, calledAt: now.toISOString() };
    const request = MISSED_CALL_PROVIDER[row.provider].signedCall(call, secret, now);
    await this.database.inTenant(company.tenantId, (client) => this.audit.record(client, { action: 'test', record: { type: 'missed_call_number', id, label: row.name }, after: { callId: call.callId, from: maskPhone(phone) } }));
    return { callId: call.callId, ...(await this.receive(id, Buffer.from(request.rawBody), request.headers, null, now)) };
  }

  // ------------------------------------------------------------ the public webhook

  /** POST /v1/public/missed-calls/:id: the provider's signed missed calls. */
  async receive(id: string, raw: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date()): Promise<MissedCallCounts> {
    await checkLimits(this.database.pool, [{ key: `missed-calls:ip:${clientIp ?? 'unknown'}`, max: 600, seconds: 10 * 60 }]);
    if (!isUuid(id)) throw new ApiError(401, 'webhook_signature_invalid');
    const row = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.missed_call_number_id', $1, true)`, [id]);
      return (await client.query<NumberRow>('SELECT * FROM leads.missed_call_numbers WHERE id = $1', [id])).rows[0] ?? null;
    });
    if (!row || row.status === 'archived') throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, row.tenant_id))) throw ApiError.notFound();
    let secret: string;
    try {
      secret = this.box.open(row.secret_sealed, this.context(row.tenant_id, row.id));
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const provider = MISSED_CALL_PROVIDER[row.provider];
    const rawBody = raw.toString('utf8');
    const check = provider.verify({ headers, rawBody }, secret, now);
    if (!check.ok) throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    await checkLimits(this.database.pool, [{ key: `missed-calls:number:${row.id}`, max: 600, seconds: 10 * 60 }]);
    if (row.status === 'paused') throw new ApiError(409, 'lead_source_paused');
    const calls = provider.parse(rawBody);
    if (!calls.length) throw new ApiError(400, 'webhook_body_invalid');
    const counts: MissedCallCounts = { received: calls.length, created: 0, updated: 0, repeat: 0, held: 0, invalid: 0 };
    for (const call of calls) {
      const outcome = await this.database.inTenant(row.tenant_id, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`missed-call:${row.id}:${call.callId}`]);
        if ((await client.query('SELECT 1 FROM leads.missed_calls WHERE number_id = $1 AND call_id = $2', [row.id, call.callId])).rowCount) return 'repeat' as const;
        const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
        const phone = toE164(call.from, country);
        if (!phone) return 'invalid' as const;
        const calledAt = call.calledAt && !Number.isNaN(new Date(call.calledAt).getTime()) ? new Date(call.calledAt) : now;
        const result = await this.intake.intake(client, row.tenant_id, {
          brandId: row.brand_id,
          source: 'missed_call',
          title: `Missed call: ${row.name}`.slice(0, 200),
          externalRef: null,
          person: { email: null, phone, whatsapp: row.callback === 'whatsapp' ? phone : null, firstName: null, lastName: null, name: null, companyName: null, city: null, language: 'en' },
          utm: {},
          consents: [],
          consentPending: false,
          // The person called us asking for a call back: a service reply (or nothing, per number), never marketing.
          noConsentBasis: row.basis,
          proof: `Missed call to ${row.number}`,
          ledgerSource: 'api',
          ip: null,
          userAgent: null,
          event: { type: 'lead_received', channel: null, summary: { via: row.name.slice(0, 120), source: 'missed_call' } },
          occurredAt: now,
          details: { message: `Missed call to ${row.number} (${row.name})`.slice(0, 1000) },
          channel: row.callback === 'off' ? 'sms' : row.callback,
        });
        // No automatic callback on this number: the new lead's auto-reply is not queued.
        if (result.status === 'created' && row.callback === 'off') await client.query('UPDATE pipeline.records SET auto_reply_due_at = NULL WHERE id = $1', [result.leadId]);
        await client.query('INSERT INTO leads.missed_calls (number_id, call_id, from_phone, lead_id, outcome, called_at, received_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [row.id, call.callId, phone, result.leadId, result.status, calledAt, now]);
        await client.query('UPDATE leads.missed_call_numbers SET received = received + 1, last_call_at = greatest(coalesce(last_call_at, $2), $2) WHERE id = $1', [row.id, calledAt]);
        await this.audit.record(client, { action: 'receive', actor: SYSTEM, record: { type: 'missed_call_number', id: row.id, label: row.name }, after: { outcome: result.status, leadId: result.leadId, from: maskPhone(phone), callback: row.callback } });
        // A trusted source: only held_erased can hold it (the other held kinds are for public forms and Agency uploads).
        return result.status === 'created' || result.status === 'updated' || result.status === 'repeat' ? result.status : ('held' as const);
      });
      counts[outcome] += 1;
    }
    return counts;
  }
}
