// M20-04: app push tokens from the SDKs (registerPushToken in the TypeScript core, the React Native
// wrapper and the Swift / Kotlin / Flutter wrappers) and the "opened" report of an app push.
// - POST /v1/public/cdp/push-token: the brand's write key (body or Authorization header), the
//   device's FCM or APNs token and the person's push permission. The token is linked only to a
//   person the graph already knows (a server's user id; a browser / device a server joined, WD-247)
//   and only with push consent (recorded in the consent ledger as "push_prompt"). One token per
//   device: a new token of the same device replaces the old one.
// - POST /v1/public/cdp/push-opened: the app opened from a push (the push's whin_delivery id) →
//   the delivery's opened time once, and push.opened on the timeline and in the event log.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { anonymousHash, hashWriteKey, isPublicPlatform, keyFrom, WRITE_KEY_FORMAT, type CdpPlatform } from '../cdp/cdp-rules.js';
import { CONTACT_LANGUAGES, type ContactLanguage, objectWithOnly } from '../contacts/contact-input.js';
import { ConsentService } from '../contacts/consent.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { NO_COMPANY } from '../email/channels.service.js';
import { checkLimits } from '../identity/request-limits.js';
import { companyActive } from '../platform/site-settings.js';
import { APNS_TOKEN, appEndpoint, FCM_TOKEN } from './app-push.js';

type Source = { id: string; tenant_id: string; name: string; platform: CdpPlatform; brand_id: string | null };
export type TokenMeta = { authorization?: string; clientIp?: string | null; userAgent?: string | null };
const ID = /^[A-Za-z0-9_.:@+-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parse(raw: unknown): Record<string, unknown> {
  let body = raw;
  if (typeof raw === 'string' || Buffer.isBuffer(raw)) {
    const text = raw.toString();
    if (text.length > 20_000) throw new ApiError(413, 'payload_too_large');
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError(400, 'cdp_event_invalid');
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'cdp_event_invalid');
  return body as Record<string, unknown>;
}

@Injectable()
export class AppPushTokensService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
  ) {}

  /** The source a write key names (401 otherwise), with the per-address and per-company limits. */
  private async source(body: Record<string, unknown>, meta: TokenMeta, name: string): Promise<Source> {
    const key = keyFrom(meta.authorization, typeof body.writeKey === 'string' ? body.writeKey : null);
    if (!key || !WRITE_KEY_FORMAT.test(key)) throw new ApiError(401, 'cdp_key_invalid');
    await checkLimits(this.database.pool, [{ key: `${name}:ip:${meta.clientIp || 'unknown'}`, max: 120, seconds: 60 }]);
    const found = await this.database.inTenant(NO_COMPANY, async (client) => (await client.query<{ id: string; tenant_id: string }>('SELECT * FROM cdp.source_by_key($1)', [hashWriteKey(key)])).rows[0]);
    if (!found || !(await companyActive(this.database.pool, found.tenant_id))) throw new ApiError(401, 'cdp_key_invalid');
    await checkLimits(this.database.pool, [{ key: `${name}:company:${found.tenant_id}`, max: 3000, seconds: 60 }]);
    return this.database.inTenant(found.tenant_id, async (client) => (await client.query<Source>('SELECT id, tenant_id, name, platform, brand_id FROM cdp.sources WHERE id = $1', [found.id])).rows[0]!);
  }

  private async activeContact(client: pg.PoolClient, id: string | null | undefined, depth = 0): Promise<string | null> {
    if (!id || depth > 3) return null;
    const row = (await client.query<{ id: string; merged_into: string | null; erased_at: Date | null; status: string }>('SELECT id, merged_into, erased_at, status FROM contacts.contacts WHERE id = $1', [id])).rows[0];
    if (!row || row.erased_at) return null;
    if (row.merged_into) return this.activeContact(client, row.merged_into, depth + 1);
    return row.status === 'active' ? row.id : null;
  }

  /** The person: a server's user id; else the browser / device a server already joined to someone. */
  private async person(client: pg.PoolClient, source: Source, ids: { userId: string | null; anonymousId: string | null; deviceId: string | null }): Promise<{ contactId: string | null; device: string | null }> {
    const secret = this.config.authSecret;
    const anonymous = ids.anonymousId ? anonymousHash(secret, source.tenant_id, ids.anonymousId) : null;
    const device = ids.deviceId ? anonymousHash(secret, source.tenant_id, `device:${ids.deviceId}`) : null;
    const { rows } = await client.query<{ kind: string; contact_id: string | null }>(
      `SELECT kind, contact_id FROM cdp.identifiers WHERE (kind = 'user_id' AND value = $1) OR (kind = 'anonymous_id' AND value = $2) OR (kind = 'device_id' AND value = $3)`,
      [ids.userId, anonymous, device],
    );
    const of = (kind: string) => rows.find((row) => row.kind === kind)?.contact_id ?? null;
    const contact = isPublicPlatform(source.platform) ? (of('anonymous_id') ?? of('device_id')) : (of('user_id') ?? of('anonymous_id') ?? of('device_id'));
    return { contactId: await this.activeContact(client, contact), device: device ?? anonymous };
  }

  async register(raw: unknown, meta: TokenMeta, now = new Date()) {
    const body = objectWithOnly(parse(raw), ['writeKey', 'token', 'platform', 'userId', 'anonymousId', 'deviceId', 'consent', 'language', 'app']);
    const problems: FieldProblem[] = [];
    const platform = body.platform;
    if (platform !== 'android' && platform !== 'ios') problems.push({ field: 'platform', code: 'invalid_choice' });
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (platform === 'android' && !FCM_TOKEN.test(token)) problems.push({ field: 'token', code: 'field_invalid' });
    if (platform === 'ios' && !APNS_TOKEN.test(token)) problems.push({ field: 'token', code: 'field_invalid' });
    const consent = body.consent && typeof body.consent === 'object' ? (body.consent as { push?: unknown }) : null;
    if (consent?.push !== true) problems.push({ field: 'consent.push', code: 'field_required' });
    const ids = {
      userId: typeof body.userId === 'string' && ID.test(body.userId) ? body.userId : null,
      anonymousId: typeof body.anonymousId === 'string' && ID.test(body.anonymousId) ? body.anonymousId : null,
      deviceId: typeof body.deviceId === 'string' && ID.test(body.deviceId) ? body.deviceId : null,
    };
    if (!ids.userId && !ids.anonymousId && !ids.deviceId) problems.push({ field: 'userId', code: 'field_required' });
    const language: ContactLanguage = (CONTACT_LANGUAGES as readonly unknown[]).includes(body.language) ? (body.language as ContactLanguage) : 'en';
    if (problems.length) throw ApiError.invalidFields(problems);
    const source = await this.source(body, meta, 'push-token');
    if (!source.brand_id) throw new ApiError(409, 'push_app_no_brand');
    const brandId = source.brand_id;
    return this.database.inTenant(source.tenant_id, async (client) => {
      const who = await this.person(client, source, ids);
      // Not yet a known person: nothing is kept (the app registers again after identify).
      if (!who.contactId) return { registered: false, reason: 'not_identified' as const };
      const endpoint = appEndpoint(platform as 'android' | 'ios', token);
      const existing = (await client.query<{ id: string; contact_id: string; status: string }>('SELECT id, contact_id, status FROM push.subscriptions WHERE brand_id = $1 AND endpoint = $2', [brandId, endpoint])).rows[0];
      if (existing && existing.status === 'active' && existing.contact_id === who.contactId) return { registered: true, subscriptionId: existing.id, platform };
      const consentId = await this.consent.record(
        client,
        {
          contactId: who.contactId,
          purpose: 'push',
          status: 'given',
          source: 'push_prompt',
          language,
          ip: meta.clientIp?.slice(0, 100) ?? null,
          userAgent: meta.userAgent?.slice(0, 500) ?? null,
          proof: `App push permission given on ${platform === 'android' ? 'Android' : 'iOS'} (SDK source "${source.name}").`.slice(0, 1000),
          recordedBy: null,
        },
        'push',
      );
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO push.subscriptions (brand_id, contact_id, platform, endpoint, status, language, consent_record_id, device_hash)
         VALUES ($1, $2, $3, $4, 'active', $5, $6, $7)
         ON CONFLICT (tenant_id, brand_id, endpoint) DO UPDATE SET contact_id = EXCLUDED.contact_id, status = 'active', language = EXCLUDED.language,
           consent_record_id = EXCLUDED.consent_record_id, device_hash = EXCLUDED.device_hash, subscribed_at = now(), unsubscribed_at = NULL
         RETURNING id`,
        [brandId, who.contactId, platform, endpoint, language, consentId, who.device],
      );
      const subscriptionId = rows[0]!.id;
      // One token per device: the device's older token stops.
      if (who.device) {
        await client.query(`UPDATE push.subscriptions SET status = 'expired', unsubscribed_at = $4 WHERE brand_id = $1 AND device_hash = $2 AND id <> $3 AND status = 'active'`, [brandId, who.device, subscriptionId, now]);
      }
      await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'push_subscription', id: subscriptionId, label: source.name }, after: { contactId: who.contactId, platform, consent: 'given', via: 'sdk' } });
      return { registered: true, subscriptionId, platform };
    });
  }

  async opened(raw: unknown, meta: TokenMeta, now = new Date()) {
    const body = objectWithOnly(parse(raw), ['writeKey', 'deliveryId']);
    if (typeof body.deliveryId !== 'string' || !UUID.test(body.deliveryId)) throw ApiError.invalidFields([{ field: 'deliveryId', code: 'field_invalid' }]);
    const deliveryId = body.deliveryId;
    const source = await this.source(body, meta, 'push-opened');
    return this.database.inTenant(source.tenant_id, (client) => recordPushOpened(client, this.contactEvents, deliveryId, now, source.brand_id, 'sdk'));
  }
}

/** The app was opened from the push: once per delivery; push.opened on the timeline and in the event log. */
export async function recordPushOpened(client: pg.PoolClient, contactEvents: ContactEventsService, deliveryId: string, at: Date, brandId: string | null, via: string): Promise<{ opened: boolean }> {
  const { rows } = await client.query<{ contact_id: string; name: string; send_id: string }>(
    `UPDATE push.deliveries d SET opened_at = $2, delivered_at = coalesce(d.delivered_at, $2), status = CASE WHEN d.status = 'sent' THEN 'delivered' ELSE d.status END, updated_at = now()
       FROM push.sends s
      WHERE d.id = $1 AND s.id = d.send_id AND d.opened_at IS NULL AND d.status IN ('sent', 'delivered') AND ($3::uuid IS NULL OR s.brand_id = $3)
      RETURNING d.contact_id, s.name, s.id AS send_id`,
    [deliveryId, at, brandId],
  );
  const row = rows[0];
  if (!row) return { opened: false };
  await contactEvents.record(client, { contactId: row.contact_id, type: 'message_opened', channel: 'push', occurredAt: at, source: `push_${via}`, summary: { push: row.name.slice(0, 120), sendId: row.send_id } });
  return { opened: true };
}
