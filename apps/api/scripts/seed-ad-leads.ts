// M08-06, M08-08: Lotus Home's ad lead forms and missed-call number (`pnpm db:seed`).
// - A Meta Lead Ads connection (mock) "Lotus Home Facebook page" with two leads from the
//   "Diwali home makeover enquiry" form (one ticked the email consent question), and its health log.
// - A click-to-WhatsApp lead from the "Diwali sofa sale" ad.
// - A missed-call number +91 80000 00123 (mock provider, callback SMS) with one missed-call lead.
// Fixed ids; seeding again adds nothing. Fake numbers and .example addresses only; the mock
// connection's secrets are local-only values sealed with INTEGRATIONS_KEY.
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';

const id = (n: number) => `c0f90000-0000-4000-8000-3${String(n).padStart(11, '0')}`;
export const SEED_AD_LEADS = {
  connection: id(1),
  missedNumber: id(2),
  metaLeadA: id(11),
  metaLeadB: id(12),
  ctwaLead: id(13),
  missedLead: id(14),
  metaContactA: id(21),
  metaContactB: id(22),
  ctwaContact: id(23),
  missedContact: id(24),
};
export const SEED_META_SECRET = 'seed-meta-app-secret-lotus-home-local-only';
export const SEED_META_VERIFY_TOKEN = 'vt_seed_lotus_home_local_only';
export const SEED_MISSED_CALL_SECRET = 'whsec_seed_lotus_home_missed_call_local_only';

type Person = { id: string; name: string };

export async function seedAdLeadSamples(client: pg.Client, country: 'IN' | 'AE', people: { owner: Person; marketer: Person; manager: Person }): Promise<void> {
  if (country !== 'IN') return;
  if ((await client.query('SELECT 1 FROM leads.ad_connections WHERE id = $1', [SEED_AD_LEADS.connection])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const home = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = 'Lotus Home' AND tenant_id = $1`, [tenantId])).rows[0]?.id;
  if (!home) return;
  const campaign = (await client.query<{ id: string }>(`SELECT id FROM campaigns.campaigns WHERE name = 'Diwali offer' LIMIT 1`)).rows[0]?.id ?? null;
  const dbNow = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const hoursAgo = (hours: number) => new Date(dbNow.getTime() - hours * 3_600_000);
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  const seal = (value: string, context: string) => (box ? box.seal(value, context) : 'v1.unsealed.unsealed.unsealed');
  const { owner, marketer, manager } = people;

  // ---- The Meta Lead Ads connection (mock) ----
  await client.query(
    `INSERT INTO leads.ad_connections (id, brand_id, platform, name, mode, account_ref, secret_sealed, secret_last4, verify_token_sealed, mapping, consent_map, campaign_id, received, last_lead_at, last_polled_at, sample, created_by, created_by_name, created_at)
     VALUES ($1, $2, 'meta', 'Lotus Home Facebook page', 'mock', '100000000000001', $3, $4, $5, $6, $7, $8, 2, $9, $10, true, $11, $12, $13)`,
    [
      SEED_AD_LEADS.connection,
      home,
      seal(SEED_META_SECRET, `${tenantId}/ad-connection/${SEED_AD_LEADS.connection}/secret`),
      SEED_META_SECRET.slice(-4),
      seal(SEED_META_VERIFY_TOKEN, `${tenantId}/ad-connection/${SEED_AD_LEADS.connection}/verify`),
      JSON.stringify({ name: 'full_name', email: 'email', phone: 'phone_number', city: 'city', need: 'what_are_you_looking_for', budget: 'budget' }),
      JSON.stringify({ consent_email: ['email'], consent_whatsapp: ['whatsapp'] }),
      campaign,
      hoursAgo(2),
      hoursAgo(0.05),
      owner.id,
      owner.name,
      hoursAgo(240),
    ],
  );

  // ---- The missed-call number (mock provider) ----
  await client.query(
    `INSERT INTO leads.missed_call_numbers (id, brand_id, name, number, provider, secret_sealed, secret_last4, basis, callback, received, last_call_at, sample, created_by, created_by_name, created_at)
     VALUES ($1, $2, 'Lotus Home showroom line', '+918000000123', 'mock', $3, $4, 'service_reply_only', 'sms', 1, $5, true, $6, $7, $8)`,
    [SEED_AD_LEADS.missedNumber, home, seal(SEED_MISSED_CALL_SECRET, `${tenantId}/missed-call-number/${SEED_AD_LEADS.missedNumber}`), SEED_MISSED_CALL_SECRET.slice(-4), hoursAgo(4), owner.id, owner.name, hoursAgo(240)],
  );

  // ---- The leads ----
  const metaAd = () => ({ platform: 'meta', campaignId: '120200000000001', campaignName: 'Diwali offer', adsetId: '120200000000011', adsetName: 'Pune · home owners 28-50', adId: '120200000000111', adName: 'Diwali decor carousel', formId: '880000000000001', formName: 'Diwali home makeover enquiry' });
  type Lead = { lead: string; contact: string; name: string | null; email: string | null; phone: string | null; whatsapp: string | null; source: string; title: string; owner: Person; hours: number; details: object; basis: string; channel: string; ad: object | null; utm: object; ref: string | null };
  const leads: Lead[] = [
    { lead: SEED_AD_LEADS.metaLeadA, contact: SEED_AD_LEADS.metaContactA, name: 'Neha Joshi', email: 'neha.joshi@example.in', phone: '+919876500041', whatsapp: null, source: 'ad_meta', title: 'Meta ads: Diwali home makeover enquiry', owner: marketer, hours: 2, details: { need: 'Living room makeover', budget: '₹1.5 lakh' }, basis: 'consent', channel: 'email', ad: metaAd(), utm: { utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'diwali-offer' }, ref: 'meta:seed-meta-lead-0001' },
    { lead: SEED_AD_LEADS.metaLeadB, contact: SEED_AD_LEADS.metaContactB, name: 'Rohit Patil', email: 'rohit.patil@example.in', phone: '+919876500042', whatsapp: null, source: 'ad_meta', title: 'Meta ads: Diwali home makeover enquiry', owner: manager, hours: 20, details: { need: 'Bedroom wardrobe', budget: '₹80,000' }, basis: 'service_reply_only', channel: 'email', ad: metaAd(), utm: { utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'diwali-offer' }, ref: 'meta:seed-meta-lead-0002' },
    {
      lead: SEED_AD_LEADS.ctwaLead,
      contact: SEED_AD_LEADS.ctwaContact,
      name: null,
      email: null,
      phone: null,
      whatsapp: '+919876500043',
      source: 'click_to_whatsapp',
      title: 'Click-to-WhatsApp: Diwali sofa sale: chat with us',
      owner: marketer,
      hours: 6,
      details: { message: 'Hi, I saw your ad. Is the teak sofa set still on offer?' },
      basis: 'service_reply_only',
      channel: 'whatsapp',
      ad: { platform: 'meta', kind: 'click_to_whatsapp', sourceType: 'ad', adId: '120200000000222', headline: 'Diwali sofa sale: chat with us', sourceUrl: 'https://fb.me/lotus-home-sofa-sale.example', ctwaClid: 'seed-ctwa-clid-0001' },
      utm: { utm_source: 'facebook', utm_medium: 'click_to_whatsapp' },
      ref: 'ctwa:seed-ctwa-clid-0001',
    },
    { lead: SEED_AD_LEADS.missedLead, contact: SEED_AD_LEADS.missedContact, name: null, email: null, phone: '+919876500044', whatsapp: null, source: 'missed_call', title: 'Missed call: Lotus Home showroom line', owner: manager, hours: 4, details: { message: 'Missed call to +918000000123 (Lotus Home showroom line)' }, basis: 'service_reply_only', channel: 'sms', ad: null, utm: {}, ref: null },
  ];
  for (const item of leads) {
    const at = hoursAgo(item.hours);
    const [first, ...rest] = item.name ? item.name.split(' ') : [null];
    const display = item.name ?? item.whatsapp ?? item.phone!;
    await client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, phone, whatsapp, language, country, city, source, brand_ids, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'en', 'IN', $8, $9, ARRAY[$10::uuid], true, $11, $11) ON CONFLICT (id) DO NOTHING`,
      [item.contact, first, rest.join(' ') || null, display, item.email, item.phone, item.whatsapp, item.source === 'ad_meta' ? 'Pune' : null, item.source, home, at],
    );
    await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source) VALUES ($1, 'lead_received', $2, $3, $4, $5)`, [item.contact, at, item.channel === 'whatsapp' ? 'whatsapp' : null, JSON.stringify({ via: item.title, source: item.source }), item.source]);
    const reply =
      item.source === 'missed_call'
        ? { status: 'skipped', channel: 'sms', template: null, reasons: [{ code: 'lead_no_template' }], failure: null, messageId: null, at: new Date(at.getTime() + 30_000).toISOString() }
        : item.source === 'click_to_whatsapp'
          ? { status: 'skipped', channel: 'whatsapp', template: null, reasons: [{ code: 'lead_no_template' }], failure: null, messageId: null, at: new Date(at.getTime() + 30_000).toISOString() }
          : { status: 'sent', channel: 'email', template: 'Thanks for your enquiry (EN)', reasons: [], failure: null, messageId: 'seed', at: new Date(at.getTime() + 45_000).toISOString() };
    await client.query(
      `INSERT INTO pipeline.records (id, kind, brand_id, contact_id, title, status, stage, source, system, consent_basis, owner_id, owner_name, assigned_at, sla_due_at, details, channel, auto_reply, external_ref, utm, ad, campaign_id, last_activity_at, sample, created_at, updated_at)
       VALUES ($1, 'lead', $2, $3, $4, 'new', 'new', $5, 'built_in', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $9, true, $9, $9)`,
      [
        item.lead,
        home,
        item.contact,
        item.title,
        item.source,
        item.basis,
        item.owner.id,
        item.owner.name,
        at,
        new Date(at.getTime() + 24 * 3_600_000),
        JSON.stringify(item.details),
        item.channel,
        JSON.stringify(reply),
        item.ref,
        JSON.stringify(item.utm),
        item.ad ? JSON.stringify(item.ad) : null,
        item.source === 'ad_meta' ? campaign : null,
      ],
    );
    for (const [type, data, when] of [
      ['created', { source: item.source }, at],
      ['assigned', { owner: item.owner.name, rule: 'fallback' }, at],
      ['auto_reply', { status: reply.status, channel: reply.channel }, new Date(at.getTime() + 45_000)],
    ] as const) {
      await client.query('INSERT INTO pipeline.lead_events (lead_id, type, data, occurred_at) VALUES ($1, $2, $3, $4)', [item.lead, type, JSON.stringify(data), when]);
    }
  }
  // Neha ticked the email question on the Meta form: recorded with the form id and the words shown.
  await client.query(
    `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, language, proof, sample) VALUES ($1, 'email', 'given', 'ad_lead_form', $2, 'en', $3, true)`,
    [SEED_AD_LEADS.metaContactA, hoursAgo(2), 'Meta ads lead form 880000000000001 ("Diwali home makeover enquiry"), lead seed-meta-lead-0001, connection "Lotus Home Facebook page" — "Yes, Lotus Home may email me offers and updates."'],
  );
  // The connection's health log: two leads and one refused delivery (a bad signature) between them.
  const log = [
    { kind: 'lead', via: 'webhook', ref: 'seed-meta-lead-0002', lead: SEED_AD_LEADS.metaLeadB, outcome: 'created', consents: 0, hours: 20 },
    { kind: 'error', via: 'webhook', ref: null, lead: null, outcome: 'webhook_signature_invalid', consents: 0, hours: 9 },
    { kind: 'lead', via: 'webhook', ref: 'seed-meta-lead-0001', lead: SEED_AD_LEADS.metaLeadA, outcome: 'created', consents: 1, hours: 2 },
  ];
  for (const entry of log) {
    await client.query(`INSERT INTO leads.ad_lead_log (connection_id, kind, via, platform_lead_id, lead_id, outcome, ad, consents, occurred_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [
      SEED_AD_LEADS.connection,
      entry.kind,
      entry.via,
      entry.ref,
      entry.lead,
      entry.outcome,
      entry.kind === 'lead' ? JSON.stringify(metaAd()) : null,
      entry.consents,
      hoursAgo(entry.hours),
    ]);
  }
  await client.query(`UPDATE leads.ad_connections SET last_error = 'webhook_signature_invalid', last_error_at = $2 WHERE id = $1`, [SEED_AD_LEADS.connection, hoursAgo(9)]);
  await client.query(`INSERT INTO leads.missed_calls (number_id, call_id, from_phone, lead_id, outcome, called_at, received_at) VALUES ($1, 'seed-call-0001', '+919876500044', $2, 'created', $3, $3)`, [SEED_AD_LEADS.missedNumber, SEED_AD_LEADS.missedLead, hoursAgo(4)]);
}
