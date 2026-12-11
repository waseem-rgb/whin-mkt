// M07-07: Settings › Channels › Push, per brand.
// - Web push (VAPID): "Generate keys" makes a P-256 key pair on this server (Node crypto, WD-57);
//   the private key is sealed (AES-256-GCM, INTEGRATIONS_KEY), the public key is shown and goes to
//   the subscribe prompt. A contact address (mailto: / https:) is the VAPID "subject".
// - Android (FCM) and iOS (APNs): the keys are saved sealed; only their last 4 characters are ever
//   shown. Live sending through them is not built (KNOWN_GAPS); web push goes live only with
//   PUSH_PROVIDER_LIVE=on.
// - The site key (pk_…) is public: the subscribe prompt names it; it finds the brand.
// channels:view reads (never the keys); integrations:manage changes.
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { lastFour, SecretBox } from '../integrations/secret-box.js';
import { generateVapidKeys } from './push-crypto.js';
import { type ApnsEnvironment, apnsProviderToken, fcmAssertion, parseServiceAccount, type ServiceAccount } from './app-push.js';
import { LiveSendingService } from '../channels/live-sending.service.js';
import { createPrivateKey } from 'node:crypto';
import { PUSH_DELIVERY, type PushDelivery } from './push-delivery.js';

export type SettingsRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  site_key: string;
  mode: 'mock' | 'live';
  vapid_public_key: string | null;
  vapid_private_encrypted: string | null;
  vapid_subject: string | null;
  vapid_created_at: Date | null;
  fcm_project_id: string | null;
  fcm_key_encrypted: string | null;
  fcm_key_last4: string | null;
  apns_key_id: string | null;
  apns_team_id: string | null;
  apns_bundle_id: string | null;
  apns_key_encrypted: string | null;
  apns_key_last4: string | null;
  fcm_client_email: string | null;
  apns_environment: ApnsEnvironment;
  prompt: Partial<Record<'en' | 'ar' | 'hi', { title?: string; text?: string }>>;
  updated_at: Date;
};

export type PushSettingsView = {
  brand: { id: string; name: string };
  configured: boolean;
  siteKey: string | null;
  mode: 'mock' | 'live';
  liveAllowed: boolean;
  web: { publicKey: string | null; subject: string | null; createdAt: string | null };
  fcm: { projectId: string | null; keyEnding: string | null; clientEmail: string | null };
  apns: { keyId: string | null; teamId: string | null; bundleId: string | null; keyEnding: string | null; environment: ApnsEnvironment };
  prompt: SettingsRow['prompt'];
  subscribers: { active: number; unsubscribed: number };
  subscribeUrl: string | null;
};

const SUBJECT = /^(mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/[^\s]+)$/;

@Injectable()
export class PushSettingsService {
  private readonly box: SecretBox;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PUSH_DELIVERY) private readonly delivery: PushDelivery,
    @Inject(LiveSendingService) private readonly liveSending: LiveSendingService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
  }

  private context(row: Pick<SettingsRow, 'tenant_id' | 'id'>, what: 'vapid' | 'fcm' | 'apns'): string {
    return `${row.tenant_id}/push/${row.id}/${what}`;
  }

  /** The brand's VAPID keys, opened (the sender only). */
  vapidOf(row: SettingsRow): { publicKey: string; privateKey: string; subject: string } | null {
    if (!row.vapid_public_key || !row.vapid_private_encrypted) return null;
    return { publicKey: row.vapid_public_key, privateKey: this.box.open(row.vapid_private_encrypted, this.context(row, 'vapid')), subject: row.vapid_subject ?? `mailto:push@${new URL(this.config.webOrigin).hostname}` };
  }

  /** M20-04: the brand's FCM service account and APNs key, opened (the sender and the connection test only). */
  appKeysOf(row: SettingsRow): { fcm: ServiceAccount | null; apns: { keyId: string; teamId: string; bundleId: string; key: string; environment: ApnsEnvironment } | null } {
    const fcm = row.fcm_key_encrypted ? parseServiceAccount(this.box.open(row.fcm_key_encrypted, this.context(row, 'fcm'))) : null;
    const apns =
      row.apns_key_encrypted && row.apns_key_id && row.apns_team_id && row.apns_bundle_id
        ? { keyId: row.apns_key_id, teamId: row.apns_team_id, bundleId: row.apns_bundle_id, key: this.box.open(row.apns_key_encrypted, this.context(row, 'apns')), environment: row.apns_environment }
        : null;
    return { fcm, apns };
  }

  /**
   * POST …/:brandId/test { platform: android | ios } (M20-04). Practice: the saved key signs a token
   * on this computer (proves the key is whole). Live (mode live, the company's Live sending on,
   * PUSH_PROVIDER_LIVE=on): FCM exchanges the token with Google; APNs has no sign-in call, so the
   * signed provider token is the test. Audited.
   */
  async testConnection(company: CompanyContext, brandId: string, body: unknown, now = new Date()): Promise<{ platform: 'android' | 'ios'; ok: boolean; mode: 'practice' | 'live'; code: string | null }> {
    if (!can(company, 'integrations:manage')) throw ApiError.forbidden();
    const { platform } = objectWithOnly(body ?? {}, ['platform']);
    if (platform !== 'android' && platform !== 'ios') throw ApiError.invalidFields([{ field: 'platform', code: 'invalid_choice' }]);
    const row = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      return { brand, row: await this.row(client, brand.id) };
    });
    const keys = row.row ? this.appKeysOf(row.row) : { fcm: null, apns: null };
    let code: string | null = null;
    let mode: 'practice' | 'live' = 'practice';
    if (platform === 'android' && !keys.fcm) code = 'push_keys_missing';
    if (platform === 'ios' && !keys.apns) code = 'push_keys_missing';
    if (!code) {
      try {
        if (platform === 'android') fcmAssertion(keys.fcm!, now);
        else apnsProviderToken(keys.apns!.keyId, keys.apns!.teamId, keys.apns!.key, now);
      } catch {
        code = 'push_key_unusable';
      }
    }
    if (!code && row.row?.mode === 'live') {
      mode = 'live';
      if (!(await this.liveSending.allowed(company.tenantId))) code = 'live_sending_off';
      else if (!this.delivery.liveAllowed()) code = 'live_calls_off';
      else if (platform === 'android' && !(await this.delivery.fcmAccessToken(keys.fcm!, now))) code = 'provider_rejected';
    }
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, { action: 'test', record: { type: 'push_settings', id: row.row?.id ?? row.brand.id, label: row.brand.name }, after: { platform, mode, ok: !code, code } }),
    );
    return { platform, ok: !code, mode, code };
  }

  private async brand(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<{ id: string; name: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) throw ApiError.notFound();
    if (company.brandIds && !company.brandIds.includes(brandId)) throw ApiError.notFound();
    const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  async row(client: pg.PoolClient, brandId: string, lock = false): Promise<SettingsRow | null> {
    const { rows } = await client.query<SettingsRow>(`SELECT * FROM push.settings WHERE brand_id = $1${lock ? ' FOR UPDATE' : ''}`, [brandId]);
    return rows[0] ?? null;
  }

  /** The row, made (with a new site key) the first time a brand's push is set up. */
  private async ensure(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<SettingsRow> {
    const existing = await this.row(client, brandId, true);
    if (existing) return existing;
    const { rows } = await client.query<SettingsRow>(
      `INSERT INTO push.settings (brand_id, site_key, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING *`,
      [brandId, `pk_${randomBytes(18).toString('base64url')}`, company.userId],
    );
    return rows[0]!;
  }

  private async view(client: pg.PoolClient, brand: { id: string; name: string }, row: SettingsRow | null): Promise<PushSettingsView> {
    const counts = (
      await client.query<{ active: number; unsubscribed: number }>(
        `SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*) FILTER (WHERE status <> 'active')::int AS unsubscribed FROM push.subscriptions WHERE brand_id = $1`,
        [brand.id],
      )
    ).rows[0]!;
    return {
      brand,
      configured: Boolean(row?.vapid_public_key),
      siteKey: row?.site_key ?? null,
      mode: row?.mode ?? 'mock',
      liveAllowed: this.delivery.liveAllowed(),
      web: { publicKey: row?.vapid_public_key ?? null, subject: row?.vapid_subject ?? null, createdAt: row?.vapid_created_at?.toISOString() ?? null },
      fcm: { projectId: row?.fcm_project_id ?? null, keyEnding: row?.fcm_key_last4 ?? null, clientEmail: row?.fcm_client_email ?? null },
      apns: { keyId: row?.apns_key_id ?? null, teamId: row?.apns_team_id ?? null, bundleId: row?.apns_bundle_id ?? null, keyEnding: row?.apns_key_last4 ?? null, environment: row?.apns_environment ?? 'production' },
      prompt: row?.prompt ?? {},
      subscribers: counts,
      subscribeUrl: row?.vapid_public_key ? `${this.config.webOrigin}/push-subscribe/${row.site_key}` : null,
    };
  }

  /** GET /v1/push/settings: every brand the person may see. */
  async list(company: CompanyContext): Promise<{ items: PushSettingsView[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY name`, [company.brandIds]);
      const items: PushSettingsView[] = [];
      for (const brand of rows) items.push(await this.view(client, brand, await this.row(client, brand.id)));
      return { items };
    });
  }

  /** POST …/:brandId/vapid { subject }: a new key pair (replaces the old one: browsers must subscribe again). */
  async generateVapid(company: CompanyContext, brandId: string, body: unknown): Promise<PushSettingsView> {
    if (!can(company, 'integrations:manage')) throw ApiError.forbidden();
    const { subject } = objectWithOnly(body ?? {}, ['subject']);
    if (typeof subject !== 'string' || !SUBJECT.test(subject.trim()) || subject.length > 200) throw ApiError.invalidFields([{ field: 'subject', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const row = await this.ensure(client, company, brand.id);
      const replaced = Boolean(row.vapid_public_key);
      const keys = generateVapidKeys();
      const { rows } = await client.query<SettingsRow>(
        `UPDATE push.settings SET vapid_public_key = $2, vapid_private_encrypted = $3, vapid_subject = $4, vapid_created_at = now(), updated_by = $5, updated_at = now() WHERE id = $1 RETURNING *`,
        [row.id, keys.publicKey, this.box.seal(keys.privateKey, this.context(row, 'vapid')), subject.trim(), company.userId],
      );
      // A new key pair: every browser subscribed with the old one must subscribe again.
      if (replaced) await client.query(`UPDATE push.subscriptions SET status = 'expired', unsubscribed_at = now() WHERE brand_id = $1 AND platform = 'web' AND status = 'active'`, [brand.id]);
      await this.audit.record(client, { action: replaced ? 'rotate' : 'create', record: { type: 'push_settings', id: row.id, label: brand.name }, after: { vapidPublicKey: `…${keys.publicKey.slice(-6)}`, subject: subject.trim() } });
      return this.view(client, brand, rows[0]!);
    });
  }

  /**
   * PUT …/:brandId { mode?, fcm?: { projectId, serviceAccount? }, apns?: { keyId, teamId, bundleId, key?, environment? }, prompt? }.
   * M20-04: FCM takes the Firebase service-account JSON (HTTP v1); the project id comes from it.
   * A key is replaced only when a new one is typed; the API never sends a key back.
   */
  async save(company: CompanyContext, brandId: string, body: unknown): Promise<PushSettingsView> {
    if (!can(company, 'integrations:manage')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['mode', 'fcm', 'apns', 'prompt']);
    const problems: FieldProblem[] = [];
    if (input.mode !== undefined && input.mode !== 'mock' && input.mode !== 'live') problems.push({ field: 'mode', code: 'invalid_choice' });
    const fcm = input.fcm === undefined ? undefined : (objectWithOnly(input.fcm, ['projectId', 'serviceAccount']) as { projectId?: unknown; serviceAccount?: unknown });
    let account: ServiceAccount | null = null;
    if (fcm) {
      if (fcm.serviceAccount !== undefined && fcm.serviceAccount !== '') {
        account = typeof fcm.serviceAccount === 'string' && fcm.serviceAccount.length <= 8000 ? parseServiceAccount(fcm.serviceAccount) : null;
        if (!account) problems.push({ field: 'fcm.serviceAccount', code: 'field_invalid' });
        else if (fcm.projectId === undefined || fcm.projectId === null || fcm.projectId === '') fcm.projectId = account.projectId;
      }
      if (fcm.projectId === '' || fcm.projectId === undefined) fcm.projectId = null;
      if (fcm.projectId !== null && (typeof fcm.projectId !== 'string' || !/^[a-z][a-z0-9-]{4,40}$/.test(fcm.projectId))) problems.push({ field: 'fcm.projectId', code: 'field_invalid' });
      else if (account && fcm.projectId !== account.projectId) problems.push({ field: 'fcm.projectId', code: 'field_invalid' });
    }
    const apns = input.apns === undefined ? undefined : (objectWithOnly(input.apns, ['keyId', 'teamId', 'bundleId', 'key', 'environment']) as { keyId?: unknown; teamId?: unknown; bundleId?: unknown; key?: unknown; environment?: unknown });
    if (apns && apns.environment !== undefined && apns.environment !== 'sandbox' && apns.environment !== 'production') problems.push({ field: 'apns.environment', code: 'invalid_choice' });
    if (apns && typeof apns.key === 'string' && apns.key) {
      try {
        if (createPrivateKey(apns.key).asymmetricKeyType !== 'ec') problems.push({ field: 'apns.key', code: 'field_invalid' });
      } catch {
        problems.push({ field: 'apns.key', code: 'field_invalid' });
      }
    }
    if (apns) {
      if (apns.keyId !== null && (typeof apns.keyId !== 'string' || !/^[A-Z0-9]{10}$/.test(apns.keyId))) problems.push({ field: 'apns.keyId', code: 'field_invalid' });
      if (apns.teamId !== null && (typeof apns.teamId !== 'string' || !/^[A-Z0-9]{10}$/.test(apns.teamId))) problems.push({ field: 'apns.teamId', code: 'field_invalid' });
      if (apns.bundleId !== null && (typeof apns.bundleId !== 'string' || !/^[A-Za-z0-9.-]{3,155}$/.test(apns.bundleId))) problems.push({ field: 'apns.bundleId', code: 'field_invalid' });
      if (apns.key !== undefined && apns.key !== '' && (typeof apns.key !== 'string' || !/-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----/.test(apns.key) || apns.key.length > 4000)) problems.push({ field: 'apns.key', code: 'field_invalid' });
    }
    let prompt: SettingsRow['prompt'] | undefined;
    if (input.prompt !== undefined) {
      prompt = {};
      const given = objectWithOnly(input.prompt, ['en', 'ar', 'hi']) as Record<string, unknown>;
      for (const [language, value] of Object.entries(given)) {
        const item = objectWithOnly(value, ['title', 'text']) as { title?: unknown; text?: unknown };
        const title = typeof item.title === 'string' ? item.title.trim() : '';
        const text = typeof item.text === 'string' ? item.text.trim() : '';
        if (title.length > 80) problems.push({ field: `prompt.${language}.title`, code: 'field_too_long' });
        if (text.length > 300) problems.push({ field: `prompt.${language}.text`, code: 'field_too_long' });
        if (title || text) prompt[language as 'en'] = { ...(title ? { title } : {}), ...(text ? { text } : {}) };
      }
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const row = await this.ensure(client, company, brand.id);
      const sets: string[] = [];
      const values: unknown[] = [row.id];
      const set = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      const changed: Record<string, string | null> = {};
      if (input.mode !== undefined) {
        set('mode', input.mode);
        changed.mode = input.mode as string;
      }
      if (fcm) {
        set('fcm_project_id', fcm.projectId);
        changed.fcmProjectId = (fcm.projectId as string | null) ?? null;
        if (account && typeof fcm.serviceAccount === 'string') {
          set('fcm_key_encrypted', this.box.seal(fcm.serviceAccount, this.context(row, 'fcm')));
          const ending = lastFour(account.privateKey.replace(/-----END PRIVATE KEY-----\s*$/, '').replace(/\s+/g, ''));
          set('fcm_key_last4', ending);
          set('fcm_client_email', account.clientEmail);
          changed.fcmKeyEnding = ending;
          changed.fcmClientEmail = account.clientEmail;
        }
      }
      if (apns) {
        set('apns_key_id', apns.keyId);
        set('apns_team_id', apns.teamId);
        set('apns_bundle_id', apns.bundleId);
        changed.apnsKeyId = (apns.keyId as string | null) ?? null;
        if (apns.environment !== undefined) {
          set('apns_environment', apns.environment);
          changed.apnsEnvironment = apns.environment as string;
        }
        if (typeof apns.key === 'string' && apns.key) {
          set('apns_key_encrypted', this.box.seal(apns.key, this.context(row, 'apns')));
          const ending = lastFour(apns.key.replace(/-----END PRIVATE KEY-----\s*$/, '').trim());
          set('apns_key_last4', ending);
          changed.apnsKeyEnding = ending;
        }
      }
      if (prompt) {
        set('prompt', JSON.stringify(prompt));
        changed.prompt = Object.keys(prompt).join(', ') || null;
      }
      if (sets.length) {
        set('updated_by', company.userId);
        await client.query(`UPDATE push.settings SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, values);
        await this.audit.record(client, { action: 'update', record: { type: 'push_settings', id: row.id, label: brand.name }, after: changed });
      }
      return this.view(client, brand, await this.row(client, brand.id));
    });
  }
}
