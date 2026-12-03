// M10-02, M10-03, M10-04 (`pnpm db:seed`): touchpoints that make the attribution models disagree.
// - Lotus Home (INR): Kavya Menon saw a Republic Day sale search ad, came in through the Diwali
//   Meta ad, clicked the Diwali last-call email and the Diwali WhatsApp, and was won (₹90,000);
//   Arjun Rao read the Monsoon email, filled the website form, clicked the Diwali WhatsApp and was
//   won (₹45,000); Sana Kapoor clicked the Diwali email and messaged on click-to-WhatsApp (SQL);
//   Ravi Kulkarni is a new Diwali Meta ad lead. Spend: Republic Day Google ads ₹8,000, Diwali Meta ads
//   ₹25,000. The email and the WhatsApp broadcast are their own sends ("last call"), so the
//   M06 / M07 reports of the other sample sends do not change.
// - Desert Bloom (AED): Layla Nasser saw a Ramadan showroom Instagram ad, came in through a Google
//   search form and was won (AED 12,500). No AED spend is seeded (the spend tests expect none).
// Fixed ids; seeding again adds nothing. Fake numbers and .example addresses only.
import type pg from 'pg';

const id = (n: number) => `a7710000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SEED_ANALYTICS = {
  kavya: id(1),
  arjun: id(2),
  sana: id(3),
  ravi: id(4),
  layla: id(5),
  kavyaLead: id(11),
  arjunLead: id(12),
  sanaLead: id(13),
  raviLead: id(14),
  laylaLead: id(15),
  email: id(21),
  emailLink: id(22),
  whatsapp: id(23),
  whatsappLink: id(24),
};
const CAMPAIGNS = { diwali: 'ca400000-0000-4000-8000-100000000001', republicDay: 'ca400000-0000-4000-8000-100000000002', monsoon: 'ca400000-0000-4000-8000-100000000003', ramadan: 'ca400000-0000-4000-8000-200000000001' };
const SOURCE_SEND = 'e3a10000-0000-4000-8000-500000000001';
const SOURCE_BROADCAST = 'e7a10000-0000-4000-8000-000000000031';

type Person = { id: string; name: string };

export async function seedAnalyticsSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person): Promise<void> {
  const first = country === 'IN' ? SEED_ANALYTICS.kavya : SEED_ANALYTICS.layla;
  if ((await client.query('SELECT 1 FROM contacts.contacts WHERE id = $1', [first])).rowCount) return;
  const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1`, [country === 'IN' ? 'Lotus Home' : 'Desert Bloom'])).rows[0]?.id;
  if (!brand) return;
  const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now.getTime();
  const ago = (days: number, hours = 0) => new Date(now - days * 86_400_000 - hours * 3_600_000);
  const dayAgo = (days: number) => ago(days).toISOString().slice(0, 10);

  const contact = (id: string, name: string, email: string, phone: string, city: string) => {
    const [firstName, ...rest] = name.split(' ');
    return client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, phone, language, country, city, source, brand_ids, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'en', $7, $8, 'analytics_sample', ARRAY[$9::uuid], true, $10, $10) ON CONFLICT (id) DO NOTHING`,
      [id, firstName, rest.join(' '), name, email, phone, country, city, brand, ago(30)],
    );
  };
  const pageView = (contactId: string, at: Date, page: string, campaignId: string | null, utm: Record<string, string>) =>
    client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source) VALUES ($1, 'page_view', $2, 'web', $3, 'site_script')`, [contactId, at, JSON.stringify({ page, brandId: brand, ...(campaignId ? { campaignId } : {}), utm })]);
  type Lead = { id: string; contact: string; title: string; source: string; campaign: string | null; utm: Record<string, string>; created: Date; mql?: Date; sql?: Date; won?: { at: Date; amount: string; currency: string } };
  const lead = async (item: Lead) => {
    const status = item.won ? 'won' : 'new';
    const stage = item.sql ? 'sql' : item.mql ? 'mql' : 'new';
    await client.query(
      `INSERT INTO pipeline.records (id, kind, brand_id, contact_id, title, status, stage, sales_status, source, system, consent_basis, owner_id, owner_name, assigned_at, utm, campaign_id,
         mql_at, sql_at, accepted_at, closed_at, won_amount, won_currency, last_activity_at, sample, created_at, updated_at)
       VALUES ($1, 'lead', $2, $3, $4, $5, $6, $7, $8, 'built_in', 'service_reply_only', $9, $10, $11, $12, $13, $14, $15, $15, $16, $17, $18, $11, true, $11, $11)`,
      [item.id, brand, item.contact, item.title, status, stage, item.sql ? 'accepted' : null, item.source, owner.id, owner.name, item.created, JSON.stringify(item.utm), item.campaign, item.mql ?? null, item.sql ?? null, item.won?.at ?? null, item.won?.amount ?? null, item.won?.currency ?? null],
    );
    await client.query('INSERT INTO pipeline.lead_events (lead_id, type, data, actor_name, occurred_at) VALUES ($1, $2, $3, NULL, $4)', [item.id, 'created', JSON.stringify({ source: item.source }), item.created]);
    if (item.won) await client.query('INSERT INTO pipeline.lead_events (lead_id, type, data, actor_name, occurred_at) VALUES ($1, $2, $3, $4, $5)', [item.id, 'won', JSON.stringify({ from: 'accepted', to: 'won', amount: item.won.amount, currency: item.won.currency }), owner.name, item.won.at]);
  };
  const spend = (campaignId: string, amount: string, currency: string, vendor: string, channel: string, day: string) =>
    client.query(`INSERT INTO spend.entries (entry_date, amount, currency, vendor, description, channel, status, campaign_id, sample, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, 'actual', $7, true, $8, $9)`, [
      day,
      amount,
      currency,
      vendor,
      'Attribution sample spend',
      channel,
      campaignId,
      owner.id,
      owner.name,
    ]);

  if (country === 'AE') {
    await contact(SEED_ANALYTICS.layla, 'Layla Nasser', 'layla.nasser@desert-attribution.example', '+971500000251', 'Dubai');
    await pageView(SEED_ANALYTICS.layla, ago(14), '/showroom', CAMPAIGNS.ramadan, { utm_source: 'instagram', utm_medium: 'paid_social', utm_campaign: 'ramadan-showroom' });
    await lead({ id: SEED_ANALYTICS.laylaLead, contact: SEED_ANALYTICS.layla, title: 'Website form: showroom visit', source: 'form', campaign: null, utm: { utm_source: 'google', utm_medium: 'cpc' }, created: ago(10), mql: ago(9), sql: ago(6), won: { at: ago(3), amount: '12500', currency: 'AED' } });
    // No spend row for Desert Bloom: the M03 spend tests expect its spend list to be empty.
    return;
  }

  await contact(SEED_ANALYTICS.kavya, 'Kavya Menon', 'kavya.menon@lotus-attribution.example', '+919876500201', 'Pune');
  await contact(SEED_ANALYTICS.arjun, 'Arjun Rao', 'arjun.rao@lotus-attribution.example', '+919876500202', 'Mumbai');
  await contact(SEED_ANALYTICS.sana, 'Sana Kapoor', 'sana.kapoor@lotus-attribution.example', '+919876500203', 'Pune');
  await contact(SEED_ANALYTICS.ravi, 'Ravi Kulkarni', 'ravi.kulkarni@lotus-attribution.example', '+919876500204', 'Bengaluru');

  // The Diwali "last call" email and WhatsApp broadcast: copies of the sample sends, already sent.
  if ((await client.query('SELECT 1 FROM email.sends WHERE id = $1', [SOURCE_SEND])).rowCount) {
    await client.query(
      `INSERT INTO email.sends SELECT (jsonb_populate_record(NULL::email.sends, to_jsonb(s) || $2::jsonb)).* FROM email.sends s WHERE s.id = $1`,
      [SOURCE_SEND, JSON.stringify({ id: SEED_ANALYTICS.email, name: 'Diwali last-call email', status: 'sent', scheduled_at: ago(15), started_at: ago(15), finished_at: ago(15), created_at: ago(16), updated_at: ago(15) })],
    );
    await client.query(`INSERT INTO email.send_links (id, send_id, position, url) VALUES ($1, $2, 1, 'https://lotusretail.example/diwali/last-call')`, [SEED_ANALYTICS.emailLink, SEED_ANALYTICS.email]);
    for (const [person, email, days] of [
      [SEED_ANALYTICS.kavya, 'kavya.menon@lotus-attribution.example', 14],
      [SEED_ANALYTICS.sana, 'sana.kapoor@lotus-attribution.example', 10],
    ] as const) {
      const message = (
        await client.query<{ id: string }>(
          `INSERT INTO email.send_messages (send_id, brand_id, contact_id, email, status, due_at, sent_at, outcome, opened_at, human_opened_at, clicked_at, sample) VALUES ($1, $2, $3, $4, 'sent', $5, $5, 'delivered', $6, $6, $6, true) RETURNING id`,
          [SEED_ANALYTICS.email, brand, person, email, ago(15), ago(days)],
        )
      ).rows[0]!.id;
      await client.query('INSERT INTO email.link_clicks (send_id, message_id, link_id, clicked_at, sample) VALUES ($1, $2, $3, $4, true)', [SEED_ANALYTICS.email, message, SEED_ANALYTICS.emailLink, ago(days)]);
    }
  }
  if ((await client.query('SELECT 1 FROM messaging.broadcasts WHERE id = $1', [SOURCE_BROADCAST])).rowCount) {
    await client.query(
      `INSERT INTO messaging.broadcasts SELECT (jsonb_populate_record(NULL::messaging.broadcasts, to_jsonb(b) || $2::jsonb)).* FROM messaging.broadcasts b WHERE b.id = $1`,
      [SOURCE_BROADCAST, JSON.stringify({ id: SEED_ANALYTICS.whatsapp, name: 'Diwali last-call WhatsApp', status: 'sent', created_at: ago(9), updated_at: ago(8) })],
    );
    await client.query(`INSERT INTO messaging.broadcast_links (id, broadcast_id, url) VALUES ($1, $2, 'https://lotus-home.example/diwali/last-call')`, [SEED_ANALYTICS.whatsappLink, SEED_ANALYTICS.whatsapp]);
    for (const [person, phone, days] of [
      [SEED_ANALYTICS.kavya, '+919876500201', 8],
      [SEED_ANALYTICS.arjun, '+919876500202', 4],
    ] as const) {
      const recipient = (
        await client.query<{ id: string }>(
          `INSERT INTO messaging.broadcast_recipients (broadcast_id, brand_id, contact_id, phone, country, status, due_at, sent_at, clicked_at, sample) VALUES ($1, $2, $3, $4, 'IN', 'sent', $5, $5, $6, true) RETURNING id`,
          [SEED_ANALYTICS.whatsapp, brand, person, phone, ago(9), ago(days)],
        )
      ).rows[0]!.id;
      await client.query('INSERT INTO messaging.broadcast_clicks (broadcast_id, recipient_id, link_id, clicked_at, sample) VALUES ($1, $2, $3, $4, true)', [SEED_ANALYTICS.whatsapp, recipient, SEED_ANALYTICS.whatsappLink, ago(days)]);
    }
  }

  // Kavya: search ad (Republic Day) → Meta ad lead (Diwali) → email click → WhatsApp click → won ₹90,000.
  await pageView(SEED_ANALYTICS.kavya, ago(25), '/sale', CAMPAIGNS.republicDay, { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'republic-day-sale' });
  await lead({ id: SEED_ANALYTICS.kavyaLead, contact: SEED_ANALYTICS.kavya, title: 'Meta ads: Diwali home makeover enquiry', source: 'ad_meta', campaign: CAMPAIGNS.diwali, utm: { utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'diwali-offer' }, created: ago(20), mql: ago(18), sql: ago(10), won: { at: ago(5), amount: '90000', currency: 'INR' } });
  // Arjun: Monsoon email visit → website form → WhatsApp click (Diwali) → won ₹45,000.
  await pageView(SEED_ANALYTICS.arjun, ago(16), '/monsoon', CAMPAIGNS.monsoon, { utm_source: 'newsletter', utm_medium: 'email', utm_campaign: 'monsoon-email' });
  await lead({ id: SEED_ANALYTICS.arjunLead, contact: SEED_ANALYTICS.arjun, title: 'Website form: dining set', source: 'form', campaign: null, utm: { utm_source: 'google', utm_medium: 'organic' }, created: ago(12), mql: ago(11), sql: ago(7), won: { at: ago(2), amount: '45000', currency: 'INR' } });
  // Sana: Diwali email click → click-to-WhatsApp message (SQL, not won yet).
  await lead({ id: SEED_ANALYTICS.sanaLead, contact: SEED_ANALYTICS.sana, title: 'Click-to-WhatsApp: Diwali lamps', source: 'click_to_whatsapp', campaign: null, utm: {}, created: ago(7), mql: ago(6), sql: ago(3) });
  // Ravi: a new Diwali Meta ad lead.
  await lead({ id: SEED_ANALYTICS.raviLead, contact: SEED_ANALYTICS.ravi, title: 'Meta ads: Diwali home makeover enquiry', source: 'ad_meta', campaign: CAMPAIGNS.diwali, utm: { utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'diwali-offer' }, created: ago(3) });
  await spend(CAMPAIGNS.republicDay, '8000', 'INR', 'Google Ads (sample)', 'ads', dayAgo(20));
  await spend(CAMPAIGNS.diwali, '25000', 'INR', 'Meta Platforms (sample)', 'ads', dayAgo(15));
}
