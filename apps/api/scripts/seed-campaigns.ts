// M04-01, M04-04: sample campaigns (`pnpm db:seed`). Fixed ids: seeding again adds nothing.
// Lotus Retail: Diwali offer (approved, Running, on the Diwali WhatsApp slot), Republic Day sale
// (Draft, on the Republic Day WhatsApp slot), Monsoon email (Completed). Desert Bloom: Ramadan
// showroom (Awaiting approval, raised by the agency for the Desert Bloom brand, in the Inbox).
// M04-02: their activities (Diwali: WhatsApp, email, social, ad with results; Ramadan: event, SMS).
import type pg from 'pg';

const id = (company: 'a' | 'b', n: number) => `ca400000-0000-4000-8000-${company === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const planId = (c: 'a' | 'b') => `91a00000-0000-4000-8000-1${c === 'a' ? '1' : '2'}0000000000`;
const slotId = (c: 'a' | 'b', n: number) => `91a00000-0000-4000-8000-4${c === 'a' ? '1' : '2'}${String(n).padStart(10, '0')}`;
const segmentId = (c: 'a' | 'b', n: number) => `5e900000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const REQUEST_ID = 'b0b00000-0000-4000-8000-000000000401';

type Person = { id: string; name: string };

export async function seedCampaignSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person, author: Person): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('campaigns.campaigns') AS found`);
  if (!tables[0].found) return;
  const c = country === 'IN' ? 'a' : 'b';
  if ((await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [id(c, 1)])).rowCount) {
    await seedActivitySamples(client, c, author);
    return;
  }
  const currency = country === 'IN' ? 'INR' : 'AED';
  const brand = async (name: string) => (await client.query(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [name])).rows[0]?.id ?? null;
  type Sample = {
    n: number; name: string; objective: string; brand: string | null; slot: number | null; segments: number[]; channels: string[]; message: string;
    starts: string; ends: string; budget: string; status: string; approved: 'inbox' | 'within_rules' | null; leadSource: string | null; by: Person;
  };
  const samples: Sample[] =
    c === 'a'
      ? [
          { n: 1, name: 'Diwali offer', objective: 'sales', brand: 'Lotus Home', slot: 1, segments: [2], channels: ['email', 'whatsapp'], message: 'Up to 30% off on Diwali gifts, home decor and lights. Offer ends 15 December.', starts: '2026-11-01', ends: '2026-12-15', budget: '180000', status: 'running', approved: 'inbox', leadSource: 'diwali_offer', by: author },
          { n: 2, name: 'Republic Day sale', objective: 'sales', brand: null, slot: 4, segments: [1], channels: ['whatsapp', 'email'], message: 'Republic Day weekend sale: extra 10% for returning customers.', starts: '2027-01-20', ends: '2027-01-26', budget: '120000', status: 'draft', approved: null, leadSource: null, by: author },
          { n: 3, name: 'Monsoon email', objective: 'retention', brand: null, slot: null, segments: [3], channels: ['email'], message: 'Monsoon care tips and a 15% coupon for new sign-ups.', starts: '2026-07-01', ends: '2026-07-31', budget: '40000', status: 'completed', approved: 'within_rules', leadSource: null, by: author },
        ]
      : [
          { n: 1, name: 'Ramadan showroom', objective: 'event', brand: 'Desert Bloom', slot: 0, segments: [3], channels: ['email', 'sms'], message: 'Ramadan evenings at our Dubai showroom: private previews after iftar.', starts: '2027-02-18', ends: '2027-03-19', budget: '20000', status: 'awaiting_approval', approved: null, leadSource: null, by: author },
        ];
  for (const s of samples) {
    const approvedAt = s.approved ? (s.status === 'completed' ? '2026-06-25T06:00:00Z' : '2026-10-28T06:00:00Z') : null;
    const approver = s.approved === 'inbox' ? owner : s.approved ? s.by : null;
    const snapshot = s.approved ? JSON.stringify({ segmentIds: s.segments.map((n) => segmentId(c, n)), channels: s.channels, message: s.message, startsOn: s.starts, endsOn: s.ends, budget: s.budget }) : null;
    await client.query(
      `INSERT INTO campaigns.campaigns (id, brand_id, name, objective, plan_id, slot_id, segment_ids, channels, message, starts_on, ends_on, budget, currency, lead_source, status,
         approved_version, approved_by, approved_by_name, approved_at, approval_mode, approved_snapshot, inbox_request_id, owner_id, owner_name, sample, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, true, $23, $23)`,
      [
        id(c, s.n), s.brand ? await brand(s.brand) : null, s.name, s.objective, s.slot === null ? null : planId(c), s.slot === null ? null : slotId(c, s.slot),
        s.segments.map((n) => segmentId(c, n)), s.channels, s.message, s.starts, s.ends, s.budget, currency, s.leadSource, s.status,
        s.approved ? 1 : null, approver?.id ?? null, approver?.name ?? null, approvedAt, s.approved, snapshot, s.status === 'awaiting_approval' ? REQUEST_ID : null, s.by.id, s.by.name,
      ],
    );
    const log = (event: string, after: Record<string, unknown>, actor: Person, at: string) =>
      client.query(`INSERT INTO campaigns.activity (campaign_id, version, event, after, actor_id, actor_name, occurred_at) VALUES ($1, 1, $2, $3, $4, $5, $6)`, [id(c, s.n), event, JSON.stringify(after), actor.id, actor.name, at]);
    await log('created', { name: s.name, status: 'draft' }, s.by, '2026-06-20T06:00:00Z');
    if (s.approved === 'inbox') await log('approved', { status: 'scheduled', approvedBy: owner.name }, owner, approvedAt!);
    if (s.approved === 'within_rules') await log('cleared_within_rules', { status: 'scheduled' }, s.by, approvedAt!);
    if (s.status === 'awaiting_approval') {
      await log('submitted', { status: 'awaiting_approval', inboxRequestId: REQUEST_ID }, s.by, '2026-11-30T06:00:00Z');
      await client.query(
        `INSERT INTO inbox.requests (id, type, title, record_type, record_id, record_label, requester_type, requester_id, requester_name, audience_size, spend, currency, after, reasons, risk, sample)
         VALUES ($1, 'campaign.approval', $2, 'campaign', $3, $2, 'user', $4, $5, 8, $6, $7, $8, $9, 'normal', true) ON CONFLICT (id) DO NOTHING`,
        [
          REQUEST_ID, s.name, id(c, s.n), s.by.id, s.by.name, s.budget, currency,
          JSON.stringify({ audience: '8', leftOut: '0', budget: `AED ${s.budget}`, channels: 'email, sms', dates: `${s.starts} – ${s.ends}`, message: s.message, slotRemaining: 'AED 25,000' }),
          JSON.stringify([{ code: 'campaign_rule_always' }, { code: 'contacts_customers' }]),
        ],
      );
      await client.query(`INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name) VALUES ($1, 'raised', 'user', $2, $3)`, [REQUEST_ID, s.by.id, s.by.name]);
      // Desert Bloom asks for every campaign to be approved.
      await client.query(`INSERT INTO campaigns.approval_rules (always, max_audience, max_budget) VALUES (true, 5000, 50000) ON CONFLICT DO NOTHING`);
    }
  }
  await seedActivitySamples(client, c, author);
}

/** M04-02: sample activities (fixed ids; added once, also to a database seeded before M04-02). */
async function seedActivitySamples(client: pg.Client, c: 'a' | 'b', author: Person): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('campaigns.activities') AS found`);
  if (!tables[0].found) return;
  const activityId = (n: number) => `ac700000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
  if ((await client.query('SELECT 1 FROM campaigns.activities WHERE id = $1', [activityId(1)])).rowCount) return;
  // A database seeded before M04-02: the messaging channels the activities use are on the campaigns.
  if (c === 'a') {
    await client.query(`UPDATE campaigns.campaigns SET channels = ARRAY['email', 'whatsapp'], approved_snapshot = jsonb_set(approved_snapshot, '{channels}', '["email", "whatsapp"]') WHERE id = $1 AND NOT ('email' = ANY(channels))`, [id(c, 1)]);
  } else {
    await client.query(`UPDATE campaigns.campaigns SET channels = ARRAY['email', 'sms'] WHERE id = $1 AND NOT ('sms' = ANY(channels))`, [id(c, 1)]);
  }
  type Sample = { n: number; type: string; name: string; status: string; starts: string; ends: string; cost: string | null; url: string | null; utm: [string, string, string, string]; reach: number | null; clicks: number | null; leads: number | null; note: string };
  const samples: Sample[] =
    c === 'a'
      ? [
          { n: 1, type: 'whatsapp', name: 'Diwali offer broadcast', status: 'completed', starts: '2026-11-05T10:00', ends: '2026-11-05T10:30', cost: '12000', url: 'https://lotusretail.example/diwali', utm: ['whatsapp', 'messaging', 'diwali-offer', 'diwali-offer-broadcast'], reach: 4200, clicks: 610, leads: 85, note: 'Sent by the WhatsApp agency; figures from their report.' },
          { n: 2, type: 'email', name: 'Diwali gift guide email', status: 'completed', starts: '2026-11-08T09:00', ends: '2026-11-08T09:30', cost: '3500.50', url: 'https://lotusretail.example/diwali/gifts', utm: ['email', 'email', 'diwali-offer', 'diwali-gift-guide-email'], reach: 2800, clicks: 340, leads: 42, note: '' },
          { n: 3, type: 'social', name: 'Diwali lights reel', status: 'completed', starts: '2026-11-10T18:00', ends: '2026-11-14T18:00', cost: '8000', url: null, utm: ['social', 'social', 'diwali-offer', 'diwali-lights-reel'], reach: 15000, clicks: 900, leads: null, note: '' },
          { n: 4, type: 'ad', name: 'Meta ads: Diwali decor', status: 'running', starts: '2026-11-15T00:00', ends: '2026-12-15T23:30', cost: '45000', url: 'https://lotusretail.example/diwali/decor', utm: ['ads', 'cpc', 'diwali-offer', 'meta-ads-diwali-decor'], reach: 52000, clicks: 2100, leads: 120, note: 'Results up to 1 December.' },
        ]
      : [
          { n: 1, type: 'event', name: 'Iftar preview evening', status: 'scheduled', starts: '2027-02-25T19:30', ends: '2027-02-25T22:30', cost: '6000', url: null, utm: ['event', 'offline', 'ramadan-showroom', 'iftar-preview-evening'], reach: null, clicks: null, leads: null, note: '' },
          { n: 2, type: 'sms', name: 'Showroom evening reminder', status: 'draft', starts: '2027-02-24T11:00', ends: '2027-02-24T11:15', cost: '250', url: 'https://desertbloom.example/ramadan', utm: ['sms', 'sms', 'ramadan-showroom', 'showroom-evening-reminder'], reach: null, clicks: null, leads: null, note: '' },
        ];
  for (const a of samples) {
    await client.query(
      `INSERT INTO campaigns.activities (id, campaign_id, type, name, status, starts_at, ends_at, owner_id, owner_name, cost, destination_url, utm_source, utm_medium, utm_campaign, utm_content,
         reach, clicks, leads, result_note, sample, created_by, updated_by)
       SELECT $1, $2, $3, $4, $5, $6::timestamp AT TIME ZONE co.time_zone, $7::timestamp AT TIME ZONE co.time_zone, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, true, $8, $8
         FROM tenant.companies co WHERE co.id = current_setting('app.tenant_id')::uuid`,
      [activityId(a.n), id(c, 1), a.type, a.name, a.status, a.starts, a.ends, author.id, author.name, a.cost, a.url, ...a.utm, a.reach, a.clicks, a.leads, a.note],
    );
  }
}
