// M08-05, M08-09: the Lotus Home lead pipeline and lead inbox (`pnpm db:seed`).
// - Settings: Lotus Home webhook / Zapier / Make / CSV / WhatsApp leads go round robin to Arjun
//   (marketer) and Kavya (manager); everything else to Arjun (fallback). SLA 24 h (SQL 8 h, webhook 2 h).
// - Auto-replies: a service email template ("Thanks for your enquiry") for every basis on email.
// - A signed webhook source "Website enquiries" (secret sealed with INTEGRATIONS_KEY).
// - Leads in every column: the Diwali form leads move on (Priya handed to WHIN-CRM, the mock, and
//   accepted there by webhook; Rahul MQL; Vikram past his SLA with an Inbox alert; Anjali new with
//   an auto-reply), plus a webhook lead, a CSV-imported lead, a WhatsApp lead and a rejected SQL.
// Fixed ids; seeding again adds nothing. Fake numbers and .example addresses only.
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';
import { SEED_LEADS } from './seed-leads.ts';

const id = (n: number) => `c0f90000-0000-4000-8000-2${String(n).padStart(11, '0')}`;
export const SEED_PIPELINE = {
  source: id(1),
  template: id(2),
  webhookLead: id(11),
  csvLead: id(12),
  whatsappLead: id(13),
  rejectedLead: id(14),
  webhookContact: id(21),
  csvContact: id(22),
  whatsappContact: id(23),
  rejectedContact: id(24),
  slaRequest: id(31),
  crmEvent: 'evt_seed_lead_accepted_0001',
};
const lead = (n: number) => `c0f80000-0000-4000-8000-2${String(n).padStart(11, '0')}`; // the Diwali form leads (seed-leads.ts)

type Person = { id: string; name: string };

export async function seedLeadPipeline(client: pg.Client, country: 'IN' | 'AE', people: { owner: Person; marketer: Person; manager: Person }): Promise<void> {
  if (country !== 'IN') return;
  if ((await client.query('SELECT 1 FROM leads.sources WHERE id = $1', [SEED_PIPELINE.source])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const home = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = 'Lotus Home' AND tenant_id = $1`, [tenantId])).rows[0]?.id;
  if (!home) return;
  const dbNow = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const hoursAgo = (hours: number) => new Date(dbNow.getTime() - hours * 3_600_000);
  const { owner, marketer, manager } = people;

  // ---- Settings ----
  await client.query(
    `INSERT INTO pipeline.settings (owner_rules, fallback_owner_id, round_robin, sla, auto_handoff, updated_by, updated_by_name, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (tenant_id) DO NOTHING`,
    [
      JSON.stringify([{ id: 'lotus-home-inbound', name: 'Lotus Home inbound leads', match: { brandIds: [home], sources: ['webhook', 'zapier', 'make', 'csv', 'whatsapp'] }, assign: { kind: 'round_robin', userIds: [marketer.id, manager.id] } }]),
      marketer.id,
      JSON.stringify({ 'lotus-home-inbound': 3 }),
      JSON.stringify({ default: 24, stage: { sql: 8 }, source: { webhook: 2 } }),
      JSON.stringify({ enabled: false, conditions: [] }),
      owner.id,
      owner.name,
      hoursAgo(72),
    ],
  );

  // ---- The auto-reply template (service, approved) and the mapping ----
  await client.query(
    `INSERT INTO content.items (id, kind, brand_id, name, channel, language, category, sample, created_by, created_by_name, created_at, updated_by, updated_at)
     VALUES ($1, 'template', $2, 'Thanks for your enquiry (EN)', 'email', 'en', 'service', true, $3, $4, $5, $3, $5)`,
    [SEED_PIPELINE.template, home, marketer.id, marketer.name, hoursAgo(200)],
  );
  const body = {
    subject: 'Thanks for your enquiry, {{first_name}}',
    preheader: 'We will call you within a day',
    body: 'Hi {{first_name}},\n\nThank you for contacting {{brand_name}}. One of our home experts will call you within one working day to help with your enquiry.\n\nTeam {{brand_name}}',
  };
  await client.query(
    `INSERT INTO content.item_versions (item_id, version, body, status, submitted_by, submitted_by_name, submitted_at, decided_by, decided_by_name, decided_at, sample, created_by, created_by_name, created_at)
     VALUES ($1, 1, $2, 'approved', $3, $4, $5, $6, $7, $5, true, $3, $4, $5)`,
    [SEED_PIPELINE.template, JSON.stringify(body), marketer.id, marketer.name, hoursAgo(190), manager.id, manager.name],
  );
  for (const basis of ['consent', 'service_reply_only']) {
    await client.query(`INSERT INTO leads.auto_replies (brand_id, channel, basis, template_id, updated_by, updated_by_name) VALUES ($1, 'email', $2, $3, $4, $5)`, [home, basis, SEED_PIPELINE.template, owner.id, owner.name]);
  }

  // ---- The webhook source ----
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  const secret = 'whsec_seed_lotus_home_website_local_only';
  await client.query(
    `INSERT INTO leads.sources (id, brand_id, kind, name, secret_sealed, secret_last4, mapping, default_basis, received, last_received_at, sample, created_by, created_by_name, created_at)
     VALUES ($1, $2, 'webhook', 'Website enquiries', $3, $4, $5, 'service_reply_only', 1, $6, true, $7, $8, $9)`,
    [SEED_PIPELINE.source, home, box ? box.seal(secret, `${tenantId}/lead-source/${SEED_PIPELINE.source}`) : 'v1.unsealed.unsealed.unsealed', secret.slice(-4), JSON.stringify({ phone: 'mobile', need: 'interest' }), hoursAgo(3), owner.id, owner.name, hoursAgo(100)],
  );

  // ---- The Diwali form leads move on ----
  const event = (leadId: string, type: string, data: object, by: string | null, at: Date) =>
    client.query('INSERT INTO pipeline.lead_events (lead_id, type, data, actor_name, occurred_at) VALUES ($1, $2, $3, $4, $5)', [leadId, type, JSON.stringify(data), by, at]);
  const formLead = { priya: lead(41), rahul: lead(42), anjali: lead(43), vikram: lead(44) };
  const sent = (channel: string, at: Date) => JSON.stringify({ status: 'sent', channel, template: 'Thanks for your enquiry (EN)', reasons: [], failure: null, messageId: 'seed', at: at.toISOString() });
  for (const [key2, leadId] of Object.entries(formLead)) {
    const created = (await client.query<{ created_at: Date }>('SELECT created_at FROM pipeline.records WHERE id = $1', [leadId])).rows[0]?.created_at;
    if (!created) continue;
    await client.query(`UPDATE pipeline.records SET owner_id = $2, owner_name = $3, assigned_at = created_at, sla_due_at = created_at + interval '48 hours', auto_reply = $4, channel = 'email' WHERE id = $1`, [leadId, marketer.id, marketer.name, sent('email', new Date(created.getTime() + 60_000))]);
    await event(leadId, 'created', { source: 'form' }, null, created);
    await event(leadId, 'assigned', { owner: marketer.name, rule: 'fallback' }, null, created);
    await event(leadId, 'auto_reply', { status: 'sent', channel: 'email' }, null, new Date(created.getTime() + 60_000));
    if (key2 === 'priya') {
      // Priya: called, handed to sales, created in WHIN-CRM (mock) and accepted there.
      const contacted = new Date(created.getTime() + 2 * 3_600_000);
      const handed = new Date(created.getTime() + 26 * 3_600_000);
      const crmLeadId = 'lead-seed-priya-0001';
      await client.query(
        `UPDATE pipeline.records SET contacted_at = $2, status = 'qualified', stage = 'sql', sales_status = 'accepted', sql_at = $3::timestamptz, accepted_at = $4, handed_by_name = $5,
           -- M10 fix round 1 (CW-8): MQL never after SQL (scoring may have marked the MQL later).
           system = 'crm', crm_id = $6, crm_status = 'accepted', crm_synced_at = $3::timestamptz, sla_due_at = $3::timestamptz + interval '8 hours', mql_at = least(coalesce(mql_at, $3::timestamptz), $3::timestamptz) WHERE id = $1`,
        [leadId, contacted, handed, new Date(handed.getTime() + 3_600_000), marketer.name, crmLeadId],
      );
      await client.query(
        `INSERT INTO integrations.mock_records (system, kind, external_id, data) VALUES ('crm', 'lead', $1, $2) ON CONFLICT DO NOTHING`,
        [leadId, JSON.stringify({ marketingLeadId: leadId, contactId: SEED_LEADS.priya, score: 62, campaignId: null, source: 'form', note: 'Diwali gift enquiry', id: crmLeadId, dealId: 'deal-seed-priya-0001', status: 'accepted', createdAt: handed.toISOString() })],
      );
      const connection = (await client.query<{ id: string }>(`SELECT id FROM integrations.connections WHERE system = 'crm'`)).rows[0];
      if (connection) {
        await client.query(
          `INSERT INTO integrations.inbox_events (connection_id, system, event_id, event_type, occurred_at, status, processed_at, data) VALUES ($1, 'crm', $2, 'lead.accepted', $3, 'processed', $3, $4) ON CONFLICT DO NOTHING`,
          [connection.id, SEED_PIPELINE.crmEvent, new Date(handed.getTime() + 3_600_000), JSON.stringify({ object: 'lead', id: crmLeadId, marketingLeadId: leadId })],
        );
      }
      await event(leadId, 'contacted', { kind: 'call' }, marketer.name, contacted);
      await event(leadId, 'hand_off', { from: 'mql', to: 'sql' }, marketer.name, handed);
      await event(leadId, 'crm_handed_off', { crmId: crmLeadId, status: 'accepted' }, 'WHIN-CRM', handed);
      await event(leadId, 'crm_status', { status: 'accepted' }, 'WHIN-CRM', new Date(handed.getTime() + 3_600_000));
    } else if (key2 === 'rahul') {
      await client.query(`UPDATE pipeline.records SET stage = 'mql', mql_at = coalesce(mql_at, $2), contacted_at = $2, status = 'working' WHERE id = $1`, [leadId, new Date(created.getTime() + 3_600_000)]);
      await event(leadId, 'contacted', { kind: 'whatsapp' }, marketer.name, new Date(created.getTime() + 3_600_000));
      await event(leadId, 'mark_mql', { from: 'new', to: 'mql' }, marketer.name, new Date(created.getTime() + 3_600_000));
    } else if (key2 === 'vikram') {
      // Vikram: nobody called him; his SLA passed and the Lead agent raised an Inbox alert.
      const due = new Date(created.getTime() + 24 * 3_600_000);
      await client.query(
        `INSERT INTO inbox.requests (id, type, title, record_type, record_id, record_label, requester_type, requester_id, requester_name, agent_name, after, reasons, risk, sample)
         VALUES ($1, 'lead.sla-breach', 'Diwali gift enquiry · Lotus Home', 'pipeline_record', $2, 'Diwali gift enquiry', 'agent', $3, $4, 'Lead agent', $5, $6, 'normal', true) ON CONFLICT (id) DO NOTHING`,
        [SEED_PIPELINE.slaRequest, leadId, marketer.id, marketer.name, JSON.stringify({ owner: marketer.name, source: 'form', due: due.toISOString() }), JSON.stringify([{ code: 'lead_sla_breached', params: { hours: 24, owner: marketer.name } }])],
      );
      await client.query(`INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, agent_name) VALUES ($1, 'raised', 'agent', $2, $3, 'Lead agent')`, [SEED_PIPELINE.slaRequest, marketer.id, marketer.name]);
      await client.query(`UPDATE pipeline.records SET auto_reply = $2, sla_due_at = $3, sla_alerted_at = $3, sla_request_id = $4 WHERE id = $1`, [leadId, JSON.stringify({ status: 'skipped', channel: 'email', template: null, reasons: [{ code: 'lead_no_template' }], failure: null, messageId: null, at: new Date(created.getTime() + 60_000).toISOString() }), due, SEED_PIPELINE.slaRequest]);
      await event(leadId, 'sla_breached', { hours: 24 }, null, due);
    }
  }

  // ---- New people from the other sources ----
  type NewLead = { lead: string; contact: string; name: string; email: string | null; phone: string | null; whatsapp: string | null; source: string; title: string; owner: Person; hours: number; details: object; basis: string; channel: string; extra?: string };
  const newLeads: NewLead[] = [
    { lead: SEED_PIPELINE.webhookLead, contact: SEED_PIPELINE.webhookContact, name: 'Meera Deshpande', email: 'meera.deshpande@example.in', phone: '+919876500031', whatsapp: null, source: 'webhook', title: 'Website enquiries', owner: manager, hours: 1, details: { need: 'Modular kitchen for a 3BHK flat', budget: '₹3–4 lakh', urgency: 'Moving in next month' }, basis: 'service_reply_only', channel: 'email' },
    { lead: SEED_PIPELINE.csvLead, contact: SEED_PIPELINE.csvContact, name: 'Sanjay Kulkarni', email: 'sanjay.kulkarni@example.in', phone: '+919876500032', whatsapp: null, source: 'csv', title: 'CSV: home-expo-pune.csv', owner: marketer, hours: 30, details: { need: 'Dining table', budget: '₹60,000', urgency: 'Before Diwali' }, basis: 'none', channel: 'email' },
    { lead: SEED_PIPELINE.whatsappLead, contact: SEED_PIPELINE.whatsappContact, name: '+919876500033', email: null, phone: null, whatsapp: '+919876500033', source: 'whatsapp', title: 'WhatsApp enquiry', owner: manager, hours: 5, details: { message: 'Hi, do you deliver sofas to Nashik? What is the price of the 3-seater?' }, basis: 'service_reply_only', channel: 'whatsapp' },
    { lead: SEED_PIPELINE.rejectedLead, contact: SEED_PIPELINE.rejectedContact, name: 'Karan Malhotra', email: 'karan.malhotra@example.in', phone: '+919876500034', whatsapp: null, source: 'webhook', title: 'Website enquiries', owner: marketer, hours: 96, details: { need: 'One cushion cover', budget: '₹500', urgency: 'No hurry' }, basis: 'service_reply_only', channel: 'email', extra: 'rejected' },
  ];
  for (const item of newLeads) {
    const at = hoursAgo(item.hours);
    const [first, ...rest] = item.name.startsWith('+') ? [null] : item.name.split(' ');
    await client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, phone, whatsapp, language, country, source, brand_ids, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'en', 'IN', $8, ARRAY[$9::uuid], true, $10, $10) ON CONFLICT (id) DO NOTHING`,
      [item.contact, first, rest.join(' ') || null, item.name, item.email, item.phone, item.whatsapp, item.source, home, at],
    );
    await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source) VALUES ($1, 'lead_received', $2, $3, $4, $5)`, [item.contact, at, item.source === 'whatsapp' ? 'whatsapp' : null, JSON.stringify({ via: item.title, source: item.source }), item.source]);
    const rejected = item.extra === 'rejected';
    const reply = item.basis === 'none' ? null : item.source === 'whatsapp' ? JSON.stringify({ status: 'blocked', channel: 'whatsapp', template: null, reasons: [{ code: 'lead_no_template' }], failure: null, messageId: null, at: new Date(at.getTime() + 30_000).toISOString() }) : sent('email', new Date(at.getTime() + 45_000));
    await client.query(
      `INSERT INTO pipeline.records (id, kind, brand_id, contact_id, title, status, stage, sales_status, status_reason, source, system, consent_basis, owner_id, owner_name, assigned_at, sla_due_at, contacted_at,
         sql_at, handed_by_name, closed_at, details, channel, auto_reply, external_ref, last_activity_at, sample, created_at, updated_at)
       VALUES ($1, 'lead', $2, $3, $4, $5, $6, $7, $8, $9, 'built_in', $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $13, true, $13, $13)`,
      [
        item.lead,
        home,
        item.contact,
        item.title,
        rejected ? 'rejected' : 'new',
        rejected ? 'sql' : 'new',
        rejected ? 'rejected' : null,
        rejected ? 'Budget too small for a home visit' : null,
        item.source,
        item.basis,
        item.owner.id,
        item.owner.name,
        at,
        new Date(at.getTime() + (item.source === 'webhook' ? 2 : 24) * 3_600_000),
        rejected || item.source === 'csv' ? new Date(at.getTime() + 3_600_000) : null,
        rejected ? new Date(at.getTime() + 2 * 3_600_000) : null,
        rejected ? marketer.name : null,
        rejected ? new Date(at.getTime() + 5 * 3_600_000) : null,
        JSON.stringify(item.details),
        item.channel,
        reply,
        item.source === 'webhook' ? `site-${item.lead.slice(-4)}` : null,
      ],
    );
    await event(item.lead, 'created', { source: item.source }, null, at);
    await event(item.lead, 'assigned', { owner: item.owner.name, rule: 'lotus-home-inbound' }, null, at);
    if (reply) await event(item.lead, 'auto_reply', { status: JSON.parse(reply).status, channel: item.channel }, null, new Date(at.getTime() + 45_000));
    if (rejected) {
      await event(item.lead, 'hand_off', { from: 'new', to: 'sql' }, marketer.name, new Date(at.getTime() + 2 * 3_600_000));
      await event(item.lead, 'reject', { from: 'sql', to: 'rejected', reason: 'Budget too small for a home visit' }, manager.name, new Date(at.getTime() + 5 * 3_600_000));
    }
  }
  await client.query(`INSERT INTO leads.source_deliveries (source_id, idempotency_key, lead_id, outcome, received_at) VALUES ($1, 'site-seed-0001', $2, 'created', $3)`, [SEED_PIPELINE.source, SEED_PIPELINE.webhookLead, hoursAgo(1)]);
}
