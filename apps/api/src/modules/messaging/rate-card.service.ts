// M07-03: "rate card synced". Meta prices WhatsApp per message by the recipient's country and the
// template's category; the card is kept per company with its source and when it was synced. On
// this computer "Sync now" reads the mock card (providers/mock-rate-card.ts); the real Meta pricing
// fetch would run only with live calls on, and is not built yet (KNOWN_GAPS). Prices of a message:
// WhatsApp → the card, else the provider's own rate (Settings › Channels); SMS → the provider's rate
// per part × the parts of the text (GSM-7 / UCS-2). Decimal text only.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { times } from './broadcast-rules.js';
import { MESSAGING_DELIVERY, type MessagingDelivery } from './delivery.js';
import { MOCK_RATE_CARD } from './providers/mock-rate-card.js';
import type { MessagingChannel } from './providers/types.js';

export type RateCardView = { country: string; category: string; price: string; currency: string; effectiveFrom: string };
export type Price = { price: string; currency: string; source: 'meta_rate_card' | 'provider_rate' };

@Injectable()
export class RateCardService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MESSAGING_DELIVERY) private readonly delivery: MessagingDelivery,
  ) {}

  /** GET /v1/messaging/rate-card — the company's synced card, its source and when. */
  async get(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ country: string; category: string; price: string; currency: string; effective_from: string; source: string; synced_at: Date }>(
        `SELECT country, category, price::text AS price, currency, effective_from::text, source, synced_at FROM messaging.rate_card WHERE channel = 'whatsapp' ORDER BY country, category`,
      );
      const last = rows.reduce<Date | null>((latest, row) => (!latest || row.synced_at > latest ? row.synced_at : latest), null);
      return {
        source: rows[0]?.source ?? null,
        syncedAt: last?.toISOString() ?? null,
        liveAllowed: this.delivery.liveAllowed(),
        items: rows.map((row): RateCardView => ({ country: row.country, category: row.category, price: row.price, currency: row.currency, effectiveFrom: row.effective_from })),
      };
    });
  }

  /**
   * POST /v1/messaging/rate-card/sync — replaces the card with the provider's. Mock on this
   * computer; with live calls on the Meta fetch is refused until it is built (never a silent mock).
   */
  async sync(company: CompanyContext, now = new Date()) {
    if (this.delivery.liveAllowed()) throw new ApiError(409, 'messaging_rate_card_live_not_ready');
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM messaging.rate_card WHERE channel = 'whatsapp'`)).rows[0]!.count;
      for (const row of MOCK_RATE_CARD) {
        await client.query(
          `INSERT INTO messaging.rate_card (channel, country, category, price, currency, effective_from, source, synced_at, synced_by)
           VALUES ('whatsapp', $1, $2, $3::numeric, $4, $5, 'mock', $6, $7)
           ON CONFLICT (tenant_id, channel, country, category) DO UPDATE SET price = EXCLUDED.price, currency = EXCLUDED.currency, effective_from = EXCLUDED.effective_from,
             source = EXCLUDED.source, synced_at = EXCLUDED.synced_at, synced_by = EXCLUDED.synced_by`,
          [row.country, row.category, row.price, row.currency, row.effectiveFrom, now, company.userId],
        );
      }
      // Rows the provider no longer lists go.
      await client.query(
        `DELETE FROM messaging.rate_card WHERE channel = 'whatsapp' AND NOT ((country, category) IN (SELECT * FROM unnest($1::text[], $2::text[])))`,
        [MOCK_RATE_CARD.map((row) => row.country), MOCK_RATE_CARD.map((row) => row.category)],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'messaging_rate_card', id: company.tenantId, label: 'WhatsApp rate card' },
        before: { rows: before },
        after: { rows: MOCK_RATE_CARD.length, source: 'mock', syncedAt: now.toISOString() },
      });
    });
    return this.get(company);
  }

  /** The price of ONE message (or one SMS part) to a country in a category, or null when none is known. */
  async priceFor(client: pg.PoolClient, input: { channel: MessagingChannel; configId: string | null; country: string; category: string }): Promise<Price | null> {
    if (input.channel === 'whatsapp') {
      const card = await client.query<{ price: string; currency: string }>(`SELECT price::text AS price, currency FROM messaging.rate_card WHERE channel = 'whatsapp' AND country = $1 AND category = $2`, [input.country, input.category]);
      if (card.rows[0]) return { ...card.rows[0], source: 'meta_rate_card' };
    }
    if (!input.configId) return null;
    const own = await client.query<{ price: string; currency: string }>('SELECT price::text AS price, currency FROM messaging.provider_rates WHERE config_id = $1 AND country = $2 AND category = $3', [input.configId, input.country, input.category]);
    return own.rows[0] ? { ...own.rows[0], source: 'provider_rate' } : null;
  }

  /** What a message costs: one price for WhatsApp, the price per part × parts for SMS. */
  static costOf(price: Price, parts: number): { amount: string; currency: string } {
    return { amount: times(price.price, Math.max(1, parts)), currency: price.currency };
  }
}
