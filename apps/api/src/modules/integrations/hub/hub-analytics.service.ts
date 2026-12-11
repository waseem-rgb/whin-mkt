// M22-06: Google Analytics 4. Out: conversions (purchases and form sign-ups on people's timelines)
// are sent with GA4's Measurement Protocol shape under a pseudonymous client id (a keyed hash of
// the person, never an email, phone or name) and only for people whose latest website-analytics
// consent is "given". In: GA4's daily numbers (sessions, users, conversions, revenue) are kept per
// day for the connector page.
import { createHmac, hkdfSync } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../../config.module.js';
import type { AppConfig } from '../../../config.js';
import { Database } from '../../../database/database.js';
import type { CompanyContext } from '../../identity/session-context.js';
import type { ConnectorClient, RemoteRecord } from './connector-client.js';
import { type ApplyContext, type Counts, decimal, HubRecordsService } from './hub-records.service.js';
import { HubSyncService } from './hub-sync.service.js';

const SEND_LIMIT = 500;
/** Timeline events that are conversions in GA4 (its recommended names). */
const CONVERSIONS: Record<string, string> = { purchase: 'purchase', form_submitted: 'generate_lead', purchase_refunded: 'refund' };

export type DailyRow = { date: string; sessions: number; users: number; conversions: number; revenue: string | null };

@Injectable()
export class HubAnalyticsService implements OnModuleInit {
  constructor(
    @Inject(HubRecordsService) private readonly records: HubRecordsService,
    @Inject(HubSyncService) private readonly sync: HubSyncService,
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.records.register('analytics_daily', (context, items) => this.daily(context, items));
    this.sync.registerOut('conversion_out', (context, remote, cursor) => this.conversions(context, remote, cursor));
  }

  private async daily(context: ApplyContext, items: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: items.length, kept: 0 };
    for (const item of items) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(item.id)) continue;
      const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);
      await this.records.keep(context, context.object.key, item.id, null, {
        sessions: number(item.data.sessions),
        users: number(item.data.totalUsers ?? item.data.users),
        conversions: number(item.data.conversions ?? item.data.keyEvents),
        revenue: decimal(item.data.totalRevenue ?? item.data.revenue),
      });
      counts.kept! += 1;
    }
    return counts;
  }

  /** Conversions on the timeline after the cursor (the event's seq), oldest first. */
  private async conversions(context: ApplyContext, remote: ConnectorClient, cursor: string | null): Promise<{ counts: Counts; cursor: string | null }> {
    const { client } = context;
    const after = cursor && /^\d+$/.test(cursor) ? cursor : null;
    // First run: start from now (history is not sent again to GA4).
    if (after === null) {
      const last = (await client.query<{ seq: string | null }>('SELECT max(seq)::text AS seq FROM contacts.events')).rows[0]?.seq ?? '0';
      return { counts: { sent: 0 }, cursor: last };
    }
    const { rows } = await client.query<{ seq: string; id: string; contact_id: string; type: string; occurred_at: Date; amount: string | null; currency: string | null; summary: Record<string, unknown>; analytics: string | null }>(
      `SELECT e.seq::text, e.id, e.contact_id, e.type, e.occurred_at, e.amount::text, e.currency, e.summary,
              (SELECT r.status FROM contacts.consent_records r WHERE r.contact_id = e.contact_id AND r.purpose = 'site_analytics' ORDER BY r.occurred_at DESC, r.seq DESC LIMIT 1) AS analytics
         FROM contacts.events e WHERE e.seq > $1::bigint AND e.type = ANY($2::text[]) ORDER BY e.seq LIMIT $3`,
      [after, Object.keys(CONVERSIONS), SEND_LIMIT],
    );
    if (!rows.length) return { counts: { sent: 0 }, cursor: after };
    const key = await this.pseudonymKey(client, context.connectionId);
    const records: RemoteRecord[] = [];
    let skipped = 0;
    for (const row of rows) {
      if (row.analytics !== 'given') {
        skipped += 1;
        continue;
      }
      const params: Record<string, unknown> = { engagement_time_msec: 1 };
      if (row.amount) Object.assign(params, { value: Number(row.amount), currency: row.currency });
      const reference = typeof row.summary.orderNumber === 'string' ? row.summary.orderNumber : null;
      if (reference) params.transaction_id = reference.slice(0, 100);
      records.push({
        id: row.id,
        data: { client_id: pseudonym(key, row.contact_id), timestamp_micros: String(row.occurred_at.getTime() * 1000), events: [{ name: CONVERSIONS[row.type], params }] },
        updatedAt: row.occurred_at.toISOString(),
      });
    }
    const sent = records.length ? await remote.push('conversions', records) : 0;
    return { counts: { sent, skipped }, cursor: rows[rows.length - 1]!.seq };
  }

  /**
   * The connection's own secret key for client ids (from the server's integrations key): the same
   * person is the same client id in this GA4 property, and cannot be linked to anything else.
   */
  private async pseudonymKey(client: pg.PoolClient, connectionId: string): Promise<Buffer> {
    const row = (await client.query<{ tenant_id: string }>('SELECT tenant_id FROM integrations.hub_connections WHERE id = $1', [connectionId])).rows[0]!;
    return Buffer.from(hkdfSync('sha256', this.config.integrationsKey, 'whin-mkt', `ga4 client id ${row.tenant_id}/${connectionId}`, 32));
  }

  /** GET /v1/connectors/ga4/daily: the last 28 days kept. */
  async dailyRows(company: CompanyContext): Promise<{ items: DailyRow[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ external_id: string; state: Record<string, unknown> }>(
        `SELECT r.external_id, r.state FROM integrations.hub_records r JOIN integrations.hub_connections c ON c.id = r.connection_id
          WHERE c.provider = 'ga4' AND r.object = 'daily' ORDER BY r.external_id DESC LIMIT 28`,
      );
      return {
        items: rows.map((row) => ({ date: row.external_id, sessions: Number(row.state.sessions ?? 0), users: Number(row.state.users ?? 0), conversions: Number(row.state.conversions ?? 0), revenue: typeof row.state.revenue === 'string' ? row.state.revenue : null })),
      };
    });
  }
}

/** GA4's client id form ("<10 digits>.<10 digits>") from a keyed hash: no personal data in it. */
export function pseudonym(key: Buffer, contactId: string): string {
  const digest = createHmac('sha256', key).update(contactId).digest();
  return `${digest.readUInt32BE(0) % 2_000_000_000 + 1_000_000_000}.${digest.readUInt32BE(4) % 2_000_000_000 + 1_000_000_000}`;
}
