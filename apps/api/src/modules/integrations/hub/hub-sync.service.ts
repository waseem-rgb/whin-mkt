// M22-01: the sync engine and the provider webhooks.
// - A sync run is a job (hub.sync) in the job queue (M19-02): it runs in the company's transaction,
//   pulls each object since its cursor, applies the records and moves the cursors, all or nothing.
//   A temporary failure (no answer, 429, 5xx) is tried again with the queue's back-off up to 5
//   tries; a refused credential or missing permission stops at once and marks the connector Failed.
// - The hub.schedule loop (registerLoop, every minute) adds runs for connections that are due.
// - A provider webhook is checked with the provider's own signature scheme, kept once per event id,
//   and applied like a sync page, in one transaction.
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../../config.module.js';
import type { AppConfig } from '../../../config.js';
import { Database } from '../../../database/database.js';
import { ApiError } from '../../../errors/api-error.js';
import { registerJobHandler } from '../../../background/jobs.js';
import { registerLoop } from '../../../background/loops.js';
import { AuditService, SYSTEM } from '../../audit/audit.service.js';
import type { CompanyContext } from '../../identity/session-context.js';
import { companyActive } from '../../platform/site-settings.js';
import { processingAllowed, regionSettings } from '../../tenant/data-region.js';
import { countCall, peekCalls, WEBHOOK_LIMITS } from '../webhook-limits.js';
import { connectorLocation, defaultMapping, type ObjectDef, type ProviderDef } from './catalogue.js';
import { type ConnectorClient, ConnectorError, LiveClient, MockClient, type RemoteRecord, WEBHOOK_PARSERS, type ParsedWebhook } from './connector-client.js';
import { type ApplyContext, type Counts, HubRecordsService } from './hub-records.service.js';
import { type ConnectionRow, hubContext, HubService, SYNC_JOB } from './hub.service.js';
import { ACTIVITY, seedOf } from './mock-data.js';
import { type HeaderReader, signatureHeaders, verifySignature } from './signatures.js';

/** Providers whose webhook body is the record itself, with no event id of its own. */
const RECORD_BODIES = new Set(['shopify', 'woocommerce', 'magento', 'razorpay']);
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TRIES = 5;
const PAGE = 100;
const MAX_PAGES = 20;

/** Objects sent out (contacts to a CRM, conversions to GA4, rows to a warehouse): their handler. */
export type OutHandler = (context: ApplyContext, remote: ConnectorClient, cursor: string | null) => Promise<{ counts: Counts; cursor: string | null }>;
/** A provider whose webhooks are not records (Segment's events, Slack's commands): its own handling. */
export type WebhookHandler = (input: { client: pg.PoolClient; tenantId: string; row: ConnectionRow; provider: ProviderDef; raw: Buffer; body: unknown; now: Date }) => Promise<Counts>;
/** Turns a webhook body into what to apply, for providers whose webhook is not JSON (Slack's forms). */
export type BodyReader = (raw: Buffer, contentType: string) => unknown;

type RunRow = { id: string; connection_id: string; status: string; trigger: string; requested_by: string | null; requested_by_name: string | null };

function addCounts(into: Record<string, Counts>, key: string, counts: Counts): void {
  const current = (into[key] ??= {});
  for (const [name, value] of Object.entries(counts)) current[name] = (current[name] ?? 0) + value;
}

@Injectable()
export class HubSyncService implements OnModuleInit {
  private readonly logger = new Logger('HubSync');
  private readonly outHandlers = new Map<string, OutHandler>();
  private readonly webhookHandlers = new Map<string, WebhookHandler>();
  private readonly bodyReaders = new Map<string, BodyReader>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(HubService) private readonly hub: HubService,
    @Inject(HubRecordsService) private readonly records: HubRecordsService,
  ) {}

  onModuleInit(): void {
    registerJobHandler({ type: SYNC_JOB, maxAttempts: MAX_TRIES, run: async (payload, context) => this.runJob(String(payload.runId ?? ''), context.client as pg.PoolClient, context.tenantId!, context.attempt) });
    registerLoop({ name: 'hub.schedule', everyMs: 60_000, firstAfterMs: 30_000, run: () => this.hub.scheduleDue() });
  }

  registerOut(kind: string, handler: OutHandler): void {
    this.outHandlers.set(kind, handler);
  }

  registerWebhook(provider: string, handler: WebhookHandler, reader?: BodyReader): void {
    this.webhookHandlers.set(provider, handler);
    if (reader) this.bodyReaders.set(provider, reader);
  }

  private async context(client: pg.PoolClient, tenantId: string, row: ConnectionRow, provider: ProviderDef, object: ObjectDef, cdpSourceId: string, now: Date): Promise<ApplyContext> {
    const company = (await client.query<{ country: string; currency: string }>('SELECT country, currency FROM tenant.companies WHERE id = $1', [tenantId])).rows[0]!;
    const mapping = { ...defaultMapping(provider), ...row.mapping }[object.key] ?? {};
    return { client, tenantId, connectionId: row.id, provider, object, mapping, cdpSourceId, country: company.country, currency: company.currency, now };
  }

  /** A short transaction of its own: a run's state that must stay when the job's transaction rolls back. */
  private markRun(tenantId: string, runId: string, set: { status: string; tries?: number; errorCode?: string | null; started?: boolean }): Promise<void> {
    return this.database.inTenant(tenantId, async (client) => {
      await client.query(
        `UPDATE integrations.hub_sync_runs SET status = $2, tries = coalesce($3, tries), error_code = CASE WHEN $4::boolean THEN $5 ELSE error_code END,
            started_at = CASE WHEN $6 THEN coalesce(started_at, now()) ELSE started_at END WHERE id = $1`,
        [runId, set.status, set.tries ?? null, set.errorCode !== undefined, set.errorCode ?? null, set.started ?? false],
      );
    });
  }

  /** The hub.sync job: one run, all or nothing. */
  async runJob(runId: string, client: pg.PoolClient, tenantId: string, attempt: number, now = new Date()): Promise<Record<string, Counts> | null> {
    if (!UUID.test(runId)) return null;
    const run = (await client.query<RunRow>('SELECT * FROM integrations.hub_sync_runs WHERE id = $1', [runId])).rows[0];
    if (!run || run.status === 'done' || run.status === 'failed') return null;
    const row = (await client.query<ConnectionRow>('SELECT * FROM integrations.hub_connections WHERE id = $1', [run.connection_id])).rows[0];
    const provider = row ? this.hub.provider(row.provider) : null;
    if (!row || !provider || (row.status !== 'connected' && row.status !== 'failed')) {
      await client.query(`UPDATE integrations.hub_sync_runs SET status = 'failed', error_code = 'not_configured', finished_at = now() WHERE id = $1`, [runId]);
      return null;
    }
    await this.markRun(tenantId, runId, { status: 'running', tries: attempt, started: true });
    // Mock practice failures are used up in their own transaction (a retried try must not undo it).
    let practice: ConnectorError | null = null;
    if (row.mode === 'mock' && row.mock_failures && row.mock_failures.remaining > 0) {
      practice = new ConnectorError(row.mock_failures.kind === 'credential' ? 'credential_rejected' : 'temporary_failure');
      await this.database.inTenant(tenantId, (other) =>
        other.query(`UPDATE integrations.hub_connections SET mock_failures = CASE WHEN (mock_failures->>'remaining')::int > 1 THEN jsonb_set(mock_failures, '{remaining}', to_jsonb((mock_failures->>'remaining')::int - 1)) END WHERE id = $1`, [row.id]),
      );
    }
    await client.query('SAVEPOINT hub_sync');
    try {
      if (practice) throw practice;
      const counts = await this.syncAll(client, tenantId, row, provider, now);
      await client.query('RELEASE SAVEPOINT hub_sync');
      await client.query(`UPDATE integrations.hub_sync_runs SET status = 'done', tries = $2, counts = $3, error_code = NULL, finished_at = now() WHERE id = $1`, [runId, attempt, JSON.stringify(counts)]);
      await this.audit.record(client, { action: 'sync', actor: this.hub.actorOf(run), record: { type: 'connector', id: row.id, label: provider.name }, after: { trigger: run.trigger, result: 'done', tries: attempt, ...flatCounts(counts) } });
      return counts;
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT hub_sync');
      const reason = error instanceof ConnectorError ? error.reason : 'temporary_failure';
      const temporary = !(error instanceof ConnectorError) || error.temporary;
      if (!(error instanceof ConnectorError)) this.logger.warn(`Sync of ${provider.id} failed: ${(error as Error).message.split('\n')[0]}`);
      if (temporary && attempt < MAX_TRIES) {
        await this.markRun(tenantId, runId, { status: 'retrying', tries: attempt, errorCode: reason });
        throw error instanceof ConnectorError ? new Error(`Connector ${provider.id}: ${reason}`) : error;
      }
      await client.query(`UPDATE integrations.hub_sync_runs SET status = 'failed', tries = $2, error_code = $3, finished_at = now() WHERE id = $1`, [runId, attempt, reason]);
      await client.query(`UPDATE integrations.hub_connections SET status = 'failed', status_reason = $2, updated_at = now() WHERE id = $1`, [row.id, reason]);
      await this.audit.record(client, { action: 'sync', actor: this.hub.actorOf(run), record: { type: 'connector', id: row.id, label: provider.name }, after: { trigger: run.trigger, result: reason, tries: attempt, status: 'failed' } });
      return null;
    }
  }

  private async remote(client: pg.PoolClient, tenantId: string, row: ConnectionRow, provider: ProviderDef): Promise<ConnectorClient> {
    if (row.mode === 'mock') {
      this.hub.secrets(row);
      return new MockClient(client, provider.id, row.account_label ?? provider.name);
    }
    if (this.config.pilotMode) throw new ConnectorError('not_configured');
    if (!processingAllowed(connectorLocation(provider, 'live'), await regionSettings(client, tenantId))) throw new ConnectorError('region_not_allowed');
    return new LiveClient(provider.id, this.hub.secrets(row), this.hub.policy);
  }

  private async syncAll(client: pg.PoolClient, tenantId: string, row: ConnectionRow, provider: ProviderDef, now: Date): Promise<Record<string, Counts>> {
    await this.hub.freshTokens(client, row, now);
    const remote = await this.remote(client, tenantId, row, provider);
    await remote.test();
    const cdpSourceId = await this.records.ensureCdpSource(client, row.id, provider);
    const cursors = { ...row.cursors };
    const counts: Record<string, Counts> = {};
    for (const object of provider.objects) {
      const context = await this.context(client, tenantId, row, provider, object, cdpSourceId, now);
      if (object.direction === 'in') {
        if (!this.records.handles(object.kind)) continue;
        for (let page = 0; page < MAX_PAGES; page++) {
          const pulled = await remote.pull(object.key, cursors[object.key] ?? null, PAGE);
          if (pulled.items.length) addCounts(counts, object.key, await this.records.apply(context, pulled.items));
          if (pulled.nextCursor) cursors[object.key] = pulled.nextCursor;
          if (!pulled.hasMore) break;
        }
        counts[object.key] ??= { received: 0 };
      } else {
        const handler = this.outHandlers.get(object.kind);
        if (!handler) continue;
        const sent = await handler(context, remote, cursors[object.key] ?? null);
        addCounts(counts, object.key, sent.counts);
        if (sent.cursor) cursors[object.key] = sent.cursor;
      }
    }
    const totals = { ...row.total_counts };
    for (const [key, value] of Object.entries(counts)) {
      const current = { ...(totals[key] ?? {}) };
      for (const [name, count] of Object.entries(value)) current[name] = (current[name] ?? 0) + count;
      totals[key] = current;
    }
    await client.query(`UPDATE integrations.hub_connections SET status = 'connected', status_reason = NULL, last_synced_at = $2, cursors = $3, total_counts = $4 WHERE id = $1`, [row.id, now, JSON.stringify(cursors), JSON.stringify(totals)]);
    return counts;
  }

  // ------------------------------------------------------------------ webhooks

  private async limit(key: string, max: number, count = true): Promise<void> {
    const check = count ? await countCall(this.database.pool, key, max) : await peekCalls(this.database.pool, key, max);
    if (!check.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(check.retryAfterSeconds) });
  }

  /**
   * POST /v1/public/connector-webhooks/:connectionId. No session: the connection's own secret and the
   * provider's scheme prove the sender. A bad signature stores nothing and counts against the sender.
   */
  async receiveWebhook(connectionId: string, raw: Buffer, header: HeaderReader, request: { method: string; path: string; contentType: string; clientIp: string | null }, now = new Date()): Promise<{ received: true; duplicate: boolean }> {
    if (request.clientIp) await this.limit(`hub-webhook-ip:${request.clientIp}`, WEBHOOK_LIMITS.perAddress);
    if (!UUID.test(connectionId)) throw new ApiError(401, 'webhook_signature_invalid');
    const target = await this.database.inTenant(NO_COMPANY, async (client) =>
      (await client.query<{ id: string; tenant_id: string; provider: string; mode: string; webhook_secret_encrypted: string | null }>('SELECT * FROM integrations.hub_webhook_target($1)', [connectionId])).rows[0],
    );
    if (!target?.webhook_secret_encrypted) throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, target.tenant_id))) throw ApiError.notFound();
    const provider = this.hub.provider(target.provider);
    if (!provider.webhook) throw new ApiError(401, 'webhook_signature_invalid');
    const failures = `hub-webhook-failed:${request.clientIp ?? 'unknown'}:${target.id}`;
    await this.limit(failures, WEBHOOK_LIMITS.failedPerAddress, false);
    let secret: string;
    try {
      secret = this.hub.box.open(target.webhook_secret_encrypted, hubContext(target.tenant_id, provider.id, 'webhook'));
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const verdict = verifySignature(provider.webhook, secret, raw, header, { method: request.method, url: `${this.config.apiPublicUrl}${request.path}` }, now);
    if (!verdict.ok) {
      await this.limit(failures, WEBHOOK_LIMITS.failedPerAddress);
      throw new ApiError(401, verdict.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    }
    await this.limit(`hub-webhook-connection:${target.id}`, WEBHOOK_LIMITS.perConnection);

    const reader = this.bodyReaders.get(provider.id);
    let body: unknown;
    try {
      body = reader ? reader(raw, request.contentType) : JSON.parse(raw.toString('utf8'));
    } catch {
      throw new ApiError(400, 'webhook_body_invalid');
    }
    const custom = this.webhookHandlers.get(provider.id);
    const parsed: ParsedWebhook | null = custom ? { eventId: null, topic: provider.id, items: [] } : (WEBHOOK_PARSERS[provider.id]?.(body, header) ?? null);
    if (!parsed) throw new ApiError(400, 'webhook_body_invalid');
    const eventId = webhookEventId(provider.id, parsed, header, body, raw);

    return this.database.inTenant(target.tenant_id, async (client) => {
      const inserted = await client.query(`INSERT INTO integrations.hub_webhook_events (connection_id, event_id, topic, status) VALUES ($1, $2, $3, 'processed') ON CONFLICT (connection_id, event_id) DO NOTHING`, [target.id, eventId, parsed.topic.slice(0, 80)]);
      if (!inserted.rowCount) return { received: true as const, duplicate: true };
      const row = (await client.query<ConnectionRow>('SELECT * FROM integrations.hub_connections WHERE id = $1', [target.id])).rows[0]!;
      const counts: Record<string, Counts> = {};
      let status: 'processed' | 'ignored' | 'failed' = 'processed';
      await client.query('SAVEPOINT hub_webhook');
      try {
        if (custom) addCounts(counts, provider.id, await custom({ client, tenantId: target.tenant_id, row, provider, raw, body, now }));
        else if (!parsed.items.length) status = 'ignored';
        else {
          const remote = row.mode === 'mock' ? new MockClient(client, provider.id, row.account_label ?? provider.name) : null;
          const cdpSourceId = await this.records.ensureCdpSource(client, row.id, provider);
          const byObject = new Map<string, RemoteRecord[]>();
          for (const item of parsed.items) {
            const data = item.data ?? (remote ? (await remote.get(item.object, item.id))?.data : undefined);
            if (!data) continue;
            const list = byObject.get(item.object) ?? [];
            list.push({ id: item.id, data, updatedAt: now.toISOString() });
            byObject.set(item.object, list);
          }
          for (const [key, list] of byObject) {
            const object = provider.objects.find((candidate) => candidate.key === key && candidate.direction === 'in');
            if (!object) continue;
            addCounts(counts, key, await this.records.apply(await this.context(client, target.tenant_id, row, provider, object, cdpSourceId, now), list));
          }
          if (!byObject.size) status = 'ignored';
        }
        await client.query('RELEASE SAVEPOINT hub_webhook');
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT hub_webhook');
        this.logger.warn(`Webhook of ${provider.id} not applied (${(error as Error).name})`);
        status = 'failed';
      }
      await client.query('UPDATE integrations.hub_webhook_events SET status = $3, counts = $4 WHERE connection_id = $1 AND event_id = $2', [target.id, eventId, status, JSON.stringify(counts)]);
      await this.audit.record(client, { action: 'receive', actor: SYSTEM, record: { type: 'connector', id: target.id, label: provider.name }, after: { eventId, topic: parsed.topic, status, ...flatCounts(counts) } });
      return { received: true as const, duplicate: false };
    });
  }

  /**
   * Mock only: the provider gets new activity (a new person, order, payment or ticket) and, when it
   * sends webhooks, signs and sends the event through the same public check a real one goes through.
   */
  async sampleActivity(company: CompanyContext, providerId: string, now = new Date()): Promise<{ records: number; webhook: { eventId: string; duplicate: boolean } | null }> {
    const provider = this.hub.provider(providerId);
    const builder = ACTIVITY[provider.id];
    if (!builder) throw new ApiError(409, 'hub_connector_not_ready');
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.hub.row(client, provider.id);
      if (!row || row.status === 'not_connected' || row.status === 'connecting') throw new ApiError(409, 'hub_not_connected');
      if (row.mode !== 'mock') throw new ApiError(409, 'integration_mock_only');
      const count = Number((await client.query<{ n: string }>('SELECT count(*) AS n FROM integrations.hub_mock_objects WHERE provider = $1', [provider.id])).rows[0]!.n);
      const currency = (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies WHERE id = $1', [company.tenantId])).rows[0]?.currency ?? 'INR';
      const reuseEmails = (await client.query<{ email: string }>(`SELECT email FROM contacts.contacts WHERE status = 'active' AND email IS NOT NULL AND erased_at IS NULL ORDER BY seq LIMIT 2`)).rows.map((one) => one.email);
      const made = builder({ provider: provider.id, seed: seedOf(company.tenantId, provider.id), now, currency, count, reuseEmails });
      for (const record of made.records) {
        await client.query(
          `INSERT INTO integrations.hub_mock_objects (provider, object, external_id, data) VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, provider, object, external_id) DO UPDATE SET data = EXCLUDED.data, seq = nextval('integrations.hub_mock_objects_seq_seq'), updated_at = now()`,
          [provider.id, record.object, record.id, JSON.stringify(record.data)],
        );
      }
      await this.audit.record(client, { action: 'send', record: { type: 'connector', id: row.id, label: provider.name }, after: { mockActivity: made.records.map((record) => record.object).join(', '), webhook: made.webhook?.topic ?? null } });
      const secret = row.webhook_secret_encrypted ? this.hub.box.open(row.webhook_secret_encrypted, hubContext(company.tenantId, provider.id, 'webhook')) : null;
      return { row, made, secret };
    });
    let webhook: { eventId: string; duplicate: boolean } | null = null;
    if (prepared.made.webhook && prepared.secret && provider.webhook) {
      const body = JSON.stringify(prepared.made.webhook.body);
      const path = `/v1/public/connector-webhooks/${prepared.row.id}`;
      const headers: Record<string, string> = { ...prepared.made.webhook.headers, ...signatureHeaders(provider.webhook, prepared.secret, body, { method: 'POST', url: `${this.config.apiPublicUrl}${path}` }, now) };
      const reader: HeaderReader = (name) => headers[name.toLowerCase()];
      const result = await this.receiveWebhook(prepared.row.id, Buffer.from(body), reader, { method: 'POST', path, contentType: 'application/json', clientIp: null }, now);
      webhook = { eventId: eventIdFrom(provider.id, reader, prepared.made.webhook.body) ?? `sha256:${createHash('sha256').update(body).digest('hex')}`, duplicate: result.duplicate };
    }
    return { records: prepared.made.records.length, webhook };
  }
}

/**
 * The provider's event id, from the signed body only. Delivery-id headers (Shopify, WooCommerce,
 * Razorpay, Magento, Zendesk) are not covered by the signature, so a replay could change them;
 * without an id in the body the event is known by the SHA-256 of the signed body itself.
 */
function eventIdFrom(provider: string, _header: HeaderReader, body: unknown): string | null {
  // Store and payment webhooks carry the record itself (its id is the order's, not the event's).
  if (RECORD_BODIES.has(provider)) return null;
  if (Array.isArray(body) && body[0] && typeof body[0] === 'object') {
    const id = (body[0] as Record<string, unknown>).eventId;
    if (typeof id === 'number' || typeof id === 'string') return `${provider}:${id}`;
  }
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const id = (body as Record<string, unknown>).id ?? (body as Record<string, unknown>).messageId;
    if (typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(id)) return id;
  }
  return null;
}

/** The id a webhook is kept once under: the body's own event id, else the hash of the signed body. */
export function webhookEventId(provider: string, parsed: Pick<ParsedWebhook, 'eventId'>, header: HeaderReader, body: unknown, raw: Buffer): string {
  return (parsed.eventId ?? eventIdFrom(provider, header, body) ?? `sha256:${createHash('sha256').update(raw).digest('hex')}`).slice(0, 200);
}

/** { contacts: { created: 2 } } → { "contacts.created": 2 } (the audit log keeps flat values). */
function flatCounts(counts: Record<string, Counts>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [object, values] of Object.entries(counts)) for (const [name, value] of Object.entries(values)) if (value) out[`${object}.${name}`] = value;
  return out;
}
