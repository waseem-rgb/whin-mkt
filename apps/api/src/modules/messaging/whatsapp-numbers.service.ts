// M07-01: WhatsApp Business numbers. A company connects several numbers, each assigned to one
// brand (one default per brand: its sender). "Connect with Meta" is Meta's embedded signup:
// - live (MESSAGING_PROVIDER_LIVE=on, never in tests): the code from Meta's popup is exchanged for
//   a business token, the number is read from the WhatsApp Business Account and stored;
// - on this computer: a mock signup that walks the same steps (choose the business, the number and
//   its display name, a 6-digit code sent "by SMS" and shown on screen) and creates the number on
//   the mock provider.
// Tokens are sealed (only the last 4 characters are kept readable). The health check (Settings ›
// Channels › WhatsApp) shows per number: token valid, last webhook, quality rating, messaging tier
// and display name review, in plain status words. Webhook account updates (quality, display name)
// change the number (MessagingEventsService → applyAccountUpdate).
import { LiveSendingService } from '../channels/live-sending.service.js';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { objectWithOnly, toE164 } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import { lastFour } from '../integrations/secret-box.js';
import { LIVE_OFF, MESSAGING_DELIVERY, type MessagingDelivery } from './delivery.js';
import { type ConfigRow, MessagingChannelsService } from './messaging-channels.service.js';
import { metaCloudAdapter } from './providers/meta-cloud.js';
import type { AccountUpdate, MessagingLimit, NameStatus, QualityRating } from './providers/types.js';

export type NumberRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  config_id: string | null;
  mode: 'mock' | 'live';
  business_name: string;
  waba_id: string;
  phone_number_id: string;
  display_phone: string;
  display_name: string;
  display_name_status: NameStatus;
  display_name_reason: string | null;
  quality_rating: QualityRating;
  messaging_limit: MessagingLimit;
  status: 'connected' | 'disconnected';
  is_default: boolean;
  token_encrypted: string | null;
  token_last4: string | null;
  token_valid: boolean | null;
  health_reason: string | null;
  last_checked_at: Date | null;
  last_webhook_at: Date | null;
  sample: boolean;
  created_at: Date;
  updated_at: Date;
};

/** Health in the handbook's status words: Healthy / Needs attention / Not working. */
export type HealthState = 'healthy' | 'attention' | 'failing';
export type HealthIssue =
  | 'disconnected'
  | 'token_invalid'
  | 'quality_low'
  | 'name_declined'
  | 'quality_medium'
  | 'quality_unknown'
  | 'name_in_review'
  | 'never_checked'
  | 'no_webhook'
  | 'webhook_quiet';

/** No webhook for this long (while connected): "Needs attention". */
export const WEBHOOK_QUIET_DAYS = 7;
const FAILING: readonly HealthIssue[] = ['disconnected', 'token_invalid', 'quality_low', 'name_declined'];
const SIGNUP_MINUTES = 15;
const NUMBER_SELECT = `SELECT n.*, b.name AS brand_name FROM messaging.whatsapp_numbers n JOIN tenant.brands b ON b.id = n.brand_id`;

export function healthOf(row: Pick<NumberRow, 'status' | 'token_valid' | 'quality_rating' | 'display_name_status' | 'last_checked_at' | 'last_webhook_at'>, now: Date): { state: HealthState; issues: HealthIssue[] } {
  const issues: HealthIssue[] = [];
  if (row.status === 'disconnected') return { state: 'failing', issues: ['disconnected'] };
  if (row.token_valid === false) issues.push('token_invalid');
  if (row.quality_rating === 'RED') issues.push('quality_low');
  if (row.display_name_status === 'declined') issues.push('name_declined');
  if (row.quality_rating === 'YELLOW') issues.push('quality_medium');
  if (row.quality_rating === 'UNKNOWN') issues.push('quality_unknown');
  if (row.display_name_status === 'pending_review') issues.push('name_in_review');
  if (!row.last_checked_at) issues.push('never_checked');
  if (!row.last_webhook_at) issues.push('no_webhook');
  else if (now.getTime() - row.last_webhook_at.getTime() > WEBHOOK_QUIET_DAYS * 86_400_000) issues.push('webhook_quiet');
  const state: HealthState = issues.some((issue) => FAILING.includes(issue)) ? 'failing' : issues.length ? 'attention' : 'healthy';
  return { state, issues };
}

export type NumberView = ReturnType<WhatsAppNumbersService['view']>;
const hashCode = (signupId: string, code: string) => createHash('sha256').update(`${signupId}:${code}`).digest('hex');

@Injectable()
export class WhatsAppNumbersService {
  private readonly logger = new Logger('WhatsAppNumbers');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
    @Inject(MESSAGING_DELIVERY) private readonly delivery: MessagingDelivery,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
  ) {}

  private tokenContext(tenantId: string, numberId: string) {
    return `${tenantId}/messaging/whatsapp-number/${numberId}/token`;
  }

  view(row: NumberRow & { brand_name: string }, now = new Date()) {
    const health = healthOf(row, now);
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name },
      mode: row.mode,
      businessName: row.business_name,
      wabaId: row.waba_id,
      phoneNumberId: row.phone_number_id,
      displayPhone: row.display_phone,
      displayName: row.display_name,
      displayNameStatus: row.display_name_status,
      displayNameReason: row.display_name_reason,
      quality: row.quality_rating,
      messagingLimit: row.messaging_limit,
      status: row.status,
      isDefault: row.is_default,
      tokenLast4: row.token_last4,
      health: {
        state: health.state,
        issues: health.issues,
        token: row.token_valid === null ? 'unknown' : row.token_valid ? 'valid' : 'invalid',
        reason: row.health_reason,
        lastCheckedAt: row.last_checked_at?.toISOString() ?? null,
        lastWebhookAt: row.last_webhook_at?.toISOString() ?? null,
      },
      sample: row.sample,
      connectedAt: row.created_at.toISOString(),
    };
  }

  /** GET /v1/messaging/whatsapp/numbers: every number of the brands this person may see. */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<NumberRow & { brand_name: string }>(
        `${NUMBER_SELECT} WHERE ($1::uuid[] IS NULL OR n.brand_id = ANY($1::uuid[])) ORDER BY lower(b.name), n.status, n.is_default DESC, n.created_at`,
        [company.brandIds],
      );
      return { items: rows.map((row) => this.view(row)), liveSignup: this.delivery.liveAllowed() && Boolean(process.env.META_APP_ID) };
    });
  }

  async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<NumberRow & { brand_name: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw ApiError.notFound();
    const { rows } = await client.query<NumberRow & { brand_name: string }>(`${NUMBER_SELECT} WHERE n.id = $1${lock ? ' FOR UPDATE OF n' : ''}`, [id]);
    const row = rows[0];
    if (!row || (company.brandIds && !company.brandIds.includes(row.brand_id))) throw ApiError.notFound();
    return row;
  }

  /** The brand's default connected number (its sender and the WhatsApp Business Account its templates go to). */
  async defaultFor(client: pg.PoolClient, brandId: string): Promise<NumberRow | null> {
    const { rows } = await client.query<NumberRow>(
      `SELECT * FROM messaging.whatsapp_numbers WHERE brand_id = $1 AND status = 'connected' ORDER BY is_default DESC, created_at LIMIT 1`,
      [brandId],
    );
    return rows[0] ?? null;
  }

  openToken(row: Pick<NumberRow, 'token_encrypted' | 'tenant_id' | 'id'>): string | null {
    if (!row.token_encrypted) return null;
    return this.channels.box.open(row.token_encrypted, this.tokenContext(row.tenant_id, row.id));
  }

  // ------------------------------------------------------------ the mock embedded signup

  /**
   * POST /v1/messaging/whatsapp/signup { brandId, businessName, phone, displayName }: step 1–2 of
   * the signup (the business, the number and its display name). A 6-digit code goes to the number
   * — on this computer it is shown on screen ("devCode"); nothing is sent.
   */
  async startSignup(company: CompanyContext, body: unknown, defaultCountry: string, showCode: boolean) {
    const input = objectWithOnly(body, ['brandId', 'businessName', 'phone', 'displayName']);
    const problems: FieldProblem[] = [];
    const text = (value: unknown, field: string, max: number) => {
      const out = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
      if (!out) problems.push({ field, code: 'field_required' });
      else if (out.length > max) problems.push({ field, code: 'field_too_long' });
      return out;
    };
    const businessName = text(input.businessName, 'businessName', 120);
    const displayName = text(input.displayName, 'displayName', 120);
    const phone = typeof input.phone === 'string' && input.phone.trim() ? toE164(input.phone, defaultCountry) : null;
    if (!phone) problems.push({ field: 'phone', code: typeof input.phone === 'string' && input.phone.trim() ? 'phone_invalid' : 'field_required' });
    if (typeof input.brandId !== 'string') problems.push({ field: 'brandId', code: 'field_required' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const signupId = randomUUID();
    const expiresAt = new Date(Date.now() + SIGNUP_MINUTES * 60_000);
    await this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, input.brandId as string);
      const taken = await client.query(`SELECT 1 FROM messaging.whatsapp_numbers WHERE display_phone = $1 AND status = 'connected'`, [phone]);
      if (taken.rowCount) throw new ApiError(409, 'whatsapp_number_taken');
      await client.query(
        `INSERT INTO messaging.whatsapp_signups (id, brand_id, mode, business_name, display_phone, display_name, code_hash, expires_at, created_by) VALUES ($1, $2, 'mock', $3, $4, $5, $6, $7, $8)`,
        [signupId, input.brandId, businessName, phone, displayName, hashCode(signupId, code), expiresAt, company.userId],
      );
    });
    return { signupId, phone, expiresAt: expiresAt.toISOString(), ...(showCode ? { devCode: code } : {}) };
  }

  /** POST /v1/messaging/whatsapp/signup/:id/verify { code }: step 3 — the code; the number is connected (mock). */
  async verifySignup(company: CompanyContext, signupId: string, body: unknown) {
    const input = objectWithOnly(body, ['code']);
    const code = typeof input.code === 'string' ? input.code.replace(/\s/g, '') : '';
    if (!/^\d{6}$/.test(code)) throw ApiError.invalidFields([{ field: 'code', code: 'field_invalid' }]);
    if (!/^[0-9a-f-]{36}$/i.test(signupId)) throw ApiError.notFound();
    // The code check commits on its own (a wrong code uses a try even though the request fails).
    const signup = await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; brand_id: string; business_name: string; display_phone: string; display_name: string; code_hash: string; tries_left: number; expires_at: Date; completed_number_id: string | null; created_by: string | null }>(
        'SELECT * FROM messaging.whatsapp_signups WHERE id = $1 FOR UPDATE',
        [signupId],
      );
      const row = rows[0];
      if (!row || row.created_by !== company.userId || (company.brandIds && !company.brandIds.includes(row.brand_id))) throw ApiError.notFound();
      if (row.completed_number_id || row.tries_left <= 0 || row.expires_at.getTime() < Date.now()) return { row, ok: false as const, expired: true };
      const expected = Buffer.from(row.code_hash, 'hex');
      const given = Buffer.from(hashCode(row.id, code), 'hex');
      const ok = expected.length === given.length && timingSafeEqual(expected, given);
      if (!ok) await client.query('UPDATE messaging.whatsapp_signups SET tries_left = tries_left - 1 WHERE id = $1', [row.id]);
      return { row, ok, expired: false };
    });
    if (signup.expired) throw new ApiError(409, 'whatsapp_signup_expired');
    if (!signup.ok) throw new ApiError(422, 'whatsapp_signup_code_invalid', [{ field: 'code', code: 'field_invalid' }]);
    const config = await this.ensureConfig(company, signup.row.brand_id);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.channels.brand(client, company, signup.row.brand_id);
      const first = !(await this.defaultFor(client, brand.id));
      const numberId = randomUUID();
      const token = `mock_${randomBytes(18).toString('base64url')}`;
      try {
        await client.query(
          `INSERT INTO messaging.whatsapp_numbers (id, brand_id, config_id, mode, business_name, waba_id, phone_number_id, display_phone, display_name, display_name_status,
                                                  quality_rating, messaging_limit, is_default, token_encrypted, token_last4, token_valid, last_checked_at, created_by, updated_by)
           VALUES ($1, $2, $3, 'mock', $4, $5, $6, $7, $8, 'pending_review', 'GREEN', 'TIER_250', $9, $10, $11, true, now(), $12, $12)`,
          [
            numberId,
            brand.id,
            config.id,
            signup.row.business_name,
            `mock-waba-${numberId.slice(0, 8)}`,
            `mock-pn-${numberId.slice(0, 8)}`,
            signup.row.display_phone,
            signup.row.display_name,
            first,
            this.channels.box.seal(token, this.tokenContext(company.tenantId, numberId)),
            lastFour(token),
            company.userId,
          ],
        );
      } catch (error) {
        if ((error as { code?: string }).code === '23505') throw new ApiError(409, 'whatsapp_number_taken');
        throw error;
      }
      await client.query('UPDATE messaging.whatsapp_signups SET completed_number_id = $2 WHERE id = $1', [signup.row.id, numberId]);
      if (first) await this.setSender(client, brand.id, signup.row.display_phone);
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'whatsapp_number', id: numberId, label: `${brand.name} · ${signup.row.display_phone}` },
        after: { mode: 'mock', businessName: signup.row.business_name, displayPhone: signup.row.display_phone, displayName: signup.row.display_name, default: first, tokenEnding: lastFour(token) },
      });
      return numberId;
    });
    return this.one(company, id);
  }

  /**
   * POST /v1/messaging/whatsapp/signup/live { brandId, code, wabaId, phoneNumberId }: the live
   * embedded signup's last step. Only with MESSAGING_PROVIDER_LIVE=on and Meta app keys set
   * (META_APP_ID, META_APP_SECRET); never in tests. Built from Meta's documents, not yet tried
   * against a real account (KNOWN_GAPS).
   */
  async liveSignup(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['brandId', 'code', 'wabaId', 'phoneNumberId']);
    const appId = process.env.META_APP_ID ?? '';
    const appSecret = process.env.META_APP_SECRET ?? '';
    if (!this.delivery.liveAllowed() || !appId || !appSecret) throw new ApiError(409, 'messaging_live_off');
    // M20-01: no live provider is called while the company's Live sending switch is off.
    if (!(await this.live.allowed(company.tenantId))) throw new ApiError(409, 'live_sending_off');
    const problems: FieldProblem[] = [];
    for (const field of ['code', 'wabaId', 'phoneNumberId'] as const) if (typeof input[field] !== 'string' || !/^[A-Za-z0-9_#-]{1,600}$/.test(input[field] as string)) problems.push({ field, code: 'field_required' });
    if (typeof input.brandId !== 'string') problems.push({ field: 'brandId', code: 'field_required' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const brand = await this.database.inTenant(company.tenantId, (client) => this.channels.brand(client, company, input.brandId as string));
    const exchanged = await this.delivery.live(metaCloudAdapter.buildTokenExchange({ code: input.code as string, appId, appSecret }));
    const token = exchanged === LIVE_OFF ? null : metaCloudAdapter.parseTokenExchange(exchanged);
    if (!token) throw new ApiError(502, 'whatsapp_meta_unreachable');
    const credentials = { settings: { wabaId: input.wabaId as string, phoneNumberId: input.phoneNumberId as string }, secrets: { accessToken: token } };
    const listed = await this.delivery.live(metaCloudAdapter.buildPhoneNumbers(credentials));
    const number = listed === LIVE_OFF ? undefined : metaCloudAdapter.parsePhoneNumbers(listed).find((item) => item.phoneNumberId === input.phoneNumberId);
    if (!number?.displayPhone) throw new ApiError(502, 'whatsapp_meta_unreachable');
    // The brand's WhatsApp provider becomes Meta Cloud API (live) with this number and token.
    await this.channels.saveProvider(company, brand.id, 'whatsapp', 'primary', {
      provider: 'meta_cloud',
      mode: 'live',
      settings: { wabaId: input.wabaId as string, phoneNumberId: input.phoneNumberId as string },
      secrets: { accessToken: token, appSecret, verifyToken: randomBytes(18).toString('base64url') },
    });
    const config = await this.database.inTenant(company.tenantId, async (client) => (await this.channels.configs(client, brand.id, 'whatsapp')).primary!);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const first = !(await this.defaultFor(client, brand.id));
      const numberId = randomUUID();
      await client.query(
        `INSERT INTO messaging.whatsapp_numbers (id, brand_id, config_id, mode, business_name, waba_id, phone_number_id, display_phone, display_name, display_name_status,
                                                quality_rating, messaging_limit, is_default, token_encrypted, token_last4, token_valid, last_checked_at, created_by, updated_by)
         VALUES ($1, $2, $3, 'live', '', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, true, now(), $14, $14)`,
        [numberId, brand.id, config.id, input.wabaId, input.phoneNumberId, number.displayPhone, number.displayName ?? number.displayPhone, number.nameStatus, number.quality, number.limit ?? 'TIER_250', first, this.channels.box.seal(token, this.tokenContext(company.tenantId, numberId)), lastFour(token), company.userId],
      );
      if (first) await this.setSender(client, brand.id, number.displayPhone!);
      await this.audit.record(client, { action: 'create', record: { type: 'whatsapp_number', id: numberId, label: `${brand.name} · ${number.displayPhone}` }, after: { mode: 'live', wabaId: input.wabaId as string, displayPhone: number.displayPhone, default: first, tokenEnding: lastFour(token) } });
      return numberId;
    });
    return this.one(company, id);
  }

  /** The brand's WhatsApp provider set-up; a mock one is made when there is none yet. */
  private async ensureConfig(company: CompanyContext, brandId: string): Promise<ConfigRow> {
    const existing = await this.database.inTenant(company.tenantId, (client) => this.channels.configs(client, brandId, 'whatsapp'));
    if (existing.primary) return existing.primary;
    await this.channels.saveProvider(company, brandId, 'whatsapp', 'primary', { provider: 'mock', mode: 'mock', settings: {}, secrets: undefined });
    return (await this.database.inTenant(company.tenantId, (client) => this.channels.configs(client, brandId, 'whatsapp'))).primary!;
  }

  /** The brand's WhatsApp sender (shown in Settings and read by the Compliance guard) follows its default number. */
  private async setSender(client: pg.PoolClient, brandId: string, displayPhone: string) {
    await client.query(
      `INSERT INTO messaging.channel_settings (brand_id, channel, sender) VALUES ($1, 'whatsapp', $2)
       ON CONFLICT (tenant_id, brand_id, channel) DO UPDATE SET sender = messaging.channel_settings.sender || EXCLUDED.sender, updated_at = now()`,
      [brandId, JSON.stringify({ displayNumber: displayPhone })],
    );
  }

  async one(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => this.view(await this.row(client, company, id)));
  }

  // ------------------------------------------------------------ default, disconnect

  /** POST …/numbers/:id/default: this number becomes its brand's sender. */
  async makeDefault(company: CompanyContext, id: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'connected') throw new ApiError(409, 'whatsapp_number_disconnected');
      if (row.is_default) return;
      const before = await this.defaultFor(client, row.brand_id);
      await client.query('UPDATE messaging.whatsapp_numbers SET is_default = false, updated_at = now() WHERE brand_id = $1 AND is_default', [row.brand_id]);
      await client.query('UPDATE messaging.whatsapp_numbers SET is_default = true, updated_by = $2, updated_at = now() WHERE id = $1', [row.id, company.userId]);
      await this.setSender(client, row.brand_id, row.display_phone);
      await this.audit.record(client, { action: 'update', record: { type: 'whatsapp_number', id: row.id, label: `${row.brand_name} · ${row.display_phone}` }, before: { default: false, previousDefault: before?.display_phone ?? null }, after: { default: true, previousDefault: before?.display_phone ?? null } });
    });
    return this.one(company, id);
  }

  /** POST …/numbers/:id/disconnect: the number stops sending; its token is forgotten. History stays. */
  async disconnect(company: CompanyContext, id: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'disconnected') return;
      await client.query(
        `UPDATE messaging.whatsapp_numbers SET status = 'disconnected', is_default = false, token_encrypted = NULL, token_valid = NULL, updated_by = $2, updated_at = now() WHERE id = $1`,
        [row.id, company.userId],
      );
      if (row.is_default) {
        const next = await this.defaultFor(client, row.brand_id);
        if (next) {
          await client.query('UPDATE messaging.whatsapp_numbers SET is_default = true, updated_at = now() WHERE id = $1', [next.id]);
          await this.setSender(client, row.brand_id, next.display_phone);
        }
      }
      await this.audit.record(client, { action: 'update', record: { type: 'whatsapp_number', id: row.id, label: `${row.brand_name} · ${row.display_phone}` }, before: { status: 'connected', default: row.is_default, tokenEnding: row.token_last4 }, after: { status: 'disconnected', default: false, tokenEnding: row.token_last4 } });
    });
    return this.one(company, id);
  }

  // ------------------------------------------------------------ the health check

  /**
   * POST …/numbers/:id/check ("Check now"). Mock: the token is opened (valid when it opens) and the
   * mock's numbers keep their state. Live (switch on): Meta's number status with the token.
   */
  async check(company: CompanyContext, id: string) {
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    if (row.status !== 'connected') throw new ApiError(409, 'whatsapp_number_disconnected');
    let token: string | null = null;
    let reason: string | null = null;
    try {
      token = this.openToken(row);
    } catch {
      reason = 'secret_unreadable';
    }
    let valid: boolean | null = token !== null;
    if (!token && !reason) reason = 'token_missing';
    let status = null;
    if (token && row.mode === 'live' && (await this.live.allowed(company.tenantId))) {
      const answer = await this.delivery.live(metaCloudAdapter.buildNumberStatus({ settings: { phoneNumberId: row.phone_number_id }, secrets: { accessToken: token } })).catch(() => ({ status: 0, body: '' }));
      if (answer === LIVE_OFF) {
        valid = null;
        reason = 'live_test_off';
      } else if (answer.status === 401 || answer.status === 403 || metaCloudAdapter.failureOf(answer) === 'credential_rejected') {
        valid = false;
        reason = 'credential_rejected';
      } else {
        status = metaCloudAdapter.parseNumberStatus(answer);
        if (!status) reason = answer.status === 0 ? 'provider_unreachable' : 'provider_error';
      }
    }
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(
        `UPDATE messaging.whatsapp_numbers SET token_valid = $2, health_reason = $3, last_checked_at = now(),
                quality_rating = coalesce($4, quality_rating), messaging_limit = coalesce($5, messaging_limit), display_name_status = coalesce($6, display_name_status),
                updated_at = now() WHERE id = $1`,
        [row.id, valid, reason, status?.quality ?? null, status?.limit ?? null, status?.nameStatus ?? null],
      );
      await this.audit.record(client, {
        action: 'check',
        record: { type: 'whatsapp_number', id: row.id, label: `${row.brand_name} · ${row.display_phone}` },
        after: { mode: row.mode, credentials: valid === null ? 'unknown' : valid ? 'valid' : 'invalid', quality: status?.quality ?? row.quality_rating, result: reason ?? 'ok' },
      });
    });
    return this.one(company, id);
  }

  // ------------------------------------------------------------ webhook account updates

  /** A quality or display-name update from a webhook (inside the webhook's transaction). */
  async applyAccountUpdate(client: pg.PoolClient, config: ConfigRow, update: Extract<AccountUpdate, { kind: 'quality' | 'name' }>): Promise<string> {
    const { rows } = await client.query<NumberRow & { brand_name: string }>(
      `${NUMBER_SELECT} WHERE n.status = 'connected' AND ((n.phone_number_id = $1) OR (n.display_phone = $2)) AND ($3::text IS NULL OR n.waba_id = $3) ORDER BY n.config_id = $4 DESC LIMIT 1`,
      [update.phoneNumberId, update.phone, update.wabaId, config.id],
    );
    const row = rows[0];
    if (!row) return 'number_unknown';
    if (update.kind === 'quality') {
      await client.query('UPDATE messaging.whatsapp_numbers SET quality_rating = coalesce($2, quality_rating), messaging_limit = coalesce($3, messaging_limit), updated_at = now() WHERE id = $1', [row.id, update.quality, update.limit]);
      await this.audit.record(client, {
        action: 'update',
        actor: SYSTEM,
        record: { type: 'whatsapp_number', id: row.id, label: `${row.brand_name} · ${row.display_phone}` },
        before: { quality: row.quality_rating, messagingLimit: row.messaging_limit },
        after: { quality: update.quality ?? row.quality_rating, messagingLimit: update.limit ?? row.messaging_limit },
      });
      return 'quality_updated';
    }
    await client.query(
      `UPDATE messaging.whatsapp_numbers SET display_name_status = $2, display_name_reason = $3, display_name = CASE WHEN $2 = 'approved' AND $4::text IS NOT NULL THEN $4 ELSE display_name END, updated_at = now() WHERE id = $1`,
      [row.id, update.nameStatus, update.nameStatus === 'declined' ? update.reason : null, update.displayName],
    );
    await this.audit.record(client, {
      action: 'update',
      actor: SYSTEM,
      record: { type: 'whatsapp_number', id: row.id, label: `${row.brand_name} · ${row.display_phone}` },
      before: { displayNameStatus: row.display_name_status },
      after: { displayNameStatus: update.nameStatus, reason: update.reason },
    });
    return 'name_updated';
  }
}
