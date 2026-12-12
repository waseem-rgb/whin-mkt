// M28: helpers that write the journeys, leads, purchases and spend the Attribution 2 tests read, in a
// brand of their own (so other test files' data never changes the figures). Everything is written as
// the database owner and removed (or archived) by `cleanUp`.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { LOTUS_ID } from './sample-data.js';
import { asAdmin } from './test-app.js';

export const DAY_MS = 86_400_000;

export class AttributionFixture {
  readonly contacts: string[] = [];
  readonly leads: string[] = [];
  readonly campaigns: string[] = [];
  readonly spend: string[] = [];
  readonly brands: string[] = [];
  now = 0;
  today = '';

  constructor(readonly tenantId: string = LOTUS_ID) {}

  async start(): Promise<void> {
    await asAdmin(async (client) => {
      this.now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now.getTime();
      this.today = (await client.query<{ d: string }>(`SELECT (now() AT TIME ZONE time_zone)::date::text AS d FROM tenant.companies WHERE id = $1`, [this.tenantId])).rows[0]!.d;
    });
  }

  ago(days: number): Date {
    return new Date(this.now - days * DAY_MS);
  }

  /** A date `days` before today (company time zone), as YYYY-MM-DD. */
  day(days: number): string {
    return new Date(new Date(`${this.today}T00:00:00Z`).getTime() - days * DAY_MS).toISOString().slice(0, 10);
  }

  async brand(name: string): Promise<string> {
    const id = randomUUID();
    await asAdmin((client) => client.query(`INSERT INTO tenant.brands (id, tenant_id, name, default_language) VALUES ($1, $2, $3, 'en')`, [id, this.tenantId, name]));
    this.brands.push(id);
    return id;
  }

  async campaign(client: pg.Client, brandId: string | null, name: string): Promise<string> {
    const id = randomUUID();
    await client.query(
      `INSERT INTO campaigns.campaigns (id, tenant_id, brand_id, name, objective, currency, owner_id, owner_name, status)
       VALUES ($1, $2, $3, $4, 'sales', 'INR', (SELECT user_id FROM identity.memberships WHERE tenant_id = $2 AND role = 'owner' ORDER BY created_at LIMIT 1), 'Owner', 'running')`,
      [id, this.tenantId, brandId, name],
    );
    this.campaigns.push(id);
    return id;
  }

  async person(client: pg.Client, brandId: string, values: { email?: string; phone?: string; city?: string; country?: string; name?: string } = {}): Promise<string> {
    const id = randomUUID();
    await client.query(`INSERT INTO contacts.contacts (id, tenant_id, display_name, first_name, email, phone, city, country, source, brand_ids) VALUES ($1, $2, $3, $3, $4, $5, $6, $7, 'test', ARRAY[$8::uuid])`, [
      id,
      this.tenantId,
      values.name ?? `M28 person ${id.slice(0, 6)}`,
      values.email ?? `${id.slice(0, 8)}@m28-test.example`,
      values.phone ?? null,
      values.city ?? null,
      values.country ?? 'IN',
      brandId,
    ]);
    this.contacts.push(id);
    return id;
  }

  /** A profiling consent record (latest wins) for a person. */
  consent(client: pg.Client, contactId: string, status: 'given' | 'withdrawn', at: Date = new Date(this.now - DAY_MS)) {
    return client.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'profiling', $3, 'manual', $4)`, [this.tenantId, contactId, status, at]);
  }

  pageView(client: pg.Client, brandId: string, contactId: string, at: Date, utm: Record<string, string>, campaignId: string | null = null) {
    return client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source) VALUES ($1, $2, 'page_view', $3, 'web', $4, 'test')`, [
      this.tenantId,
      contactId,
      at,
      JSON.stringify({ page: '/m28-test', brandId, ...(campaignId ? { campaignId } : {}), utm }),
    ]);
  }

  purchase(client: pg.Client, contactId: string, at: Date, amount: string, currency = 'INR', summary: Record<string, unknown> = {}) {
    return client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source, amount, currency) VALUES ($1, $2, 'purchase', $3, 'web', $4, 'test', $5, $6)`, [
      this.tenantId,
      contactId,
      at,
      JSON.stringify(summary),
      amount,
      currency,
    ]);
  }

  async lead(
    client: pg.Client,
    brandId: string,
    values: { contact?: string | null; status?: string; stage?: string; source?: string; campaign?: string | null; utm?: Record<string, string>; mql?: Date | null; sql?: Date | null; closed?: Date | null; amount?: string | null; currency?: string | null; created: Date },
  ): Promise<string> {
    const id = randomUUID();
    await client.query(
      `INSERT INTO pipeline.records (id, tenant_id, kind, brand_id, contact_id, title, status, stage, sales_status, source, campaign_id, utm, mql_at, sql_at, closed_at, won_amount, won_currency, created_at, updated_at)
       VALUES ($1, $2, 'lead', $3, $4, 'M28 test lead', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16)`,
      [
        id,
        this.tenantId,
        brandId,
        values.contact ?? null,
        values.status ?? 'new',
        values.stage ?? 'new',
        values.stage === 'sql' ? 'accepted' : null,
        values.source ?? 'form',
        values.campaign ?? null,
        JSON.stringify(values.utm ?? {}),
        values.mql ?? null,
        values.sql ?? null,
        values.closed ?? null,
        values.amount ?? null,
        values.currency ?? null,
        values.created,
      ],
    );
    this.leads.push(id);
    return id;
  }

  async spendEntry(client: pg.Client, day: string, amount: string, channel: string, campaignId: string | null = null): Promise<string> {
    const id = (await client.query<{ id: string }>(`INSERT INTO spend.entries (tenant_id, entry_date, amount, currency, vendor, status, campaign_id, channel) VALUES ($1, $2, $3, 'INR', 'M28 test vendor', 'actual', $4, $5) RETURNING id`, [this.tenantId, day, amount, campaignId, channel])).rows[0]!.id;
    this.spend.push(id);
    return id;
  }

  async cleanUp(extra: (client: pg.Client) => Promise<void> = async () => {}): Promise<void> {
    await asAdmin(async (client) => {
      await extra(client);
      await client.query('DELETE FROM pipeline.lead_events WHERE lead_id = ANY($1::uuid[])', [this.leads]);
      await client.query('DELETE FROM pipeline.records WHERE id = ANY($1::uuid[])', [this.leads]);
      await client.query('DELETE FROM spend.entries WHERE id = ANY($1::uuid[])', [this.spend]);
      await client.query(`UPDATE campaigns.campaigns SET status = 'archived' WHERE id = ANY($1::uuid[])`, [this.campaigns]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [this.contacts]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = ANY($1::uuid[])`, [this.brands]);
    });
  }
}
