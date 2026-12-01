// M00-08: sample approval requests for the Inbox (`pnpm db:seed`), so it can be tried before any
// business module exists. Type `sample.agent-proposal`: approving one only marks it applied.
// Each has a fixed id: seeding again adds nothing, and a sample someone decided stays decided.
import type pg from 'pg';

type Requester = { agent: string; for: string } | { user: string };

type SampleRequest = {
  id: string;
  title: string;
  record: { type: string; label: string };
  by: Requester;
  confidence?: string;
  audienceSize?: number;
  spend?: string;
  risk: 'low' | 'normal' | 'high';
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  reasons: { code: string; params?: Record<string, unknown> }[];
};

const LOTUS: SampleRequest[] = [
  {
    id: 'b0b00000-0000-4000-8000-000000000201',
    title: 'Move the Diwali email to Friday 10:00',
    record: { type: 'campaign', label: 'Diwali offers 2026' },
    by: { agent: 'Strategist', for: 'owner@lotusretail.test' },
    confidence: '0.92',
    audienceSize: 12000,
    risk: 'normal',
    before: { sendTime: 'Thursday 18:00', subject: 'Diwali offers inside' },
    after: { sendTime: 'Friday 10:00', subject: 'Your Diwali offers: up to 30% off' },
    reasons: [
      { code: 'agent_proposal' },
      { code: 'sample_better_open_rate', params: { day: 'Friday', percent: 18 } },
      { code: 'contacts_customers' },
    ],
  },
  {
    id: 'b0b00000-0000-4000-8000-000000000202',
    title: 'New Instagram caption for Lotus Kids',
    record: { type: 'content', label: 'Lotus Kids winter post' },
    by: { agent: 'Content', for: 'marketer@lotusretail.test' },
    confidence: '0.78',
    risk: 'low',
    before: { caption: 'New winter range now in store.' },
    after: { caption: 'Cosy, colourful and ready to play: our winter range is here.' },
    reasons: [{ code: 'agent_proposal' }, { code: 'sample_brand_voice' }],
  },
  {
    id: 'b0b00000-0000-4000-8000-000000000203',
    title: 'Raise the Lotus Home search budget',
    record: { type: 'campaign', label: 'Lotus Home search' },
    by: { agent: 'Ads', for: 'manager@lotusretail.test' },
    confidence: '0.71',
    spend: '150000',
    risk: 'high',
    before: { dailyBudget: 'INR 3,000', campaign: 'Lotus Home search' },
    after: { dailyBudget: 'INR 5,000', campaign: 'Lotus Home search' },
    reasons: [
      { code: 'agent_proposal' },
      { code: 'spend_over_limit', params: { spend: { amount: '150000', currency: 'INR' }, limit: { amount: '0', currency: 'INR' } } },
      { code: 'sample_lower_cost', params: { percent: 22 } },
    ],
  },
  {
    id: 'b0b00000-0000-4000-8000-000000000204',
    title: 'Weekend sale SMS to 8,000 customers',
    record: { type: 'campaign', label: 'Weekend sale' },
    by: { user: 'marketer@lotusretail.test' },
    audienceSize: 8000,
    risk: 'normal',
    before: null,
    after: { channel: 'SMS', audience: 'Weekend shoppers', sendTime: 'Saturday 10:00' },
    reasons: [{ code: 'audience_over_limit', params: { audience: 8000, limit: 5000 } }, { code: 'contacts_customers' }],
  },
];

const DESERT_BLOOM: SampleRequest[] = [
  {
    id: 'b0b00000-0000-4000-8000-000000000101',
    title: 'Start the Ramadan WhatsApp journey on 18 February',
    record: { type: 'journey', label: 'Ramadan greetings' },
    by: { agent: 'Strategist', for: 'owner@desertbloom.test' },
    confidence: '0.88',
    audienceSize: 4200,
    risk: 'normal',
    before: { startDate: '25 February' },
    after: { startDate: '18 February' },
    reasons: [
      { code: 'agent_proposal' },
      { code: 'sample_festival', params: { festival: 'Ramadan', days: 79 } },
      { code: 'contacts_customers' },
    ],
  },
  {
    id: 'b0b00000-0000-4000-8000-000000000102',
    title: 'Arabic headline for the DSF banner',
    record: { type: 'content', label: 'DSF banner' },
    by: { agent: 'Content', for: 'owner@desertbloom.test' },
    confidence: '0.94',
    risk: 'low',
    before: { headline: 'Dubai Shopping Festival offers' },
    after: { headline: 'عروض مهرجان دبي للتسوق' },
    reasons: [{ code: 'agent_proposal' }, { code: 'sample_brand_voice' }],
  },
  {
    id: 'b0b00000-0000-4000-8000-000000000103',
    title: 'Shift AED 2,000 from Meta to Google Ads',
    record: { type: 'budget', label: 'December ads' },
    by: { agent: 'Ads', for: 'owner@desertbloom.test' },
    confidence: '0.66',
    spend: '2000',
    risk: 'high',
    before: { metaBudget: 'AED 6,000', googleBudget: 'AED 4,000' },
    after: { metaBudget: 'AED 4,000', googleBudget: 'AED 6,000' },
    reasons: [{ code: 'agent_proposal' }, { code: 'sample_lower_cost', params: { percent: 15 } }],
  },
  {
    id: 'b0b00000-0000-4000-8000-000000000104',
    title: 'Email the new collection to 3,500 subscribers',
    record: { type: 'campaign', label: 'New collection' },
    by: { user: 'agency@example.test' },
    audienceSize: 3500,
    risk: 'normal',
    before: null,
    after: { channel: 'Email', audience: 'Newsletter subscribers', subject: 'Our new collection has arrived' },
    reasons: [{ code: 'audience_over_limit', params: { audience: 3500, limit: 0 } }, { code: 'contacts_customers' }],
  },
];

/** Adds the sample requests of one company (its company id is already set on `client`). */
export async function seedInboxSamples(client: pg.Client, country: 'IN' | 'AE', people: Map<string, { id: string; name: string }>): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('inbox.requests') AS found`);
  if (!tables[0].found) return;
  for (const sample of country === 'IN' ? LOTUS : DESERT_BLOOM) {
    const person = people.get('user' in sample.by ? sample.by.user : sample.by.for);
    if (!person) continue;
    const agent = 'agent' in sample.by ? sample.by.agent : null;
    const { rowCount } = await client.query(
      `INSERT INTO inbox.requests (id, type, title, record_type, record_label, requester_type, requester_id, requester_name,
         agent_name, confidence, audience_size, spend, currency, before, after, reasons, risk, sample)
       SELECT $1, 'sample.agent-proposal', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
              CASE WHEN $11::numeric IS NULL THEN NULL ELSE currency END, $12, $13, $14, $15, true
         FROM tenant.companies WHERE id = app.current_tenant_id()
       ON CONFLICT (id) DO NOTHING`,
      [
        sample.id,
        sample.title,
        sample.record.type,
        sample.record.label,
        agent ? 'agent' : 'user',
        person.id,
        person.name,
        agent,
        sample.confidence ?? null,
        sample.audienceSize ?? null,
        sample.spend ?? null,
        sample.before,
        sample.after,
        JSON.stringify(sample.reasons),
        sample.risk,
      ],
    );
    if (rowCount) {
      await client.query(
        `INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, agent_name)
         VALUES ($1, 'raised', $2, $3, $4, $5)`,
        [sample.id, agent ? 'agent' : 'user', person.id, person.name, agent],
      );
    }
  }
}
