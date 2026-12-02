// M06-06: provider events (webhooks) in, normalised, stored once per provider event id, and fed to
// the same suppression list and consent ledger the rest of WHIN-MKT uses (M01-08, M06-04):
// - hard bounce → suppressed (hard_bounce); 3 soft bounces in 30 days → suppressed;
// - complaint → suppressed + consent "objected" for email (source email_provider);
// - unsubscribe → suppressed + consent "withdrawn" for email;
// - delivered, opened, clicked, deferred → stored only (M06-05 reports).
// No session: the config id in the address names the company; the provider's signature (or token)
// with that config's keys proves the sender. A replay of a stored event changes nothing.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ConsentService } from '../contacts/consent.service.js';
import { countCall, peekCalls, WEBHOOK_LIMITS } from '../integrations/webhook-limits.js';
import { checkAddress, pinnedGet } from '../integrations/url-policy.js';
import { type ConfigRow, ChannelsService, NO_COMPANY, secretContext } from './channels.service.js';
import { adapterFor } from './providers/registry.js';
import { mockAdapter } from './providers/smtp.js';
import type { NormalisedEvent, WebhookKeys } from './providers/types.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SOFT_BOUNCE_LIMIT = 3;

export type IngestResult = { received: number; stored: number; duplicates: number; suppressed: number };

/** "a***@example.com": what the audit log and readers without contacts:view see of an address. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

@Injectable()
export class EmailEventsService {
  private readonly logger = new Logger('EmailEvents');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
  ) {}

  /** POST /v1/email/webhooks/:configId */
  async receive(configId: string, rawBody: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date()): Promise<IngestResult> {
    if (clientIp) await this.limit(`email-webhook-ip:${clientIp}`, WEBHOOK_LIMITS.perAddress);
    if (!UUID.test(configId)) throw new ApiError(401, 'webhook_signature_invalid');
    const config = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.email_webhook_config_id', $1, true)`, [configId]);
      const { rows } = await client.query<ConfigRow>('SELECT * FROM email.provider_configs WHERE id = $1', [configId]);
      return rows[0] ?? null;
    });
    if (!config) throw new ApiError(401, 'webhook_signature_invalid');
    const failuresKey = `email-webhook-failed:${clientIp ?? 'unknown'}:${config.id}`;
    await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress, false);
    // Mock mode: events come in the generic signed format (the simulator), whatever the provider.
    const adapter = config.mode === 'mock' ? mockAdapter : adapterFor(config.provider);
    const body = rawBody.toString('utf8');
    let keys: WebhookKeys;
    try {
      keys = this.keysOf(config);
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const check = await adapter.verifyWebhook({ headers, rawBody: body }, keys, now);
    if (!check.ok) {
      await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress);
      throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    }
    await this.limit(`email-webhook-config:${config.id}`, WEBHOOK_LIMITS.perConnection);
    try {
      JSON.parse(body);
    } catch {
      throw new ApiError(400, 'webhook_body_invalid');
    }
    return this.ingest(config, adapter.parseWebhook(body));
  }

  private keysOf(config: ConfigRow): WebhookKeys {
    const secrets = this.channels.openSecrets(config);
    return {
      sharedSecret: config.webhook_secret_encrypted ? this.channels.box.open(config.webhook_secret_encrypted, secretContext(config.tenant_id, config.id, 'webhook')) : null,
      webhookSigningKey: secrets.webhookSigningKey ?? null,
      publicKey: config.settings.webhookPublicKey ?? null,
      snsTopicArn: config.settings.snsTopicArn ?? null,
      fetchCertificate: (url) => this.fetchCertificate(url),
    };
  }

  /** The SNS signing certificate (live SES only; the URL was checked to be an AWS SNS address). */
  private async fetchCertificate(url: string): Promise<string> {
    const parsed = new URL(url);
    const target = await checkAddress(parsed.origin, { production: true, allowPrivateHosts: [] });
    const answer = await pinnedGet(target, parsed.pathname, {}, 5000);
    if (answer.status !== 200 || !answer.body.includes('BEGIN CERTIFICATE')) throw new Error('certificate not available');
    return answer.body;
  }

  /** Stores each new event and applies it, in one transaction for the config's company. */
  async ingest(config: Pick<ConfigRow, 'id' | 'tenant_id' | 'provider' | 'mode'>, events: NormalisedEvent[]): Promise<IngestResult> {
    const provider = config.mode === 'mock' ? 'mock' : config.provider;
    const result: IngestResult = { received: events.length, stored: 0, duplicates: 0, suppressed: 0 };
    if (!events.length) return result;
    await this.database.inTenant(config.tenant_id, async (client) => {
      const counts: Record<string, number> = {};
      for (const event of events) {
        // Serialise events about the same address (soft-bounce counting, one suppression).
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`email-suppression:${config.tenant_id}:${event.email}`]);
        const existing = await client.query<{ id: string }>('SELECT id FROM email.suppressions WHERE email = $1', [event.email]);
        const reason = await this.suppressionReason(client, event);
        const outcome = reason ? (existing.rowCount ? 'already_suppressed' : 'suppressed') : 'stored';
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO email.provider_events (config_id, provider, event_id, type, bounce, email, message_id, url, reason, occurred_at, outcome)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, least(coalesce($10::timestamptz, now()), now()), $11)
           ON CONFLICT (tenant_id, provider, event_id) DO NOTHING RETURNING id`,
          [config.id, provider, event.eventId, event.type, event.bounce, event.email, event.messageId, event.url, event.reason, event.occurredAt, outcome],
        );
        const eventRow = inserted.rows[0];
        if (!eventRow) {
          result.duplicates += 1;
          continue;
        }
        result.stored += 1;
        counts[event.type] = (counts[event.type] ?? 0) + 1;
        if (reason && !existing.rowCount) {
          const suppression = await client.query<{ id: string }>(
            `INSERT INTO email.suppressions (email, reason, source, provider, event_id) VALUES ($1, $2, 'provider_webhook', $3, $4)
             ON CONFLICT (tenant_id, email) DO NOTHING RETURNING id`,
            [event.email, reason, provider, eventRow.id],
          );
          if (suppression.rows[0]) {
            result.suppressed += 1;
            await this.audit.record(client, {
              action: 'create',
              actor: SYSTEM,
              record: { type: 'email_suppression', id: suppression.rows[0].id, label: maskEmail(event.email) },
              after: { reason, source: 'provider_webhook', provider, eventId: event.eventId },
            });
          }
        }
        if (event.type === 'complained' || event.type === 'unsubscribed') await this.recordConsent(client, event, provider);
      }
      if (result.stored) {
        await this.audit.record(client, {
          action: 'receive',
          actor: SYSTEM,
          record: { type: 'email_provider', id: config.id, label: provider },
          after: { ...counts, stored: result.stored, duplicates: result.duplicates },
        });
      }
    });
    return result;
  }

  private async suppressionReason(client: pg.PoolClient, event: NormalisedEvent): Promise<string | null> {
    if (event.type === 'complained') return 'complaint';
    if (event.type === 'unsubscribed') return 'unsubscribe';
    if (event.type !== 'bounced') return null;
    if (event.bounce === 'hard') return 'hard_bounce';
    // This soft bounce plus the earlier ones in 30 days (a replay was already refused by the id check
    // only after this count, so a duplicate never adds: it is not inserted and its reason unused).
    const { rows } = await client.query<{ count: string }>(
      `SELECT count(*) FROM email.provider_events WHERE email = $1 AND type = 'bounced' AND bounce = 'soft' AND received_at > now() - interval '30 days' AND event_id <> $2`,
      [event.email, event.eventId],
    );
    return Number(rows[0]!.count) + 1 >= SOFT_BOUNCE_LIMIT ? 'soft_bounce_repeated' : null;
  }

  /** Complaint → objected, unsubscribe → withdrawn, for every live contact with this address. */
  private async recordConsent(client: pg.PoolClient, event: NormalisedEvent, provider: string): Promise<void> {
    const status = event.type === 'complained' ? 'objected' : 'withdrawn';
    const { rows } = await client.query<{ id: string; current: string | null }>(
      `SELECT c.id, cc.status AS current FROM contacts.contacts c
         LEFT JOIN contacts.consent_current cc ON cc.contact_id = c.id AND cc.purpose = 'email'
        WHERE c.email = $1 AND c.erased_at IS NULL AND c.merged_into IS NULL`,
      [event.email],
    );
    for (const contact of rows) {
      if (contact.current === status || contact.current === 'objected') continue;
      await this.consent.record(
        client,
        {
          contactId: contact.id,
          purpose: 'email',
          status,
          source: 'email_provider',
          occurredAt: event.occurredAt ?? undefined,
          proof: `${provider} ${event.type} event ${event.eventId}`.slice(0, 1000),
        },
        maskEmail(event.email),
      );
    }
  }

  private async limit(key: string, max: number, count = true): Promise<void> {
    const check = count ? await countCall(this.database.pool, key, max) : await peekCalls(this.database.pool, key, max);
    if (!check.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(check.retryAfterSeconds) });
  }

  /** The brand's latest events (addresses masked unless the reader may see contacts). */
  async recent(tenantId: string, configId: string, unmasked: boolean) {
    const { rows } = await this.database.inTenant(tenantId, (client) =>
      client.query<{ event_id: string; type: string; bounce: string | null; email: string; outcome: string; occurred_at: Date | null; received_at: Date }>(
        `SELECT event_id, type, bounce, email, outcome, occurred_at, received_at FROM email.provider_events WHERE config_id = $1 ORDER BY received_at DESC, id LIMIT 20`,
        [configId],
      ),
    );
    return rows.map((row) => ({
      eventId: row.event_id,
      type: row.type,
      bounce: row.bounce,
      email: unmasked ? row.email : maskEmail(row.email),
      outcome: row.outcome,
      occurredAt: row.occurred_at?.toISOString() ?? null,
      receivedAt: row.received_at.toISOString(),
    }));
  }

  /** Whether an address is on the company's suppression list. */
  async suppressed(client: pg.PoolClient, emails: string[]): Promise<Map<string, string>> {
    if (!emails.length) return new Map();
    const { rows } = await client.query<{ email: string; reason: string }>('SELECT email, reason FROM email.suppressions WHERE email = ANY($1::text[])', [emails]);
    this.logger.debug(`suppression lookup: ${rows.length}`);
    return new Map(rows.map((row) => [row.email, row.reason]));
  }
}
