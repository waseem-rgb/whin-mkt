// M08-07, M08-10 and the M08-08 qualifying flow (`pnpm db:seed`).
// - Lotus Home: an IndiaMART connection (email parsing) with two leads from forwarded notification
//   emails (one won, ₹72,000), a hand-entered IndiaMART subscription cost for this month (₹15,000)
//   and a WhatsApp qualifying flow (budget buttons, city, timeline) for click-to-WhatsApp and
//   missed-call leads.
// - Desert Bloom: a Bayut connection (email parsing) with one lead that stated email consent; it is
//   won (AED 9,500).
// Fixed ids; seeding again adds nothing. Fake numbers (98765 001xx, 050 000 01xx) and .example
// addresses only; the signing secrets are local-only values sealed with INTEGRATIONS_KEY.
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';

const id = (n: number) => `c0f90000-0000-4000-8000-4${String(n).padStart(11, '0')}`;
export const SEED_SITES = {
  indiamart: id(1),
  bayut: id(2),
  imLeadA: id(11),
  imLeadB: id(12),
  bayutLead: id(13),
  imContactA: id(21),
  imContactB: id(22),
  bayutContact: id(23),
  imCost: id(31),
};
export const SEED_INDIAMART_SECRET = 'whsec_seed_lotus_home_indiamart_local_only';
export const SEED_BAYUT_SECRET = 'whsec_seed_desert_bloom_bayut_local_only';

type Person = { id: string; name: string };

export async function seedSiteRoiSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person, marketer: Person): Promise<void> {
  const connection = country === 'IN' ? SEED_SITES.indiamart : SEED_SITES.bayut;
  if ((await client.query('SELECT 1 FROM leads.site_connections WHERE id = $1', [connection])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [country === 'IN' ? 'Lotus Home' : 'Desert Bloom', tenantId])).rows[0]?.id;
  if (!brand) return;
  const dbNow = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const hoursAgo = (hours: number) => new Date(dbNow.getTime() - hours * 3_600_000);
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  const seal = (value: string, context: string) => (box ? box.seal(value, context) : 'v1.unsealed.unsealed.unsealed');
  const secret = country === 'IN' ? SEED_INDIAMART_SECRET : SEED_BAYUT_SECRET;

  await client.query(
    `INSERT INTO leads.site_connections (id, brand_id, site, name, method, secret_sealed, secret_last4, inbound_address, default_basis, received, last_lead_at, sample, created_by, created_by_name, created_at)
     VALUES ($1, $2, $3, $4, 'email', $5, $6, $7, 'service_reply_only', $8, $9, true, $10, $11, $12)`,
    [
      connection,
      brand,
      country === 'IN' ? 'indiamart' : 'bayut',
      country === 'IN' ? 'Lotus Home on IndiaMART' : 'Desert Bloom on Bayut',
      seal(secret, `${tenantId}/site-connection/${connection}`),
      secret.slice(-4),
      country === 'IN' ? 'lotus-home+indiamart-5eed0001@leads.whin-mkt.example' : 'desert-bloom+bayut-5eed0002@leads.whin-mkt.example',
      country === 'IN' ? 2 : 1,
      hoursAgo(country === 'IN' ? 5 : 30),
      owner.id,
      owner.name,
      hoursAgo(24 * 14),
    ],
  );

  type Lead = { lead: string; contact: string; name: string; email: string; phone: string; city: string; listing: string; enquiry: string; hours: number; details: Record<string, string>; basis: string; won: { amount: string; currency: string } | null; source: string; siteName: string; site: string };
  const leads: Lead[] =
    country === 'IN'
      ? [
          { lead: SEED_SITES.imLeadA, contact: SEED_SITES.imContactA, name: 'Anil Kumar', email: 'anil.kumar@example.in', phone: '+919876500111', city: 'Pune', listing: 'Teak Wood Sofa Set', enquiry: 'IM-SEED-0001', hours: 24 * 9, details: { need: 'Need a 5-seater teak sofa set for a new office lounge.', budget: 'Rs. 60,000 to 80,000', urgency: 'Within 2 weeks' }, basis: 'service_reply_only', won: { amount: '72000', currency: 'INR' }, source: 'site_indiamart', siteName: 'IndiaMART', site: 'indiamart' },
          { lead: SEED_SITES.imLeadB, contact: SEED_SITES.imContactB, name: 'Leela Rajwade', email: 'leela.rajwade@example.in', phone: '+919876500112', city: 'Pune', listing: 'Dining Table 6 Seater', enquiry: 'IM-SEED-0002', hours: 5, details: { need: 'Dining table for 6 in sheesham wood', budget: 'Rs. 40,000' }, basis: 'service_reply_only', won: null, source: 'site_indiamart', siteName: 'IndiaMART', site: 'indiamart' },
        ]
      : [{ lead: SEED_SITES.bayutLead, contact: SEED_SITES.bayutContact, name: 'Omar Haddad', email: 'omar.haddad@example.ae', phone: '+971500000131', city: 'Dubai', listing: '2 BR apartment, Dubai Marina', enquiry: 'BY-SEED-0001', hours: 30, details: { need: '2 BR apartment, Dubai Marina', message: 'Is it available from January?' }, basis: 'consent', won: { amount: '9500', currency: 'AED' }, source: 'site_bayut', siteName: 'Bayut', site: 'bayut' }];

  for (const item of leads) {
    const at = hoursAgo(item.hours);
    const [first, ...rest] = item.name.split(' ');
    await client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, phone, language, country, city, source, brand_ids, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'en', $7, $8, $9, ARRAY[$10::uuid], true, $11, $11) ON CONFLICT (id) DO NOTHING`,
      [item.contact, first, rest.join(' '), item.name, item.email, item.phone, country, item.city, item.source, brand, at],
    );
    await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, summary, source) VALUES ($1, 'lead_received', $2, $3, $4)`, [item.contact, at, JSON.stringify({ via: `${item.siteName}: ${item.listing}`, source: item.source }), item.source]);
    // M10 fix round 1 (CW-8): the stages of a won sample lead are in the past and in order, even
    // for a lead that came in only hours ago (up to 2 days to SQL, up to 4 days to won).
    const span = item.hours * 3_600_000;
    const handed = new Date(at.getTime() + Math.min(2 * 86_400_000, Math.floor(span * 0.4)));
    const closed = item.won ? new Date(at.getTime() + Math.min(4 * 86_400_000, Math.floor(span * 0.8))) : null;
    await client.query(
      `INSERT INTO pipeline.records (id, kind, brand_id, contact_id, title, status, stage, sales_status, source, system, consent_basis, owner_id, owner_name, assigned_at, sla_due_at, contacted_at, details, channel, external_ref, utm, ad,
         mql_at, sql_at, accepted_at, closed_at, won_amount, won_currency, last_activity_at, sample, created_at, updated_at)
       VALUES ($1, 'lead', $2, $3, $4, $5, $6, $7, $8, 'built_in', $9, $10, $11, $12, $13, $14, $15, 'email', $16, $17, $18, $19, $19, $19, $20, $21, $22, $12, true, $12, $12)`,
      [
        item.lead,
        brand,
        item.contact,
        `${item.siteName}: ${item.listing}`,
        item.won ? 'won' : 'new',
        item.won ? 'sql' : 'new',
        item.won ? 'accepted' : null,
        item.source,
        item.basis,
        marketer.id,
        marketer.name,
        at,
        new Date(at.getTime() + 24 * 3_600_000),
        item.won ? new Date(at.getTime() + 3_600_000) : null,
        JSON.stringify(item.details),
        `${item.site}:${item.enquiry}`,
        JSON.stringify({ utm_source: item.site, utm_medium: 'directory' }),
        JSON.stringify({ platform: 'site', kind: 'site', site: item.site, siteName: item.siteName, enquiryId: item.enquiry, listing: item.listing, connection: country === 'IN' ? 'Lotus Home on IndiaMART' : 'Desert Bloom on Bayut' }),
        item.won ? handed : null,
        closed,
        item.won?.amount ?? null,
        item.won?.currency ?? null,
      ],
    );
    const events: [string, object, Date][] = [
      ['created', { source: item.source }, at],
      ['assigned', { owner: marketer.name, rule: 'fallback' }, at],
    ];
    if (item.won && closed) {
      events.push(['hand_off', { from: 'mql', to: 'sql' }, handed], ['won', { from: 'accepted', to: 'won' }, closed], ['won_amount', { amount: item.won.amount, currency: item.won.currency }, closed]);
    }
    for (const [type, data, when] of events) await client.query('INSERT INTO pipeline.lead_events (lead_id, type, data, actor_name, occurred_at) VALUES ($1, $2, $3, $4, $5)', [item.lead, type, JSON.stringify(data), type === 'created' ? null : marketer.name, when]);
    await client.query(`INSERT INTO leads.site_lead_log (connection_id, kind, via, enquiry_id, lead_id, outcome, listing, consent, occurred_at) VALUES ($1, 'lead', 'email', $2, $3, 'created', $4, $5, $6)`, [connection, item.enquiry, item.lead, item.listing, item.basis === 'consent', at]);
    if (item.basis === 'consent') {
      await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, language, proof, sample) VALUES ($1, 'email', 'given', 'lead_site', $2, 'en', $3, true)`, [
        item.contact,
        at,
        `Bayut enquiry ${item.enquiry} ("${item.listing}"), connection "Desert Bloom on Bayut", by email — "The enquirer agreed to be contacted by email about this property."`,
      ]);
    }
  }

  if (country !== 'IN') return;
  // An email no parser could read, between the two leads (the health page shows it).
  await client.query(`INSERT INTO leads.site_lead_log (connection_id, kind, via, outcome, occurred_at) VALUES ($1, 'error', 'email', 'site_lead_parse_failed', $2)`, [connection, hoursAgo(48)]);
  // The IndiaMART subscription, typed in for this month.
  await client.query(
    `INSERT INTO leads.source_costs (id, brand_id, source, month, amount, currency, note, sample, created_by, created_by_name, updated_by_name, created_at)
     VALUES ($1, $2, 'site_indiamart', date_trunc('month', now())::date, 15000, 'INR', 'IndiaMART Leader subscription (monthly share)', true, $3, $4, $4, $5)`,
    [SEED_SITES.imCost, brand, owner.id, owner.name, hoursAgo(24 * 3)],
  );
  // The WhatsApp qualifying flow for click-to-WhatsApp and missed-call leads.
  await client.query(
    `INSERT INTO leads.qualifying_flows (brand_id, enabled, questions, sources, sample, updated_by, updated_by_name) VALUES ($1, true, $2, ARRAY['click_to_whatsapp', 'missed_call'], true, $3, $4) ON CONFLICT DO NOTHING`,
    [
      brand,
      JSON.stringify([
        { id: 'q1', kind: 'buttons', text: 'Thanks for reaching Lotus Home! What budget do you have in mind?', options: ['Under ₹50,000', '₹50,000–1 lakh', 'Above ₹1 lakh'], field: 'budget' },
        { id: 'q2', kind: 'text', text: 'Which city should we deliver to?', options: [], field: 'city' },
        { id: 'q3', kind: 'buttons', text: 'When do you need it?', options: ['This week', 'This month', 'Just looking'], field: 'timeline' },
      ]),
      owner.id,
      owner.name,
    ],
  );
}
