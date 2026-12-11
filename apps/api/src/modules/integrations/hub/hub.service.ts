// M22-01: Settings › Connectors. A company's connection per connector: connect (OAuth through the
// provider's consent screen — a local mock one on this machine — or keys), test, disconnect, the
// schedule, the field mapping, the webhook secret, the sync history and the mock's practice tools.
// Credentials and tokens are sealed with the integrations key (bound to the company, connector and
// purpose) and never leave the API; the audit log gets what changed, never a secret.
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../../config.module.js';
import type { AppConfig } from '../../../config.js';
import { Database } from '../../../database/database.js';
import { ApiError, type FieldProblem } from '../../../errors/api-error.js';
import { JobsService } from '../../../background/jobs.service.js';
import { AuditService, type AuditActor, SYSTEM } from '../../audit/audit.service.js';
import { can, type CompanyContext } from '../../identity/session-context.js';
import { processingAllowed, regionSettings } from '../../tenant/data-region.js';
import { hashOAuthState, MockCodeSigner, newOAuthState, OAUTH_STATE_MINUTES, plausibleOAuthState } from '../mock-oauth.js';
import { lastFour, SecretBox } from '../secret-box.js';
import { checkAddress, type UrlPolicyOptions } from '../url-policy.js';
import { type Category, connectorLocation, defaultMapping, mappableObjects, PERSON_TARGETS, type ProviderDef, PROVIDERS, providerOf } from './catalogue.js';
import { ConnectorError, type HubReason, LiveClient } from './connector-client.js';
import { HubRecordsService } from './hub-records.service.js';
import { mockSeed, seedOf } from './mock-data.js';
import { hkdfSync } from 'node:crypto';

export const SCHEDULES = [15, 60, 360] as const;
export const SYNC_JOB = 'hub.sync';

export type ConnectionStatus = 'not_connected' | 'connecting' | 'connected' | 'failed';

export type ConnectionRow = {
  id: string;
  tenant_id: string;
  provider: string;
  mode: 'mock' | 'live';
  status: ConnectionStatus;
  status_reason: string | null;
  credentials_encrypted: string | null;
  credential_last4: string | null;
  token_expires_at: Date | null;
  account_label: string | null;
  settings: Record<string, unknown>;
  mapping: Record<string, Record<string, string | null>>;
  cursors: Record<string, string>;
  sync_every_minutes: number | null;
  last_sync_requested_at: Date | null;
  last_synced_at: Date | null;
  total_counts: Record<string, Record<string, number>>;
  webhook_secret_encrypted: string | null;
  mock_failures: { remaining: number; kind: 'temporary' | 'credential' } | null;
  cdp_source_id: string | null;
  /** OAuth: the mode and settings typed at the start, applied only when the callback succeeds. */
  pending_connect: { mode: 'mock' | 'live'; settings: Record<string, string> } | null;
  connected_at: Date | null;
  updated_at: Date;
};

export type ObjectView = { key: string; kind: string; direction: 'in' | 'out'; mappable: boolean };
export type ConnectorView = {
  provider: string;
  name: string;
  category: Category;
  auth: 'oauth' | 'keys';
  ready: boolean;
  status: ConnectionStatus;
  statusReason: string | null;
  mode: 'mock' | 'live';
  accountLabel: string | null;
  credentialLast4: string | null;
  settings: Record<string, string>;
  connectedAt: string | null;
  lastSyncedAt: string | null;
  syncEveryMinutes: number | null;
  totalCounts: Record<string, Record<string, number>>;
  webhook: boolean;
  webhookUrl: string | null;
  hasWebhookSecret: boolean;
  liveLocation: string;
  objects: ObjectView[];
  credentialFields: { key: string; secret: boolean; required: boolean; kind: string }[];
};
export type RunView = { id: string; trigger: string; status: string; tries: number; counts: Record<string, Record<string, number>>; errorCode: string | null; requestedBy: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null };
export type WebhookEventView = { eventId: string; topic: string; status: string; counts: Record<string, Record<string, number>>; receivedAt: string };
export type ConnectorDetail = ConnectorView & {
  runs: RunView[];
  webhookEvents: WebhookEventView[];
  mapping: Record<string, Record<string, string | null>>;
  targets: { key: string; label: string | null }[];
  mockFailures: { remaining: number; kind: string } | null;
  can: { manage: boolean };
};

/** "<tenant>/hub:<provider>/<purpose>": a sealed value only opens in its own place. */
export function hubContext(tenantId: string, provider: string, purpose: 'credentials' | 'webhook'): string {
  return `${tenantId}/hub:${provider}/${purpose}`;
}

const TOKEN_HOURS = 1;

/** What a connect would store: applied to the row only when it succeeds (or on a first connect). */
type Candidate = { mode: 'mock' | 'live'; settings: Record<string, unknown>; secrets: Record<string, string>; sealed: string | null; last4: string | null; tokenExpiresAt: Date | null };

/**
 * The settings after a connect: the typed connection values replace the old ones (a cleared optional
 * value goes), and every other setting (a chat channel and its alert boxes…) is kept.
 */
export function mergeSettings(provider: ProviderDef, current: Record<string, unknown>, typed: Record<string, string>): Record<string, unknown> {
  const kept = Object.fromEntries(Object.entries(current ?? {}).filter(([key]) => !provider.credentials.some((field) => field.key === key)));
  return { ...kept, ...typed };
}
const REFRESH_BEFORE_MS = 5 * 60_000;

@Injectable()
export class HubService {
  readonly box: SecretBox;
  readonly policy: UrlPolicyOptions;
  private readonly signerKey: Buffer;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(HubRecordsService) private readonly records: HubRecordsService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
    this.policy = { production: config.nodeEnv === 'production', allowPrivateHosts: config.integrationsAllowPrivateHosts };
    this.signerKey = Buffer.from(hkdfSync('sha256', config.integrationsKey, 'whin-mkt', 'hub mock oauth v1', 32));
  }

  // ------------------------------------------------------------------ reading

  async list(company: CompanyContext): Promise<{ items: ConnectorView[]; can: { manage: boolean } }> {
    const rows = await this.database.inTenant(company.tenantId, async (client) => (await client.query<ConnectionRow>('SELECT * FROM integrations.hub_connections')).rows);
    return { items: PROVIDERS.map((provider) => this.view(provider, rows.find((row) => row.provider === provider.id) ?? null)), can: { manage: can(company, 'integrations:manage') } };
  }

  async detail(company: CompanyContext, providerId: string): Promise<ConnectorDetail> {
    const provider = this.provider(providerId);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, provider.id);
      const runs = row
        ? (
            await client.query<{ id: string; trigger: string; status: string; tries: number; counts: Record<string, Record<string, number>>; error_code: string | null; requested_by_name: string | null; created_at: Date; started_at: Date | null; finished_at: Date | null }>(
              'SELECT * FROM integrations.hub_sync_runs WHERE connection_id = $1 ORDER BY created_at DESC LIMIT 20',
              [row.id],
            )
          ).rows
        : [];
      const events = row
        ? (await client.query<{ event_id: string; topic: string; status: string; counts: Record<string, Record<string, number>>; received_at: Date }>('SELECT * FROM integrations.hub_webhook_events WHERE connection_id = $1 ORDER BY received_at DESC LIMIT 20', [row.id])).rows
        : [];
      const custom = (await client.query<{ key: string; label_en: string }>(`SELECT key, label_en FROM contacts.custom_fields WHERE status = 'active' ORDER BY position, created_at`)).rows;
      return {
        ...this.view(provider, row),
        runs: runs.map((run) => ({
          id: run.id,
          trigger: run.trigger,
          status: run.status,
          tries: run.tries,
          counts: run.counts,
          errorCode: run.error_code,
          requestedBy: run.requested_by_name,
          createdAt: run.created_at.toISOString(),
          startedAt: run.started_at?.toISOString() ?? null,
          finishedAt: run.finished_at?.toISOString() ?? null,
        })),
        webhookEvents: events.map((event) => ({ eventId: event.event_id, topic: event.topic, status: event.status, counts: event.counts, receivedAt: event.received_at.toISOString() })),
        mapping: { ...defaultMapping(provider), ...(row?.mapping ?? {}) },
        targets: [...PERSON_TARGETS.map((key) => ({ key, label: null })), ...custom.map((field) => ({ key: `custom:${field.key}`, label: field.label_en }))],
        mockFailures: row?.mode === 'mock' && row.mock_failures ? row.mock_failures : null,
        can: { manage: can(company, 'integrations:manage') },
      };
    });
  }

  view(provider: ProviderDef, row: ConnectionRow | null): ConnectorView {
    const settings: Record<string, string> = {};
    for (const [key, value] of Object.entries(row?.settings ?? {})) if (typeof value === 'string') settings[key] = value;
    return {
      provider: provider.id,
      name: provider.name,
      category: provider.category,
      auth: provider.auth,
      ready: provider.ready,
      status: row?.status ?? 'not_connected',
      statusReason: row?.status_reason ?? null,
      mode: row?.mode ?? 'mock',
      accountLabel: row?.account_label ?? null,
      credentialLast4: row?.credential_last4 ?? null,
      settings,
      connectedAt: row?.connected_at?.toISOString() ?? null,
      lastSyncedAt: row?.last_synced_at?.toISOString() ?? null,
      syncEveryMinutes: row?.sync_every_minutes ?? null,
      totalCounts: row?.total_counts ?? {},
      webhook: provider.webhook !== null,
      webhookUrl: row && provider.webhook ? `${this.config.apiPublicUrl}/v1/public/connector-webhooks/${row.id}` : null,
      hasWebhookSecret: !!row?.webhook_secret_encrypted,
      liveLocation: provider.location,
      objects: provider.objects.map((object) => ({ key: object.key, kind: object.kind, direction: object.direction, mappable: !!object.fields?.length })),
      credentialFields: provider.credentials.map((field) => ({ key: field.key, secret: field.secret, required: field.required, kind: field.kind ?? 'text' })),
    };
  }

  provider(id: string): ProviderDef {
    const provider = providerOf(id);
    if (!provider) throw ApiError.notFound();
    return provider;
  }

  private ready(id: string): ProviderDef {
    const provider = this.provider(id);
    if (!provider.ready) throw new ApiError(409, 'hub_connector_not_ready');
    return provider;
  }

  async row(client: pg.PoolClient, provider: string, lock = false): Promise<ConnectionRow | null> {
    return (await client.query<ConnectionRow>(`SELECT * FROM integrations.hub_connections WHERE provider = $1${lock ? ' FOR UPDATE' : ''}`, [provider])).rows[0] ?? null;
  }

  // ------------------------------------------------------------------ connecting

  /** Mode and the typed values: which are secret (sealed) and which are settings (shown). */
  private readInput(provider: ProviderDef, body: unknown, needSecrets: boolean): { mode: 'mock' | 'live'; secrets: Record<string, string>; settings: Record<string, string> } {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const values = (input.values && typeof input.values === 'object' && !Array.isArray(input.values) ? input.values : {}) as Record<string, unknown>;
    const problems: FieldProblem[] = [];
    const mode = input.mode ?? 'mock';
    if (mode !== 'mock' && mode !== 'live') problems.push({ field: 'mode', code: 'invalid_choice' });
    const secrets: Record<string, string> = {};
    const settings: Record<string, string> = {};
    for (const field of provider.credentials) {
      if (field.secret && !needSecrets) continue;
      const raw = values[field.key];
      const text = typeof raw === 'string' ? raw.trim() : '';
      if (!text) {
        if (field.required) problems.push({ field: `values.${field.key}`, code: 'field_required' });
        continue;
      }
      const max = field.kind === 'json' ? 8000 : 500;
      if (text.length > max) {
        problems.push({ field: `values.${field.key}`, code: 'field_too_long' });
        continue;
      }
      if (field.kind === 'url' && !/^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(text)) problems.push({ field: `values.${field.key}`, code: 'field_invalid' });
      else if (field.kind === 'json') {
        try {
          const parsed: unknown = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) problems.push({ field: `values.${field.key}`, code: 'field_invalid' });
        } catch {
          problems.push({ field: `values.${field.key}`, code: 'field_invalid' });
        }
      } else if (field.secret && (text.length < 8 || /\s/.test(text))) problems.push({ field: `values.${field.key}`, code: 'integration_key_invalid' });
      else if (!field.secret && /[\u0000-\u001f<>]/.test(text)) problems.push({ field: `values.${field.key}`, code: 'field_invalid' });
      if (field.secret) secrets[field.key] = text;
      else settings[field.key] = text;
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return { mode: mode as 'mock' | 'live', secrets, settings };
  }

  /** Live mode: not on a pilot site, the addresses pass the URL policy, the region allows the provider. */
  private async checkLive(client: pg.PoolClient, tenantId: string, provider: ProviderDef, mode: 'mock' | 'live', settings: Record<string, string>): Promise<void> {
    if (mode !== 'live') return;
    if (this.config.pilotMode) throw new ApiError(409, 'pilot_live_provider_refused');
    for (const field of provider.credentials) {
      if (field.kind !== 'url' || !settings[field.key]) continue;
      try {
        await checkAddress(settings[field.key]!, this.policy);
      } catch {
        throw ApiError.invalidFields([{ field: `values.${field.key}`, code: 'address_not_allowed' }]);
      }
    }
    if (!processingAllowed(connectorLocation(provider, 'live'), await regionSettings(client, tenantId))) throw new ApiError(409, 'hub_region_not_allowed');
  }

  /** Keys connectors: save the keys (sealed), test them, and on success start the first sync. */
  async connectWithKeys(company: CompanyContext, providerId: string, body: unknown): Promise<ConnectorDetail> {
    const provider = this.ready(providerId);
    if (provider.auth !== 'keys') throw new ApiError(409, 'hub_wrong_auth');
    const input = this.readInput(provider, body, true);
    const refusedReconnect = await this.database.inTenant(company.tenantId, async (client) => {
      await this.checkLive(client, company.tenantId, provider, input.mode, input.settings);
      const row = await this.ensureRow(client, provider, company.userId);
      const sealed = Object.keys(input.secrets).length ? this.box.seal(JSON.stringify(input.secrets), hubContext(company.tenantId, provider.id, 'credentials')) : null;
      const firstSecret = Object.values(input.secrets)[0];
      // A mock key with "wrong" in it is refused, so the hand test can see a refused credential.
      const refused = input.mode === 'mock' && Object.values(input.secrets).some((value) => /wrong/i.test(value));
      const candidate: Candidate = { mode: input.mode, settings: mergeSettings(provider, row.settings, input.settings), secrets: input.secrets, sealed, last4: firstSecret ? lastFour(firstSecret) : null, tokenExpiresAt: null };
      return this.finishConnect(client, company, provider, row, candidate, refused ? 'credential_rejected' : null, `${provider.name} (${input.mode === 'mock' ? 'mock' : input.settings[provider.credentials[0]?.key ?? ''] ?? provider.name})`, row.status === 'not_connected');
    });
    if (refusedReconnect) throw new ApiError(409, 'hub_reconnect_refused');
    return this.afterConnect(company, provider);
  }

  /** OAuth connectors: the authorise address (the local mock consent screen, or the provider's). */
  async startOAuth(company: CompanyContext, providerId: string, body: unknown, now = new Date()): Promise<{ authorizeUrl: string }> {
    const provider = this.ready(providerId);
    if (provider.auth !== 'oauth') throw new ApiError(409, 'hub_wrong_auth');
    const input = this.readInput(provider, body, false);
    const state = newOAuthState();
    await this.database.inTenant(company.tenantId, async (client) => {
      await this.checkLive(client, company.tenantId, provider, input.mode, input.settings);
      if (input.mode === 'live' && !this.liveApp(provider)) throw new ApiError(409, 'hub_live_app_missing');
      const row = await this.ensureRow(client, provider, company.userId);
      // The live row keeps its mode and settings until the callback succeeds (a reconnect that is
      // abandoned or refused changes nothing).
      await client.query(
        `UPDATE integrations.hub_connections SET pending_connect = $2, oauth_state_hash = $3, oauth_state_expires_at = $4,
            status = CASE WHEN status = 'connected' THEN status ELSE 'connecting' END, updated_by = $5, updated_at = now() WHERE id = $1`,
        [row.id, JSON.stringify({ mode: input.mode, settings: input.settings }), hashOAuthState(state), new Date(now.getTime() + OAUTH_STATE_MINUTES * 60_000), company.userId],
      );
    });
    if (input.mode === 'mock') return { authorizeUrl: `${this.config.webOrigin}/settings/connectors/mock/${provider.id}/authorize?state=${encodeURIComponent(state)}` };
    const app = this.liveApp(provider)!;
    const base = provider.oauth!.authorizeUrl.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(input.settings[key] ?? ''));
    const url = new URL(base);
    url.searchParams.set('client_id', app.clientId);
    url.searchParams.set('redirect_uri', `${this.config.webOrigin}/settings/connectors/callback`);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    if (provider.oauth!.scopes.length) url.searchParams.set('scope', provider.oauth!.scopes.join(' '));
    return { authorizeUrl: url.toString() };
  }

  /** The owner's app credentials for a provider's live OAuth (HUB_<PROVIDER>_CLIENT_ID / _SECRET in .env). */
  private liveApp(provider: ProviderDef): { clientId: string; clientSecret: string } | null {
    const name = provider.id.toUpperCase();
    const clientId = process.env[`HUB_${name}_CLIENT_ID`];
    const clientSecret = process.env[`HUB_${name}_CLIENT_SECRET`];
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }

  private signer(provider: string): MockCodeSigner {
    return new MockCodeSigner(this.signerKey, `hub:${provider}`);
  }

  /** The mock consent screen's Allow: a signed code for this state (the company must own the state). */
  async mockConsent(company: CompanyContext, providerId: string, body: unknown, now = new Date()): Promise<{ code: string }> {
    const provider = this.ready(providerId);
    const state = (body as { state?: unknown } | null)?.state;
    if (!plausibleOAuthState(state)) throw new ApiError(400, 'hub_oauth_state_invalid');
    const found = await this.database.inTenant(company.tenantId, async (client) =>
      (await client.query<{ id: string; mode: string }>(`SELECT id, coalesce(pending_connect->>'mode', mode) AS mode FROM integrations.hub_connections WHERE provider = $1 AND oauth_state_hash = $2 AND oauth_state_expires_at > $3`, [provider.id, hashOAuthState(state), now])).rows[0],
    );
    if (!found || found.mode !== 'mock') throw new ApiError(400, 'hub_oauth_state_invalid');
    const company_ = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ display_name: string }>('SELECT display_name FROM tenant.companies WHERE id = $1', [company.tenantId])).rows[0]?.display_name ?? '');
    return { code: this.signer(provider.id).issue(state, { account: `${company_} (${provider.name} mock)`.slice(0, 200) }, now) };
  }

  /** The callback: the state (one use, 15 minutes, this company) and the code → sealed tokens, test, first sync. */
  async finishOAuth(company: CompanyContext, body: unknown, now = new Date()): Promise<ConnectorDetail> {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const { state, code } = input;
    if (!plausibleOAuthState(state) || typeof code !== 'string' || code.length > 4000) throw new ApiError(400, 'hub_oauth_state_invalid');
    const target = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string; tenant_id: string }>('SELECT * FROM integrations.hub_oauth_target($1)', [hashOAuthState(state)])).rows[0]);
    // Another company's state, or an old one: nothing is said about which.
    if (!target || target.tenant_id !== company.tenantId) throw new ApiError(400, 'hub_oauth_state_invalid');
    let providerDef: ProviderDef | null = null;
    const refusedReconnect = await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<ConnectionRow>('SELECT * FROM integrations.hub_connections WHERE id = $1 FOR UPDATE', [target.id])).rows[0];
      if (!row) throw new ApiError(400, 'hub_oauth_state_invalid');
      const provider = this.ready(row.provider);
      providerDef = provider;
      // One use: the state is gone whatever happens next.
      await client.query('UPDATE integrations.hub_connections SET oauth_state_hash = NULL, oauth_state_expires_at = NULL, pending_connect = NULL WHERE id = $1', [row.id]);
      const pending = row.pending_connect ?? { mode: row.mode, settings: {} };
      const settings = mergeSettings(provider, row.settings, pending.settings ?? {});
      let tokens: { accessToken: string; refreshToken: string; expiresAt: Date };
      let account: string;
      if (pending.mode === 'mock') {
        const data = this.signer(provider.id).read<{ account: string }>(code, state, now);
        if (!data) throw new ApiError(400, 'hub_oauth_code_invalid');
        tokens = mockTokens(now);
        account = data.account;
      } else {
        // Live token exchange: written, not exercised here (no sandbox accounts, WD-259).
        tokens = await this.exchangeLive(provider, settings, code, now);
        account = provider.name;
      }
      const secrets = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
      const candidate: Candidate = { mode: pending.mode, settings, secrets, sealed: this.box.seal(JSON.stringify(secrets), hubContext(company.tenantId, provider.id, 'credentials')), last4: lastFour(tokens.accessToken), tokenExpiresAt: tokens.expiresAt };
      return this.finishConnect(client, company, provider, row, candidate, null, account, row.connected_at === null);
    });
    if (refusedReconnect) throw new ApiError(409, 'hub_reconnect_refused');
    return this.afterConnect(company, providerDef!);
  }

  private async exchangeLive(provider: ProviderDef, settings: Record<string, unknown>, code: string, now: Date): Promise<{ accessToken: string; refreshToken: string; expiresAt: Date }> {
    const app = this.liveApp(provider);
    if (!app || !provider.oauth) throw new ApiError(409, 'hub_live_app_missing');
    const url = provider.oauth.tokenUrl.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(String(settings[key] ?? '')));
    try {
      await checkAddress(url, this.policy);
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: `${this.config.webOrigin}/settings/connectors/callback` }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      const data = (await response.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
      if (!response.ok || !data.access_token) throw new Error('refused');
      return { accessToken: data.access_token, refreshToken: data.refresh_token ?? '', expiresAt: new Date(now.getTime() + (data.expires_in ?? 3600) * 1000) };
    } catch {
      throw new ApiError(400, 'hub_oauth_code_invalid');
    }
  }

  private async ensureRow(client: pg.PoolClient, provider: ProviderDef, userId: string): Promise<ConnectionRow> {
    const existing = await this.row(client, provider.id, true);
    if (existing) return existing;
    return (
      await client.query<ConnectionRow>(`INSERT INTO integrations.hub_connections (provider, mapping, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING *`, [provider.id, JSON.stringify(defaultMapping(provider)), userId])
    ).rows[0]!;
  }

  /**
   * Test the candidate credential; on success store it (mode, merged settings, sealed secret) and
   * mark connected, then the webhook secret, mock data, CDP source and audit. A failed first connect
   * is stored as Failed (to show why); a failed **reconnect** of a working connection changes
   * nothing on it and returns true (the caller then refuses with hub_reconnect_refused).
   */
  private async finishConnect(client: pg.PoolClient, company: CompanyContext, provider: ProviderDef, before: ConnectionRow, candidate: Candidate, refused: HubReason | null, account: string, first: boolean): Promise<boolean> {
    let reason: HubReason | null = refused;
    if (!reason && candidate.mode === 'live') {
      try {
        await new LiveClient(provider.id, candidate.secrets, this.policy).test();
      } catch (error) {
        reason = error instanceof ConnectorError ? error.reason : 'not_reachable';
      }
    }
    const ok = reason === null;
    const id = before.id;
    if (!ok && before.status === 'connected') {
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'connector', id, label: provider.name },
        after: { provider: provider.id, mode: candidate.mode, result: reason, kept: 'the current connection' },
      });
      return true;
    }
    await client.query(
      `UPDATE integrations.hub_connections SET mode = $8, settings = $9, credentials_encrypted = $10, credential_last4 = $11, token_expires_at = $12,
          status = $2, status_reason = $3, account_label = $4, connected_at = CASE WHEN $5 THEN coalesce(connected_at, now()) ELSE connected_at END,
          connected_by = CASE WHEN $5 THEN $6::uuid ELSE connected_by END,
          sync_every_minutes = CASE WHEN $5 THEN coalesce(sync_every_minutes, 60) ELSE sync_every_minutes END,
          mapping = CASE WHEN mapping = '{}'::jsonb THEN $7::jsonb ELSE mapping END, updated_by = $6, updated_at = now() WHERE id = $1`,
      [id, ok ? 'connected' : 'failed', reason, account, ok, company.userId, JSON.stringify(defaultMapping(provider)), candidate.mode, JSON.stringify(candidate.settings), candidate.sealed, candidate.last4, candidate.tokenExpiresAt],
    );
    if (ok && provider.webhook && !before.webhook_secret_encrypted) {
      await client.query('UPDATE integrations.hub_connections SET webhook_secret_encrypted = $2 WHERE id = $1', [id, this.box.seal(newSecret(), hubContext(company.tenantId, provider.id, 'webhook'))]);
    }
    if (ok) {
      await this.records.ensureCdpSource(client, id, provider);
      if (candidate.mode === 'mock') await this.seedMock(client, company.tenantId, provider);
    }
    await this.audit.record(client, {
      action: first ? 'create' : 'update',
      record: { type: 'connector', id, label: provider.name },
      ...(!first && { before: { mode: before.mode, status: before.status, keyEnding: before.credential_last4 } }),
      after: { provider: provider.id, mode: candidate.mode, status: ok ? 'connected' : 'failed', result: reason ?? 'connected', keyEnding: candidate.last4, settings: Object.keys(candidate.settings).join(', ') || null },
    });
    return false;
  }

  private async afterConnect(company: CompanyContext, provider: ProviderDef): Promise<ConnectorDetail> {
    const connected = await this.database.inTenant(company.tenantId, async (client) => (await this.row(client, provider.id))?.status === 'connected');
    if (connected && provider.objects.some((object) => object.direction === 'in' || object.direction === 'out')) await this.requestSync(company.tenantId, provider.id, 'connect', { id: company.userId, name: company.userName });
    return this.detail(company, provider.id);
  }

  /** The mock provider's starting records (once: connecting again keeps what it holds). */
  async seedMock(client: pg.PoolClient, tenantId: string, provider: ProviderDef, now = new Date()): Promise<void> {
    const emails = (await client.query<{ email: string }>(`SELECT email FROM contacts.contacts WHERE status = 'active' AND email IS NOT NULL AND erased_at IS NULL ORDER BY seq LIMIT 2`)).rows.map((row) => row.email);
    const currency = (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies WHERE id = $1', [tenantId])).rows[0]?.currency ?? 'INR';
    const records = mockSeed(provider.id, seedOf(tenantId, provider.id), emails, now, currency);
    if (!records.length) return;
    await client.query(
      `INSERT INTO integrations.hub_mock_objects (provider, object, external_id, data)
       SELECT $1, x.object, x.id, x.data FROM jsonb_to_recordset($2::jsonb) AS x(object text, id text, data jsonb, ord int) ORDER BY x.ord
       ON CONFLICT DO NOTHING`,
      [provider.id, JSON.stringify(records.map((record, ord) => ({ ...record, ord })))],
    );
  }

  /** The sealed secrets of a connection (for the client that sends them). */
  secrets(row: Pick<ConnectionRow, 'credentials_encrypted' | 'tenant_id' | 'provider'>): Record<string, string> {
    if (!row.credentials_encrypted) return {};
    try {
      return JSON.parse(this.box.open(row.credentials_encrypted, hubContext(row.tenant_id, row.provider, 'credentials'))) as Record<string, string>;
    } catch {
      throw new ConnectorError('secret_unreadable');
    }
  }

  /** OAuth tokens that run out within 5 minutes are refreshed (inside the sync's transaction). */
  async freshTokens(client: pg.PoolClient, row: ConnectionRow, now = new Date()): Promise<void> {
    const provider = this.provider(row.provider);
    if (provider.auth !== 'oauth' || !row.token_expires_at || row.token_expires_at.getTime() - now.getTime() > REFRESH_BEFORE_MS) return;
    const secrets = this.secrets(row);
    if (!secrets.refreshToken) throw new ConnectorError('token_refresh_failed');
    let tokens: { accessToken: string; refreshToken: string; expiresAt: Date };
    if (row.mode === 'mock') tokens = mockTokens(now);
    else {
      // Live refresh: written, not exercised here (WD-259).
      const app = this.liveApp(provider);
      if (!app || !provider.oauth) throw new ConnectorError('token_refresh_failed');
      try {
        const response = await fetch(provider.oauth.tokenUrl.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(String(row.settings[key] ?? ''))), {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: secrets.refreshToken, client_id: app.clientId, client_secret: app.clientSecret }),
          signal: AbortSignal.timeout(10_000),
          redirect: 'error',
        });
        const data = (await response.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
        if (!response.ok || !data.access_token) throw new Error('refused');
        tokens = { accessToken: data.access_token, refreshToken: data.refresh_token ?? secrets.refreshToken, expiresAt: new Date(now.getTime() + (data.expires_in ?? 3600) * 1000) };
      } catch {
        throw new ConnectorError('token_refresh_failed');
      }
    }
    await client.query('UPDATE integrations.hub_connections SET credentials_encrypted = $2, credential_last4 = $3, token_expires_at = $4 WHERE id = $1', [
      row.id,
      this.box.seal(JSON.stringify({ ...secrets, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }), hubContext(row.tenant_id, row.provider, 'credentials')),
      lastFour(tokens.accessToken),
      tokens.expiresAt,
    ]);
    row.token_expires_at = tokens.expiresAt;
  }

  // ------------------------------------------------------------------ managing

  async disconnect(company: CompanyContext, providerId: string): Promise<ConnectorDetail> {
    const provider = this.provider(providerId);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, provider.id, true);
      if (!row || row.status === 'not_connected') throw new ApiError(409, 'hub_not_connected');
      await client.query(
        `UPDATE integrations.hub_connections SET status = 'not_connected', status_reason = NULL, credentials_encrypted = NULL, credential_last4 = NULL, token_expires_at = NULL,
            webhook_secret_encrypted = NULL, oauth_state_hash = NULL, oauth_state_expires_at = NULL, sync_every_minutes = NULL, mock_failures = NULL, account_label = NULL,
            updated_by = $2, updated_at = now() WHERE id = $1`,
        [row.id, company.userId],
      );
      await client.query(`UPDATE integrations.hub_sync_runs SET status = 'failed', error_code = 'not_configured', finished_at = now() WHERE connection_id = $1 AND status IN ('waiting', 'retrying')`, [row.id]);
      // M22-08: chat links and unused link codes go with the connection.
      await client.query('DELETE FROM integrations.chat_links WHERE connection_id = $1', [row.id]);
      await client.query('DELETE FROM integrations.chat_link_codes WHERE connection_id = $1', [row.id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'connector', id: row.id, label: provider.name }, before: { status: row.status, mode: row.mode, keyEnding: row.credential_last4 }, after: { status: 'not_connected', credentials: 'erased' } });
    });
    return this.detail(company, provider.id);
  }

  async test(company: CompanyContext, providerId: string): Promise<ConnectorDetail> {
    const provider = this.provider(providerId);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, provider.id, true);
      if (!row || row.status === 'not_connected' || row.status === 'connecting') throw new ApiError(409, 'hub_not_connected');
      let reason: HubReason | null = null;
      try {
        this.secrets(row);
        if (row.mode === 'live') await new LiveClient(provider.id, this.secrets(row), this.policy).test();
        await this.freshTokens(client, row);
      } catch (error) {
        reason = error instanceof ConnectorError ? error.reason : 'not_reachable';
      }
      await client.query(`UPDATE integrations.hub_connections SET status = $2, status_reason = $3, updated_at = now() WHERE id = $1`, [row.id, reason ? 'failed' : 'connected', reason]);
      await this.audit.record(client, { action: 'test', record: { type: 'connector', id: row.id, label: provider.name }, after: { mode: row.mode, result: reason ?? 'connected' } });
    });
    return this.detail(company, provider.id);
  }

  async saveSchedule(company: CompanyContext, providerId: string, body: unknown): Promise<ConnectorDetail> {
    const provider = this.provider(providerId);
    const every = (body as { everyMinutes?: unknown } | null)?.everyMinutes;
    if (every !== null && !(SCHEDULES as readonly unknown[]).includes(every)) throw ApiError.invalidFields([{ field: 'everyMinutes', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, provider.id, true);
      if (!row || row.status === 'not_connected') throw new ApiError(409, 'hub_not_connected');
      await client.query('UPDATE integrations.hub_connections SET sync_every_minutes = $2, updated_by = $3, updated_at = now() WHERE id = $1', [row.id, every, company.userId]);
      await this.audit.record(client, { action: 'schedule', record: { type: 'connector', id: row.id, label: provider.name }, before: { syncEveryMinutes: row.sync_every_minutes }, after: { syncEveryMinutes: every as number | null } });
    });
    return this.detail(company, provider.id);
  }

  /** The mapping of one object: only the provider's fields, allowed targets, each target once, an email or phone mapped. */
  async saveMapping(company: CompanyContext, providerId: string, body: unknown): Promise<ConnectorDetail> {
    const provider = this.provider(providerId);
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const object = mappableObjects(provider).find((item) => item.key === input.object);
    if (!object) throw ApiError.invalidFields([{ field: 'object', code: 'invalid_choice' }]);
    const fields = input.fields && typeof input.fields === 'object' && !Array.isArray(input.fields) ? (input.fields as Record<string, unknown>) : null;
    if (!fields) throw ApiError.invalidFields([{ field: 'fields', code: 'field_required' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const custom = new Set((await client.query<{ key: string }>(`SELECT key FROM contacts.custom_fields WHERE status = 'active'`)).rows.map((row) => `custom:${row.key}`));
      const allowed = new Set<string>([...PERSON_TARGETS, ...custom]);
      const problems: FieldProblem[] = [];
      const next: Record<string, string | null> = {};
      const used = new Set<string>();
      for (const field of object.fields!) {
        const target = fields[field.key] ?? null;
        if (target !== null && (typeof target !== 'string' || !allowed.has(target))) {
          problems.push({ field: `fields.${field.key}`, code: 'invalid_choice' });
          continue;
        }
        if (target && used.has(target)) problems.push({ field: `fields.${field.key}`, code: 'hub_mapping_duplicate' });
        if (target) used.add(target);
        next[field.key] = target;
      }
      for (const key of Object.keys(fields)) if (!object.fields!.some((field) => field.key === key)) problems.push({ field: `fields.${key}`, code: 'invalid_choice' });
      if (!problems.length && !used.has('email') && !used.has('phone')) problems.push({ field: 'fields', code: 'hub_mapping_needs_identifier' });
      if (problems.length) throw ApiError.invalidFields(problems);
      const row = await this.row(client, provider.id, true);
      if (!row) throw new ApiError(409, 'hub_not_connected');
      const before = { ...defaultMapping(provider), ...row.mapping }[object.key] ?? {};
      await client.query(`UPDATE integrations.hub_connections SET mapping = mapping || jsonb_build_object($2::text, $3::jsonb), updated_by = $4, updated_at = now() WHERE id = $1`, [row.id, object.key, JSON.stringify(next), company.userId]);
      const changedBefore: Record<string, unknown> = {};
      const changedAfter: Record<string, unknown> = {};
      for (const key of Object.keys(next)) {
        if ((before[key] ?? null) === next[key]) continue;
        changedBefore[key] = before[key] ?? null;
        changedAfter[key] = next[key];
      }
      await this.audit.record(client, { action: 'update', record: { type: 'connector_mapping', id: row.id, label: `${provider.name} · ${object.key}` }, before: changedBefore, after: changedAfter });
    });
    return this.detail(company, provider.id);
  }

  /** A new webhook secret: shown this once, then only stored sealed. */
  async rollWebhookSecret(company: CompanyContext, providerId: string): Promise<{ secret: string }> {
    const provider = this.provider(providerId);
    if (!provider.webhook) throw new ApiError(409, 'hub_no_webhooks');
    const secret = newSecret();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, provider.id, true);
      if (!row || row.status === 'not_connected') throw new ApiError(409, 'hub_not_connected');
      await client.query('UPDATE integrations.hub_connections SET webhook_secret_encrypted = $2, updated_at = now() WHERE id = $1', [row.id, this.box.seal(secret, hubContext(company.tenantId, provider.id, 'webhook'))]);
      await this.audit.record(client, { action: 'rotate', record: { type: 'connector', id: row.id, label: provider.name }, after: { webhookSigning: 'replaced' } });
    });
    return { secret };
  }

  /** Mock only: the next tries fail on purpose (temporary: retried; credential: stops at once). */
  async simulateFailure(company: CompanyContext, providerId: string, body: unknown): Promise<ConnectorDetail> {
    const provider = this.provider(providerId);
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const kind = input.kind;
    const times = input.times ?? 2;
    if ((kind !== 'temporary' && kind !== 'credential' && kind !== null) || !Number.isInteger(times) || (times as number) < 1 || (times as number) > 10) throw ApiError.invalidFields([{ field: 'kind', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, provider.id, true);
      if (!row || row.status === 'not_connected') throw new ApiError(409, 'hub_not_connected');
      if (row.mode !== 'mock') throw new ApiError(409, 'integration_mock_only');
      await client.query('UPDATE integrations.hub_connections SET mock_failures = $2 WHERE id = $1', [row.id, kind === null ? null : JSON.stringify({ remaining: times, kind })]);
    });
    return this.detail(company, provider.id);
  }

  // ------------------------------------------------------------------ syncs

  /**
   * Adds a sync run and its job (the job's idempotency key is the run, and only one run per
   * connection may be open, so a double click or the schedule never runs two at once).
   */
  async requestSync(tenantId: string, providerId: string, trigger: 'manual' | 'schedule' | 'connect', by: { id: string; name: string } | null): Promise<{ runId: string; created: boolean }> {
    const provider = this.provider(providerId);
    return this.database.inTenant(tenantId, async (client) => {
      const row = await this.row(client, provider.id, true);
      if (!row || (row.status !== 'connected' && row.status !== 'failed')) throw new ApiError(409, 'hub_not_connected');
      const open = (await client.query<{ id: string }>(`SELECT id FROM integrations.hub_sync_runs WHERE connection_id = $1 AND status IN ('waiting', 'running', 'retrying')`, [row.id])).rows[0];
      if (open) return { runId: open.id, created: false };
      const run = (
        await client.query<{ id: string }>(`INSERT INTO integrations.hub_sync_runs (connection_id, trigger, requested_by, requested_by_name) VALUES ($1, $2, $3, $4) RETURNING id`, [row.id, trigger, by?.id ?? null, by?.name.slice(0, 200) ?? null])
      ).rows[0]!;
      const job = await this.jobs.enqueue({ type: SYNC_JOB, tenantId, payload: { runId: run.id }, idempotencyKey: `hub-sync:${run.id}`, maxAttempts: 5 }, client);
      await client.query('UPDATE integrations.hub_sync_runs SET job_id = $2 WHERE id = $1', [run.id, job.id]);
      await client.query('UPDATE integrations.hub_connections SET last_sync_requested_at = now() WHERE id = $1', [row.id]);
      return { runId: run.id, created: true };
    });
  }

  async syncNow(company: CompanyContext, providerId: string): Promise<ConnectorDetail & { runId: string; created: boolean }> {
    const result = await this.requestSync(company.tenantId, providerId, 'manual', { id: company.userId, name: company.userName });
    return { ...(await this.detail(company, providerId)), ...result };
  }

  /** The schedule: every company's due connections get a run (hub.schedule loop, every minute). */
  async scheduleDue(): Promise<number> {
    const companies = (await this.database.pool.query<{ id: string }>('SELECT integrations.hub_due_companies() AS id')).rows;
    let added = 0;
    for (const { id } of companies) {
      const due = await this.database.inTenant(id, async (client) =>
        (
          await client.query<{ provider: string }>(
            `SELECT provider FROM integrations.hub_connections WHERE status = 'connected' AND sync_every_minutes IS NOT NULL
               AND (last_sync_requested_at IS NULL OR last_sync_requested_at <= now() - make_interval(mins => sync_every_minutes))`,
          )
        ).rows,
      );
      for (const { provider } of due) {
        if (!providerOf(provider)?.ready) continue;
        try {
          if ((await this.requestSync(id, provider, 'schedule', null)).created) added += 1;
        } catch {
          // A connection changed in between: next minute.
        }
      }
    }
    return added;
  }

  actorOf(run: { requested_by: string | null; requested_by_name: string | null }): AuditActor {
    return run.requested_by ? { type: 'user', id: run.requested_by, name: run.requested_by_name ?? '' } : SYSTEM;
  }
}

function mockTokens(now: Date): { accessToken: string; refreshToken: string; expiresAt: Date } {
  return { accessToken: `mock_at_${randomBytes(18).toString('base64url')}`, refreshToken: `mock_rt_${randomBytes(18).toString('base64url')}`, expiresAt: new Date(now.getTime() + TOKEN_HOURS * 3_600_000) };
}

function newSecret(): string {
  return `whhook_${randomBytes(24).toString('base64url')}`;
}
