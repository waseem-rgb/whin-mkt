// M07-09: provider webhooks for WhatsApp and SMS (status reports and inbound messages), and the
// local "simulate" button for the mock providers. One address per provider set-up:
// /v1/messaging/webhooks/<config id>. The provider's signature (Meta X-Hub-Signature-256, Twilio
// X-Twilio-Signature, the mock's Whinora-Signature) over the raw body is the only proof; each event
// is stored once (a replay is acknowledged, never processed twice).
// - Status (sent, delivered, read, failed) updates our message; it never goes backwards.
// - Inbound messages go to the STOP / START keyword check (M01-08, InboundKeywordsService): STOP
//   withdraws that channel's consent at once. The text itself is not stored (the inbox, M07-04,
//   will keep conversations).
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { countCall, peekCalls, WEBHOOK_LIMITS } from '../integrations/webhook-limits.js';
import { InboundKeywordsService } from '../privacy/inbound-keywords.service.js';
import { type ConfigRow, MessagingChannelsService } from './messaging-channels.service.js';
import { maskPhone } from './messaging-send.service.js';
import { signedGenericEvent } from './providers/mock.js';
import type { MessageEventType, MessagingChannel, MessagingEvent, WhatsAppAdapter } from './providers/types.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
/** A status never goes backwards (a late "sent" after "read" changes nothing). */
const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4, blocked: 5 };

export type IngestResult = { received: number; stored: number; duplicates: number; optedOut: number };

const SIMULATIONS: Record<string, MessageEventType> = { sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed', reply: 'inbound', stop: 'inbound' };
export const MESSAGING_SIMULATIONS = Object.keys(SIMULATIONS);

@Injectable()
export class MessagingEventsService {
  private readonly logger = new Logger('MessagingEvents');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
    @Inject(InboundKeywordsService) private readonly keywords: InboundKeywordsService,
  ) {}

  private async configRow(configId: string): Promise<ConfigRow | null> {
    if (!UUID.test(configId)) return null;
    return this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.messaging_webhook_config_id', $1, true)`, [configId]);
      const { rows } = await client.query<ConfigRow>('SELECT * FROM messaging.provider_configs WHERE id = $1', [configId]);
      return rows[0] ?? null;
    });
  }

  /** GET: Meta's subscription handshake (hub.mode=subscribe, our verify token, the challenge). */
  async challenge(configId: string, query: Record<string, unknown>): Promise<string> {
    const config = await this.configRow(configId);
    if (!config || config.channel !== 'whatsapp') throw new ApiError(403, 'webhook_signature_invalid');
    let keys;
    try {
      keys = this.channels.keysOf(config);
    } catch {
      throw new ApiError(403, 'webhook_signature_invalid');
    }
    const answer = (this.channels.adapterOf(config) as WhatsAppAdapter).webhookChallenge(query, keys);
    if (!answer) throw new ApiError(403, 'webhook_signature_invalid');
    return answer;
  }

  async receive(configId: string, rawBody: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date()): Promise<IngestResult> {
    if (clientIp) await this.limit(`messaging-webhook-ip:${clientIp}`, WEBHOOK_LIMITS.perAddress);
    const config = await this.configRow(configId);
    if (!config) throw new ApiError(401, 'webhook_signature_invalid');
    const failuresKey = `messaging-webhook-failed:${clientIp ?? 'unknown'}:${config.id}`;
    await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress, false);
    const adapter = this.channels.adapterOf(config);
    const request = { headers, rawBody: rawBody.toString('utf8'), url: this.channels.webhookUrl(config.id) };
    let keys;
    try {
      keys = this.channels.keysOf(config);
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const check = adapter.verifyWebhook(request, keys, now);
    if (!check.ok) {
      await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress);
      throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    }
    await this.limit(`messaging-webhook-config:${config.id}`, WEBHOOK_LIMITS.perConnection);
    return this.ingest(config, adapter.parseWebhook(request));
  }

  private async ingest(config: ConfigRow, events: MessagingEvent[]): Promise<IngestResult> {
    const result: IngestResult = { received: events.length, stored: 0, duplicates: 0, optedOut: 0 };
    for (const event of events) {
      const inserted = await this.database.inTenant(config.tenant_id, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO messaging.provider_events (config_id, provider, event_id, type, phone, provider_message_id, error, occurred_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (tenant_id, provider, event_id) DO NOTHING RETURNING id`,
          [config.id, config.mode === 'mock' ? 'mock' : config.provider, event.eventId, event.type, event.phone, event.messageId, event.error, event.occurredAt],
        );
        const id = rows[0]?.id ?? null;
        if (id && event.type !== 'inbound' && event.messageId) {
          await client.query(
            `UPDATE messaging.messages SET status = $2, failure = CASE WHEN $2 = 'failed' THEN coalesce(failure, 'provider_reported_failure') ELSE failure END, updated_at = now()
              WHERE provider_message_id = $1 AND config_id = $3 AND (CASE status WHEN 'queued' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 9 END) < $4`,
            [event.messageId, event.type, config.id, RANK[event.type]],
          );
        }
        return id;
      });
      if (!inserted) {
        result.duplicates += 1;
        continue;
      }
      result.stored += 1;
      if (event.type === 'inbound' && event.phone && event.text) {
        let outcome = 'none';
        let keyword: 'stop' | 'start' | null = null;
        try {
          const answer = await this.keywords.handle({ tenantId: config.tenant_id, channel: config.channel, from: event.phone, text: event.text, brandId: config.brand_id });
          outcome = answer.result;
          keyword = answer.keyword;
        } catch (error) {
          this.logger.warn(`inbound keyword check failed (${(error as Error).name})`);
          outcome = 'error';
        }
        if (outcome === 'opted_out') result.optedOut += 1;
        await this.database.inTenant(config.tenant_id, async (client) => {
          await client.query('UPDATE messaging.provider_events SET keyword = $2, outcome = $3 WHERE id = $1', [inserted, keyword, outcome]);
          if (keyword) {
            await this.audit.record(client, {
              action: 'receive',
              actor: SYSTEM,
              record: { type: 'messaging_provider', id: config.id, label: `${config.channel} · ${config.role}` },
              after: { inbound: keyword, from: maskPhone(event.phone), result: outcome },
            });
          }
        });
      }
    }
    return result;
  }

  private async limit(key: string, max: number, count = true): Promise<void> {
    const check = count ? await countCall(this.database.pool, key, max) : await peekCalls(this.database.pool, key, max);
    if (!check.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(check.retryAfterSeconds) });
  }

  /**
   * Local mode only: a signed provider event (sent, delivered, read, failed for a message; a reply
   * or STOP from a number) sent through the same webhook path a real provider uses.
   */
  async simulate(company: CompanyContext, brandId: string, channel: MessagingChannel, body: unknown): Promise<IngestResult & { eventId: string; type: MessageEventType }> {
    if (this.config.nodeEnv === 'production') throw ApiError.notFound();
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const type = typeof input.type === 'string' ? SIMULATIONS[input.type] : undefined;
    if (!type) throw ApiError.invalidFields([{ field: 'type', code: 'invalid_choice' }]);
    const { config, message } = await this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      const configs = await this.channels.configs(client, brandId, channel);
      let message: { config_id: string | null; provider_message_id: string | null; to_phone: string | null } | null = null;
      if (type !== 'inbound') {
        if (typeof input.messageId !== 'string' || !UUID.test(input.messageId)) throw ApiError.invalidFields([{ field: 'messageId', code: 'field_required' }]);
        const { rows } = await client.query<{ config_id: string | null; provider_message_id: string | null; to_phone: string | null }>(
          'SELECT config_id, provider_message_id, to_phone FROM messaging.messages WHERE id = $1 AND brand_id = $2 AND channel = $3',
          [input.messageId, brandId, channel],
        );
        message = rows[0] ?? null;
        if (!message?.provider_message_id) throw ApiError.invalidFields([{ field: 'messageId', code: 'invalid_choice' }]);
      }
      const configId = message?.config_id ?? configs.primary?.id;
      const config = [configs.primary, configs.failover].find((row) => row?.id === configId) ?? null;
      return { config, message };
    });
    if (!config) throw new ApiError(409, 'messaging_provider_not_set');
    if (config.mode !== 'mock') throw new ApiError(409, 'messaging_mock_only');
    const phone = type === 'inbound' ? (typeof input.phone === 'string' ? input.phone : '') : (message?.to_phone ?? '');
    if (type === 'inbound' && !/^\+[1-9][0-9]{6,14}$/.test(phone)) throw ApiError.invalidFields([{ field: 'phone', code: 'phone_invalid' }]);
    const text = input.type === 'stop' ? 'STOP' : typeof input.text === 'string' && input.text.trim() ? input.text.trim().slice(0, 1000) : 'Thank you';
    const secret = this.channels.keysOf(config).sharedSecret;
    if (!secret) throw new ApiError(409, 'messaging_mock_only');
    const eventId = `sim_${randomUUID()}`;
    const request = signedGenericEvent(
      secret,
      { id: eventId, type, phone, ...(message?.provider_message_id ? { messageId: message.provider_message_id } : {}), ...(type === 'failed' ? { error: 'simulated failure' } : {}), ...(type === 'inbound' ? { text } : {}) },
      this.channels.webhookUrl(config.id),
    );
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, { action: 'send', record: { type: 'messaging_provider', id: config.id, label: `${channel} · mock` }, after: { simulatedEvent: input.type as string, eventId, phone: maskPhone(phone) } }),
    );
    const result = await this.receive(config.id, Buffer.from(request.rawBody), request.headers, null);
    return { eventId, type, ...result };
  }
}
