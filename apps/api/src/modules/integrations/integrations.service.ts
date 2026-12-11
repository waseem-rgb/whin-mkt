import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import {
  type CrmLink,
  type Cursor,
  type FinanceLink,
  type Mode,
  MODES,
  type Page,
  type ReasonCode,
  SYNC_TYPES,
  type SyncType,
  type System,
  type TestOutcome,
} from './link-types.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { LiveCrmLink, LiveFinanceLink, LiveListError, type LiveSettings } from './live-links.js';
import { mockEvent } from './mock/mock-events.js';
import { MockCrmLink, MockFinanceLink } from './mock/mock-links.js';
import { reasonMessage } from './reason-messages.js';
import { lastFour, SecretBox } from './secret-box.js';
import { AddressNotAllowed, checkAddress, type UrlPolicyOptions } from './url-policy.js';
import { countCall, peekCalls, WEBHOOK_LIMITS } from './webhook-limits.js';
import { signWebhookBody, verifyWebhookSignature } from './webhook-signature.js';
import { companyActive } from '../platform/site-settings.js';

export type ConnectionStatus = 'not_connected' | 'connected' | 'failed';

/** What the API shows of a connection: never the key or the webhook secret themselves. */
export type ConnectionView = {
  system: System;
  /** Null until the owner saves the connection for the first time. */
  id: string | null;
  mode: Mode;
  baseUrl: string | null;
  apiKeyLast4: string | null;
  hasWebhookSecret: boolean;
  /** Where the other system sends its webhooks (on the API's public address). */
  /** Where the other system sends its webhooks: the API's public address + path. */
  webhookUrl: string | null;
  status: ConnectionStatus;
  statusReason: ReasonCode | null;
  statusMessage: string | null;
  lastTestedAt: string | null;
  lastSyncedAt: string | null;
  lastSyncCounts: Record<string, number>;
  totalCounts: Record<string, number>;
  eventsReceived: number;
  lastEventAt: string | null;
  updatedAt: string | null;
};

export type TestResult = { ok: boolean; reason: ReasonCode; message: string; testedAt: string; connection: ConnectionView };
export type SyncResult = {
  ok: boolean;
  reason: ReasonCode;
  message: string;
  counts: Record<string, number>;
  /** M01 system test MF-3: items a module did not store, per data type and reason (e.g. { contacts: { erased: 2 } }). */
  skipped: Record<string, Record<string, number>>;
  connection: ConnectionView;
};
/** What a sync handler may report back: items it skipped, per reason. */
export type SyncHandlerResult = void | { skippedErased?: number };
/** A received event: its thin data (ids, numbers, amounts) as the sender sent it. */
export type InboxEvent = { eventId: string; type: string; status: string; occurredAt: string | null; receivedAt: string; data?: object };

export type ConnectionInput = { mode: Mode; baseUrl: string | null; apiKey: string | null | undefined };

type ConnectionRow = {
  id: string;
  tenant_id: string;
  system: System;
  mode: Mode;
  base_url: string | null;
  credential_encrypted: string | null;
  credential_last4: string | null;
  webhook_secret_encrypted: string | null;
  status: ConnectionStatus;
  status_reason: ReasonCode | null;
  last_tested_at: Date | null;
  last_synced_at: Date | null;
  last_sync_counts: Record<string, number>;
  total_counts: Record<string, number>;
  sync_cursors: Record<string, string>;
  updated_at: Date;
  events_received: string;
  last_event_at: Date | null;
};

const CONNECTION_SELECT = `
  SELECT c.*,
    (SELECT count(*) FROM integrations.inbox_events e WHERE e.connection_id = c.id) AS events_received,
    (SELECT max(received_at) FROM integrations.inbox_events e WHERE e.connection_id = c.id) AS last_event_at
  FROM integrations.connections c`;

/** M08-05: applies one inbound event inside the transaction that stores it. */
export type InboundHandler = (client: pg.PoolClient, tenantId: string, event: { id: string; type: string; data: Record<string, unknown> }, now: Date) => Promise<void>;

/** "No company": the webhook lookup runs with no company open (see the webhook_lookup policy). */
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';

/** Event types each system may send us (docs/integrations/*.md); others are stored as ignored. */
export const INBOUND_EVENT_TYPES: Record<System, readonly string[]> = {
  finance: [
    'ping',
    'invoice.posted',
    'invoice.written_off',
    'payment.posted',
    'payment.voided',
    'credit_note.posted',
    'bill.posted',
    'vendor_payment.posted',
    'purchase_order.issued',
    'expense.posted',
    'payment_link.paid',
    'contact.created',
    'contact.updated',
  ],
  crm: ['ping', 'contact.created', 'contact.updated', 'company.created', 'company.updated', 'lead.accepted', 'lead.rejected', 'deal.stage_changed', 'task.completed'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * M00-10: the links to WHIN-Finance and WHIN-CRM of each company: settings, test, sync status and
 * the webhook inbox. Later stories get a ready link with `finance(tenantId)` / `crm(tenantId)`.
 */
@Injectable()
export class IntegrationsService {
  private readonly box: SecretBox;
  private readonly policy: UrlPolicyOptions;
  private readonly logger = new Logger('Integrations');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CountryPacksService) private readonly countryPacks: CountryPacksService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
    this.policy = { production: config.nodeEnv === 'production', allowPrivateHosts: config.integrationsAllowPrivateHosts };
  }

  /** Live settings: the address is checked again by the URL policy before every call. */
  private live(row: ConnectionRow, apiKey: string | null): LiveSettings {
    return { baseUrl: row.base_url, apiKey, policy: this.policy, log: (message) => this.logger.warn(message) };
  }

  /** The tax label of the company's country pack (GST, VAT), for the mock's sample documents. */
  private taxLabelOf = (country: string): string => {
    try {
      return this.countryPacks.get(country).tax.label;
    } catch {
      return 'Tax';
    }
  };

  // ------------------------------------------------------------ links for later stories

  private readonly syncHandlers = new Map<string, (tenantId: string, items: unknown[]) => Promise<SyncHandlerResult>>();

  /**
   * M01-01: a module stores what "Sync now" pulls of one data type (e.g. CRM contacts). The
   * handler runs for each page, after the page is fetched.
   */
  onSynced(system: System, type: SyncType, handler: (tenantId: string, items: unknown[]) => Promise<SyncHandlerResult>): void {
    this.syncHandlers.set(`${system}:${type}`, handler);
  }

  /** The company's Finance link: the mock in mock mode (also before anything is saved), else live. */
  async finance(tenantId: string): Promise<FinanceLink> {
    const row = await this.row(tenantId, 'finance');
    const apiKey = row ? this.readKey(row) : null;
    // Pilot mode: a live link saved before pilot mode was switched on is used as the practice one.
    return row?.mode === 'live' && !this.config.pilotMode
      ? new LiveFinanceLink(this.live(row, apiKey))
      : new MockFinanceLink(this.database, tenantId, apiKey, this.taxLabelOf);
  }

  async crm(tenantId: string): Promise<CrmLink> {
    const row = await this.row(tenantId, 'crm');
    const apiKey = row ? this.readKey(row) : null;
    return row?.mode === 'live' && !this.config.pilotMode ? new LiveCrmLink(this.live(row, apiKey)) : new MockCrmLink(this.database, tenantId, apiKey);
  }

  private link(tenantId: string, system: System): Promise<FinanceLink | CrmLink> {
    return system === 'finance' ? this.finance(tenantId) : this.crm(tenantId);
  }

  // ------------------------------------------------------------ settings

  async list(tenantId: string, language: Language): Promise<ConnectionView[]> {
    const rows = await this.database.inTenant(tenantId, (client) => client.query<ConnectionRow>(`${CONNECTION_SELECT} ORDER BY c.system`));
    return (['finance', 'crm'] as const).map((system) => this.view(system, rows.rows.find((row) => row.system === system) ?? null, language));
  }

  async get(tenantId: string, system: System, language: Language): Promise<ConnectionView> {
    return this.view(system, await this.row(tenantId, system), language);
  }

  /**
   * Saves mode, address and key. Any change means the link must be tested again. The address must
   * pass the URL policy. A saved key is never sent to a new place: changing the mode or the
   * address's origin needs the key again (security review), else 422 credential_required.
   */
  async save(tenantId: string, userId: string, system: System, input: ConnectionInput, language: Language): Promise<ConnectionView> {
    // Pilot (test) site: a link never calls a tenant-supplied address, so live mode is refused.
    if (this.config.pilotMode && input.mode === 'live') throw new ApiError(409, 'pilot_live_provider_refused');
    // Pilot (test) site: the practice (mock) link never calls the address, so a local one such as
    // http://localhost:4000 is kept as typed; it is checked when the link is switched to live.
    if (input.baseUrl && !(input.mode === 'mock' && this.config.pilotMode)) {
      try {
        await checkAddress(input.baseUrl, this.policy);
      } catch (error) {
        if (!(error instanceof AddressNotAllowed)) throw error;
        this.logger.warn(`${system} address refused on save (${error.message})`);
        throw ApiError.invalidFields([{ field: 'baseUrl', code: 'address_not_allowed' }]);
      }
    }
    await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<ConnectionRow>('SELECT * FROM integrations.connections WHERE system = $1 FOR UPDATE', [system]);
      let current = rows[0];
      const created = !current;
      if (!current) {
        const inserted = await client.query<ConnectionRow>(
          `INSERT INTO integrations.connections (system, created_by, updated_by) VALUES ($1, $2, $2) RETURNING *`,
          [system, userId],
        );
        current = inserted.rows[0]!;
        // Every connection gets a webhook secret, so the mock can send signed events at once;
        // the owner makes a new one (shown once) to give to the real system.
        await client.query('UPDATE integrations.connections SET webhook_secret_encrypted = $2 WHERE id = $1', [
          current.id,
          this.box.seal(newWebhookSecret(), secretContext(tenantId, system, 'webhook')),
        ]);
      }
      const movesKey = current.credential_encrypted !== null && (input.mode !== current.mode || originOf(input.baseUrl) !== originOf(current.base_url));
      if (movesKey && input.apiKey === undefined) {
        throw new ApiError(422, 'credential_required', [{ field: 'apiKey', code: 'credential_required' }]);
      }
      const credential =
        input.apiKey === undefined
          ? { encrypted: current.credential_encrypted, last4: current.credential_last4 }
          : input.apiKey === null
            ? { encrypted: null, last4: null }
            : { encrypted: this.box.seal(input.apiKey, secretContext(tenantId, system, 'credential')), last4: lastFour(input.apiKey) };
      const changed = input.mode !== current.mode || input.baseUrl !== current.base_url || input.apiKey !== undefined;
      await client.query(
        `UPDATE integrations.connections
         SET mode = $2, base_url = $3, credential_encrypted = $4, credential_last4 = $5,
             status = CASE WHEN $6 THEN 'not_connected' ELSE status END,
             status_reason = CASE WHEN $6 THEN NULL ELSE status_reason END,
             updated_by = $7, updated_at = now()
         WHERE id = $1`,
        [current.id, input.mode, input.baseUrl, credential.encrypted, credential.last4, changed, userId],
      );
      // M00-09: the change, never the key or a secret: only the key's last 4 characters.
      const auditBefore = created ? null : auditView(current);
      const auditAfter = { mode: input.mode, baseUrl: input.baseUrl, keyEnding: credential.last4, status: changed ? 'not_connected' : current.status };
      await this.audit.record(client, {
        action: created ? 'create' : 'update',
        record: { type: 'integration', id: current.id, label: SYSTEM_NAMES[system] },
        before: auditBefore,
        after: auditAfter,
      });
    });
    return this.get(tenantId, system, language);
  }

  /** A new webhook secret: returned this once, then only stored encrypted. */
  async rollWebhookSecret(tenantId: string, userId: string, system: System): Promise<{ secret: string }> {
    const secret = newWebhookSecret();
    await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `UPDATE integrations.connections SET webhook_secret_encrypted = $2, updated_by = $3, updated_at = now() WHERE system = $1 RETURNING id`,
        [system, this.box.seal(secret, secretContext(tenantId, system, 'webhook')), userId],
      );
      if (!rows[0]) throw new ApiError(409, 'integration_not_saved');
      // Only that a new one was made: never the value.
      await this.audit.record(client, {
        action: 'rotate',
        record: { type: 'integration', id: rows[0].id, label: SYSTEM_NAMES[system] },
        after: { webhookSigning: 'replaced' },
      });
    });
    return { secret };
  }

  // ------------------------------------------------------------ test and sync

  async test(tenantId: string, userId: string, system: System, language: Language): Promise<TestResult> {
    const row = await this.row(tenantId, system);
    if (!row) throw new ApiError(409, 'integration_not_saved');
    const outcome = await this.runTest(tenantId, row);
    const testedAt = new Date();
    await this.database.inTenant(tenantId, async (client) => {
      await client.query(
        `UPDATE integrations.connections SET status = $2, status_reason = $3, last_tested_at = $4, updated_by = $5, updated_at = now() WHERE id = $1`,
        [row.id, outcome.ok ? 'connected' : 'failed', outcome.ok ? null : outcome.reason, testedAt, userId],
      );
      await this.audit.record(client, {
        action: 'test',
        record: { type: 'integration', id: row.id, label: SYSTEM_NAMES[system] },
        after: { mode: row.mode, result: outcome.reason, status: outcome.ok ? 'connected' : 'failed' },
      });
    });
    return {
      ok: outcome.ok,
      reason: outcome.reason,
      message: reasonMessage(outcome.reason, language, row.mode),
      testedAt: testedAt.toISOString(),
      connection: await this.get(tenantId, system, language),
    };
  }

  private async runTest(tenantId: string, row: ConnectionRow): Promise<TestOutcome> {
    try {
      this.readKey(row);
    } catch {
      return { ok: false, reason: 'secret_unreadable' };
    }
    return (await this.link(tenantId, row.system)).test();
  }

  /**
   * "Sync now" (mock mode): pulls every data type since the saved cursors and records what came
   * and when. Nothing is stored in business tables yet: later stories (M01-01, M03-04, M08-05,
   * M10-03) store what they need.
   */
  async sync(tenantId: string, userId: string, system: System, language: Language): Promise<SyncResult> {
    const row = await this.row(tenantId, system);
    if (!row) throw new ApiError(409, 'integration_not_saved');
    // M22-02: WHIN-CRM live reads its lists; WHIN-Finance live still waits for its story.
    if (row.mode !== 'mock' && system !== 'crm') throw new ApiError(501, 'integration_live_not_ready');
    let outcome = await this.runTest(tenantId, row);
    const counts: Record<string, number> = {};
    const skipped: Record<string, Record<string, number>> = {};
    const cursors = { ...row.sync_cursors };
    if (outcome.ok) {
      const link = await this.link(tenantId, system);
      try {
      for (const type of SYNC_TYPES[system]) {
        counts[type] = 0;
        let more = true;
        while (more) {
          const page: Page<unknown> = await listOf(link, type)(cursors[type] ?? null, 200);
          counts[type] += page.items.length;
          const handled = await this.syncHandlers.get(`${system}:${type}`)?.(tenantId, page.items);
          if (handled?.skippedErased) {
            skipped[type] ??= {};
            skipped[type].erased = (skipped[type].erased ?? 0) + handled.skippedErased;
          }
          if (page.nextCursor) cursors[type] = page.nextCursor;
          more = page.hasMore;
        }
      }
      } catch (error) {
        // A live list that did not work fails the sync with the same coarse reason as the test.
        if (!(error instanceof LiveListError)) throw error;
        outcome = { ok: false, reason: error.reason };
      }
    }
    await this.database.inTenant(tenantId, async (client) => {
      if (outcome.ok) {
        const totals = { ...row.total_counts };
        for (const [type, count] of Object.entries(counts)) totals[type] = (totals[type] ?? 0) + count;
        await client.query(
          `UPDATE integrations.connections
           SET status = 'connected', status_reason = NULL, last_synced_at = now(), last_sync_counts = $2,
               total_counts = $3, sync_cursors = $4, updated_by = $5, updated_at = now()
           WHERE id = $1`,
          [row.id, JSON.stringify(counts), JSON.stringify(totals), JSON.stringify(cursors), userId],
        );
      } else {
        await client.query(
          `UPDATE integrations.connections SET status = 'failed', status_reason = $2, updated_by = $3, updated_at = now() WHERE id = $1`,
          [row.id, outcome.reason, userId],
        );
      }
      await this.audit.record(client, {
        action: 'sync',
        record: { type: 'integration', id: row.id, label: SYSTEM_NAMES[system] },
        after: { result: outcome.reason, ...counts, ...(skipped.contacts?.erased && { contactsSkippedErased: skipped.contacts.erased }) },
      });
    });
    return { ok: outcome.ok, reason: outcome.reason, message: reasonMessage(outcome.reason, language, row.mode), counts, skipped, connection: await this.get(tenantId, system, language) };
  }

  // ------------------------------------------------------------ inbound webhooks

  /**
   * An event from Finance or CRM. No session: the connection id in the address names the company,
   * the signature (with that connection's secret) proves the sender. Stored once per event id.
   */
  async receiveWebhook(
    system: System,
    connectionId: string | undefined,
    rawBody: Buffer,
    headers: { signature?: string; eventId?: string; clientIp?: string | null },
    now: Date = new Date(),
  ): Promise<{ received: true; duplicate: boolean }> {
    if (headers.clientIp) await this.limit(`webhook-ip:${headers.clientIp}`, WEBHOOK_LIMITS.perAddress);
    if (!connectionId || !UUID.test(connectionId)) throw new ApiError(401, 'webhook_signature_invalid');
    const found = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.webhook_connection_id', $1, true)`, [connectionId]);
      const { rows } = await client.query<{ id: string; tenant_id: string; webhook_secret_encrypted: string | null }>(
        'SELECT id, tenant_id, webhook_secret_encrypted FROM integrations.connections WHERE id = $1 AND system = $2',
        [connectionId, system],
      );
      return rows[0] ?? null;
    });
    if (!found?.webhook_secret_encrypted) throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, found.tenant_id))) throw ApiError.notFound();
    // R1 CW-4: failed signatures are counted per sending address and connection, apart from the
    // connection's own limit, so someone sending bad signatures cannot lock out the real sender.
    const failuresKey = `webhook-failed:${headers.clientIp ?? 'unknown'}:${found.id}`;
    await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress, false);
    let secret: string;
    try {
      secret = this.box.open(found.webhook_secret_encrypted, secretContext(found.tenant_id, system, 'webhook'));
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const body = rawBody.toString('utf8');
    const check = verifyWebhookSignature(headers.signature, body, [secret], now);
    if (!check.ok) {
      await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress);
      throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    }
    // Only correctly signed calls count against the connection's limit.
    await this.limit(`webhook-connection:${found.id}`, WEBHOOK_LIMITS.perConnection);

    const event = parseEnvelope(body);
    if (!event || (headers.eventId !== undefined && headers.eventId !== event.id)) throw new ApiError(400, 'webhook_body_invalid');
    const known = INBOUND_EVENT_TYPES[system].includes(event.type);
    const status = !known ? 'ignored' : event.type === 'ping' ? 'processed' : 'received';
    const inserted = await this.database.inTenant(found.tenant_id, async (client) => {
      const result = await client.query(
        `INSERT INTO integrations.inbox_events (connection_id, system, event_id, event_type, occurred_at, status, processed_at, data)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 = 'processed' THEN now() END, $7)
         ON CONFLICT (tenant_id, system, event_id) DO NOTHING`,
        // R1 CW-5: an event of a type we don't handle keeps only its type and id, not its payload.
        [found.id, system, event.id, event.type, event.createdAt, status, JSON.stringify(known ? event.data : {})],
      );
      // Received by the system (no person); the event's id and type, never its payload. A replay
      // stores nothing, so it logs nothing.
      if (result.rowCount) {
        await this.audit.record(client, {
          action: 'receive',
          actor: SYSTEM,
          record: { type: 'integration', id: found.id, label: SYSTEM_NAMES[system] },
          after: { eventType: event.type, eventId: event.id, inboxStatus: status },
        });
        // M08-05: a story that handles this event type applies it now, once (the event id is
        // unique). A failure keeps the event as "failed" without undoing that it was received.
        const handler = status === 'received' ? this.handlers.get(`${system}:${event.type}`) : undefined;
        if (handler) {
          await client.query('SAVEPOINT inbound_event');
          let outcome: 'processed' | 'failed' = 'processed';
          try {
            await handler(client, found.tenant_id, { id: event.id, type: event.type, data: (event.data ?? {}) as Record<string, unknown> }, now);
            await client.query('RELEASE SAVEPOINT inbound_event');
          } catch (error) {
            await client.query('ROLLBACK TO SAVEPOINT inbound_event');
            this.logger.warn(`Inbound ${system} ${event.type} not applied (${(error as Error).name})`);
            outcome = 'failed';
          }
          await client.query(`UPDATE integrations.inbox_events SET status = $3, processed_at = now() WHERE system = $1 AND event_id = $2`, [system, event.id, outcome]);
        }
      }
      return result;
    });
    return { received: true, duplicate: inserted.rowCount === 0 };
  }

  private readonly handlers = new Map<string, InboundHandler>();

  /** M08-05: a story applies an event type it understands (e.g. crm lead.accepted) as it arrives. */
  onInbound(system: System, type: string, handler: InboundHandler): void {
    this.handlers.set(`${system}:${type}`, handler);
  }

  /** Counts one call under `key` (or, with count = false, only checks it). Over `max`: 429. */
  private async limit(key: string, max: number, count = true): Promise<void> {
    const check = count ? await countCall(this.database.pool, key, max) : await peekCalls(this.database.pool, key, max);
    if (!check.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(check.retryAfterSeconds) });
  }

  /** R1 CW-5: an event's payload only for those who may manage the connection (`withData`). */
  async events(tenantId: string, system: System, withData = false): Promise<InboxEvent[]> {
    const { rows } = await this.database.inTenant(tenantId, (client) =>
      client.query<{ event_id: string; event_type: string; status: string; occurred_at: Date | null; received_at: Date; data: object }>(
        `SELECT event_id, event_type, status, occurred_at, received_at, data FROM integrations.inbox_events
         WHERE system = $1 ORDER BY received_at DESC, event_id LIMIT 20`,
        [system],
      ),
    );
    return rows.map((row) => ({
      eventId: row.event_id,
      type: row.event_type,
      status: row.status,
      occurredAt: row.occurred_at?.toISOString() ?? null,
      receivedAt: row.received_at.toISOString(),
      ...(withData ? { data: row.data } : {}),
    }));
  }

  /**
   * Mock mode only: the mock service sends one signed sample event through the same checks a real
   * webhook goes through (signature, replay, inbox), so the whole path can be tried on localhost.
   */
  async sendMockEvent(tenantId: string, system: System, custom?: { type: string; data: Record<string, unknown> }): Promise<{ eventId: string; type: string; duplicate: boolean }> {
    const row = await this.row(tenantId, system);
    if (!row) throw new ApiError(409, 'integration_not_saved');
    if (row.mode !== 'mock') throw new ApiError(409, 'integration_mock_only');
    if (!row.webhook_secret_encrypted) throw new ApiError(409, 'integration_not_saved');
    const secret = this.box.open(row.webhook_secret_encrypted, secretContext(tenantId, system, 'webhook'));
    const event = custom ? { id: `evt_mock_${randomUUID()}`, apiVersion: 'v1' as const, createdAt: new Date().toISOString(), type: custom.type, data: custom.data } : await mockEvent(system, await this.link(tenantId, system));
    const body = JSON.stringify(event);
    await this.database.inTenant(tenantId, (client) =>
      this.audit.record(client, {
        action: 'send',
        record: { type: 'integration', id: row.id, label: SYSTEM_NAMES[system] },
        after: { mockEventType: event.type, eventId: event.id },
      }),
    );
    const result = await this.receiveWebhook(system, row.id, Buffer.from(body), { signature: signWebhookBody([secret], body), eventId: event.id });
    return { eventId: event.id, type: event.type, duplicate: result.duplicate };
  }

  // ------------------------------------------------------------ helpers

  private async row(tenantId: string, system: System): Promise<ConnectionRow | null> {
    const { rows } = await this.database.inTenant(tenantId, (client: pg.PoolClient) =>
      client.query<ConnectionRow>(`${CONNECTION_SELECT} WHERE c.system = $1`, [system]),
    );
    return rows[0] ?? null;
  }

  /** The plain API key, only for the adapter that sends it. Throws when it cannot be decrypted. */
  private readKey(row: ConnectionRow): string | null {
    return row.credential_encrypted ? this.box.open(row.credential_encrypted, secretContext(row.tenant_id, row.system, 'credential')) : null;
  }

  private view(system: System, row: ConnectionRow | null, language: Language): ConnectionView {
    if (!row) {
      return {
        system,
        id: null,
        mode: 'mock',
        baseUrl: null,
        apiKeyLast4: null,
        hasWebhookSecret: false,
        webhookUrl: null,
        status: 'not_connected',
        statusReason: null,
        statusMessage: null,
        lastTestedAt: null,
        lastSyncedAt: null,
        lastSyncCounts: {},
        totalCounts: {},
        eventsReceived: 0,
        lastEventAt: null,
        updatedAt: null,
      };
    }
    return {
      system,
      id: row.id,
      mode: row.mode,
      baseUrl: row.base_url,
      apiKeyLast4: row.credential_last4,
      hasWebhookSecret: row.webhook_secret_encrypted !== null,
      webhookUrl: `${this.config.apiPublicUrl}/v1/integrations/${system}/webhooks?connection=${row.id}`,
      status: row.status,
      statusReason: row.status_reason,
      statusMessage: row.status_reason ? reasonMessage(row.status_reason, language, row.mode) : null,
      lastTestedAt: row.last_tested_at?.toISOString() ?? null,
      lastSyncedAt: row.last_synced_at?.toISOString() ?? null,
      lastSyncCounts: row.last_sync_counts,
      totalCounts: row.total_counts,
      eventsReceived: Number(row.events_received),
      lastEventAt: row.last_event_at?.toISOString() ?? null,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** Checks the PUT body; names every problem at once. */
  connectionInput(body: unknown): ConnectionInput {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const problems: FieldProblem[] = [];
    const mode = input.mode;
    if (mode === undefined) problems.push({ field: 'mode', code: 'field_required' });
    else if (!(MODES as readonly unknown[]).includes(mode)) problems.push({ field: 'mode', code: 'invalid_choice' });

    let baseUrl: string | null = null;
    if (input.baseUrl !== undefined && input.baseUrl !== null && input.baseUrl !== '') {
      if (typeof input.baseUrl !== 'string') problems.push({ field: 'baseUrl', code: 'field_invalid' });
      else if (input.baseUrl.trim().length > 300) problems.push({ field: 'baseUrl', code: 'field_too_long' });
      else {
        baseUrl = input.baseUrl.trim().replace(/\/+$/, '');
        // The full check (resolving the name) runs in save(); here only the shape.
        if (!isWellFormedUrl(baseUrl)) problems.push({ field: 'baseUrl', code: 'address_not_allowed' });
        // R1 CW-7: stored in its normal form (lower-case host, usual IP form, no trailing slash).
        else baseUrl = normalisedUrl(baseUrl);
      }
    }

    let apiKey: string | null | undefined;
    if (input.apiKey === undefined) apiKey = undefined;
    else if (input.apiKey === null || input.apiKey === '') apiKey = null;
    else if (typeof input.apiKey !== 'string') problems.push({ field: 'apiKey', code: 'field_invalid' });
    else if (input.apiKey.length > 500) problems.push({ field: 'apiKey', code: 'field_too_long' });
    else if (input.apiKey.trim().length < 8 || /\s/.test(input.apiKey.trim())) problems.push({ field: 'apiKey', code: 'integration_key_invalid' });
    else apiKey = input.apiKey.trim();

    if (problems.length) throw ApiError.invalidFields(problems);
    return { mode: mode as Mode, baseUrl, apiKey };
  }
}

/** Every list method by data type. */
function listOf(link: FinanceLink | CrmLink, type: string): (since: Cursor, limit?: number) => Promise<Page<unknown>> {
  const methods: Record<string, (since: Cursor, limit?: number) => Promise<Page<unknown>>> =
    link.system === 'finance'
      ? {
          purchaseOrders: (s, l) => link.listPurchaseOrders(s, l),
          bills: (s, l) => link.listBills(s, l),
          cardSpend: (s, l) => link.listCardSpend(s, l),
          invoices: (s, l) => link.listInvoices(s, l),
          payments: (s, l) => link.listPayments(s, l),
        }
      : {
          contacts: (s, l) => link.listContacts(s, l),
          companies: (s, l) => link.listCompanies(s, l),
          dealStageChanges: (s, l) => link.listDealStageChanges(s, l),
        };
  const method = methods[type];
  if (!method) throw new Error(`No list for ${type}`);
  return method;
}

/** The record's name in the audit log. */
const SYSTEM_NAMES: Record<System, string> = { finance: 'WHIN-Finance', crm: 'WHIN-CRM' };

/** A connection as the audit log shows it: never the key or a secret, only the key's end. */
function auditView(row: ConnectionRow) {
  return { mode: row.mode, baseUrl: row.base_url, keyEnding: row.credential_last4, status: row.status };
}

function secretContext(tenantId: string, system: System, purpose: 'credential' | 'webhook'): string {
  return `${tenantId}/${system}/${purpose}`;
}

function newWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('base64url')}`;
}

/** "HTTP://LOCALHOST:4000/api/" → "http://localhost:4000/api"; "http://2130706433:4000" → "http://127.0.0.1:4000". */
export function normalisedUrl(value: string): string {
  const url = new URL(value);
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/** http(s), no user:password, query or fragment (url-policy.ts checks the rest). */
function isWellFormedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** "https://host:port" of an address, or null. */
function originOf(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}

type Envelope = { id: string; type: string; createdAt: string | null; data: object };

/** The thin envelope WHIN-Finance sends ({ id, type, apiVersion, createdAt, data }). */
function parseEnvelope(body: string): Envelope | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { id, type, createdAt, data } = parsed as Record<string, unknown>;
  if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(id)) return null;
  if (typeof type !== 'string' || !/^[a-z_]{1,50}(\.[a-z_]{1,49})?$/.test(type)) return null;
  const when = typeof createdAt === 'string' && !Number.isNaN(Date.parse(createdAt)) ? new Date(createdAt).toISOString() : null;
  const payload = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return { id, type, createdAt: when, data: payload };
}
