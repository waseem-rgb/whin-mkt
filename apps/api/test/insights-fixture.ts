// M25: a small, known set of marketing facts for the Ask your data tests, in March 2023 (no other
// sample data lives there): one new Lotus brand with two campaigns, leads, spend, emails and
// WhatsApp messages, plus three Desert Bloom leads in the same month (company isolation). The
// expected figures are written by hand below; `remove` deletes everything again.
import { randomUUID } from 'node:crypto';
import { SEED_SENDS } from '../scripts/seed-email.ts';
import { DESERT_BLOOM_ID, LOTUS_ID } from './sample-data.js';
import { asAdmin } from './test-app.js';

export const MARCH = { code: 'range', from: '2023-03-01', to: '2023-03-31' } as const;
export const FEBRUARY = { code: 'range', from: '2023-02-01', to: '2023-02-28' } as const;

/** The hand-counted answers for March 2023 on the fixture brand. */
export const EXPECTED = {
  leads: '4',
  mqls: '2',
  sqls: '1',
  won: '2',
  win_rate: '50.0',
  mql_to_sql_rate: '50.0',
  revenue: { INR: '9000.00', AED: '1000.00' },
  spend: { INR: '8000.00', AED: '100.00' },
  cost_per_lead: '2000.00',
  roas: '1.13',
  email_sent: '4',
  email_open_rate: '50.0',
  email_click_rate: '25.0',
  whatsapp_sent: '5',
  whatsapp_read_rate: '60.0',
  campaigns_active: '1',
  bySource: { form: '2', whatsapp: '1', ads: '1' },
  february: { leads: '2' },
  desertLeads: '3',
};

export type InsightsFixture = { tag: string; brand: string; brandName: string; campaign: string; campaignName: string; remove: () => Promise<void> };

export async function createInsightsFixture(): Promise<InsightsFixture> {
  const tag = Math.random().toString(36).slice(2, 8);
  const brand = randomUUID();
  const brandName = `Insights brand ${tag}`;
  const campaign = randomUUID();
  const draft = randomUUID();
  const campaignName = `Spring sale ${tag}`;
  const leads: string[] = [];
  const spend: string[] = [];
  const emails: string[] = [];
  const messages: string[] = [];
  await asAdmin(async (client) => {
    const owner = (await client.query<{ id: string }>(`SELECT m.user_id AS id FROM identity.memberships m WHERE m.tenant_id = $1 AND m.role = 'owner' ORDER BY m.created_at LIMIT 1`, [LOTUS_ID])).rows[0]!.id;
    await client.query(`INSERT INTO tenant.brands (id, tenant_id, name, default_language, status) VALUES ($1, $2, $3, 'en', 'active')`, [brand, LOTUS_ID, brandName]);
    await client.query(
      `INSERT INTO campaigns.campaigns (id, tenant_id, brand_id, name, objective, budget, currency, owner_id, owner_name, status, starts_on, ends_on)
       VALUES ($1, $2, $3, $4, 'leads', 50000, 'INR', $5, 'Owner', 'running', '2023-03-01', '2023-03-31'), ($6, $2, $3, $7, 'leads', NULL, 'INR', $5, 'Owner', 'draft', '2023-03-01', '2023-03-31')`,
      [campaign, LOTUS_ID, brand, campaignName, owner, draft, `Summer ${tag}`],
    );
    const lead = async (tenant: string, brandId: string, at: string, values: { source: string; channel?: string; campaign?: string | null; stage?: string; status?: string; mql?: boolean; sql?: boolean; amount?: string; currency?: string }) => {
      const id = randomUUID();
      leads.push(id);
      await client.query(
        `INSERT INTO pipeline.records (id, tenant_id, kind, brand_id, title, status, stage, source, channel, campaign_id, mql_at, sql_at, won_amount, won_currency, created_at, updated_at)
         VALUES ($1, $2, 'lead', $3, 'Insights test lead', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13)`,
        [id, tenant, brandId, values.status ?? 'new', values.stage ?? 'new', values.source, values.channel ?? null, values.campaign ?? null, values.mql ? at : null, values.sql ? at : null, values.amount ?? null, values.currency ?? null, at],
      );
    };
    await lead(LOTUS_ID, brand, '2023-03-05T06:30:00Z', { source: 'form', channel: 'email', campaign, stage: 'sql', status: 'won', mql: true, sql: true, amount: '9000', currency: 'INR' });
    await lead(LOTUS_ID, brand, '2023-03-05T08:30:00Z', { source: 'whatsapp', channel: 'whatsapp', campaign, stage: 'mql', mql: true });
    await lead(LOTUS_ID, brand, '2023-03-12T06:30:00Z', { source: 'form', channel: 'email' });
    await lead(LOTUS_ID, brand, '2023-03-20T06:30:00Z', { source: 'ads', channel: 'sms', campaign, status: 'won', amount: '1000', currency: 'AED' });
    await lead(LOTUS_ID, brand, '2023-02-20T06:30:00Z', { source: 'form', channel: 'email' });
    await lead(LOTUS_ID, brand, '2023-02-25T06:30:00Z', { source: 'form', channel: 'email', status: 'won', amount: '500', currency: 'INR' });
    // Desert Bloom (another company), same month.
    const desertBrand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1`, [DESERT_BLOOM_ID])).rows[0]!.id;
    for (const day of ['03', '10', '17']) await lead(DESERT_BLOOM_ID, desertBrand, `2023-03-${day}T06:30:00Z`, { source: 'form' });

    for (const [date, amount, currency, channel] of [
      ['2023-03-05', '6000', 'INR', 'ads'],
      ['2023-03-15', '2000', 'INR', 'ads'],
      ['2023-03-20', '100', 'AED', 'social'],
      ['2023-02-10', '3000', 'INR', 'ads'],
    ] as const) {
      spend.push(
        (await client.query<{ id: string }>(`INSERT INTO spend.entries (tenant_id, entry_date, amount, currency, vendor, status, campaign_id, channel) VALUES ($1, $2, $3, $4, 'Insights vendor', 'actual', $5, $6) RETURNING id`, [LOTUS_ID, date, amount, currency, campaign, channel])).rows[0]!.id,
      );
    }
    for (const [index, opened, clicked] of [
      [1, true, true],
      [2, true, false],
      [3, false, false],
      [4, false, false],
    ] as const) {
      emails.push(
        (
          await client.query<{ id: string }>(
            `INSERT INTO email.send_messages (tenant_id, send_id, brand_id, email, due_at, status, sent_at, opened_at, clicked_at) VALUES ($1, $2, $3, $4, '2023-03-08T06:00:00Z', 'sent', '2023-03-08T06:30:00Z', $5, $6) RETURNING id`,
            [LOTUS_ID, SEED_SENDS.sentSend, brand, `insights${index}.${tag}@example.in`, opened ? '2023-03-08T07:00:00Z' : null, clicked ? '2023-03-08T07:05:00Z' : null],
          )
        ).rows[0]!.id,
      );
    }
    for (const status of ['read', 'read', 'read', 'delivered', 'sent']) {
      messages.push(
        (
          await client.query<{ id: string }>(
            `INSERT INTO messaging.messages (tenant_id, brand_id, channel, kind, category, status, compliance, campaign_id, created_at) VALUES ($1, $2, 'whatsapp', 'campaign', 'marketing', $3, '{}', $4, '2023-03-09T06:30:00Z') RETURNING id`,
            [LOTUS_ID, brand, status, campaign],
          )
        ).rows[0]!.id,
      );
    }
  });
  return {
    tag,
    brand,
    brandName,
    campaign,
    campaignName,
    remove: () =>
      asAdmin(async (client) => {
        await client.query('DELETE FROM messaging.messages WHERE id = ANY($1::uuid[])', [messages]);
        await client.query('DELETE FROM email.send_messages WHERE id = ANY($1::uuid[])', [emails]);
        await client.query('DELETE FROM spend.entries WHERE id = ANY($1::uuid[])', [spend]);
        await client.query('DELETE FROM pipeline.records WHERE id = ANY($1::uuid[])', [leads]);
        await client.query('DELETE FROM campaigns.campaigns WHERE id = ANY($1::uuid[])', [[campaign, draft]]);
        await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
      }),
  };
}
