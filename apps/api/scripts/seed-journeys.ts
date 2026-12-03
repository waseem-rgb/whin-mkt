// M09-02, M09-03, M09-04 sample journeys (`pnpm db:seed`).
// - Lotus Home: "Diwali welcome" (live, version 1). Diwali gift enquiry form submitted → welcome
//   email → wait 2 days → opened the email? yes: WhatsApp Diwali offer (marketing: the guard needs
//   WhatsApp consent) / no: reminder email. Four enrolments at different steps: Priya finished on the
//   WhatsApp branch, Rahul finished on the reminder branch, Anjali is waiting 2 days, Vikram's
//   reminder was blocked (no email consent). Journey settings: 3 marketing messages in 7 days, one
//   allow-listed webhook host.
// - Desert Bloom: an Arabic birthday journey in draft (date trigger on the new "Birthday" field),
//   and birthdays on two contacts.
// Fixed ids; seeding again adds nothing. .example hosts only; no real numbers.
import type pg from 'pg';
import { SEED_LEADS } from './seed-leads.ts';

const id = (n: number) => `c0fa0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SEED_JOURNEYS = {
  lotusWelcome: id(1),
  desertBirthday: id(2),
  /** M09-05: a draft the Journey agent made "from a sentence" (sample; no real model was called). */
  lotusAiDraft: id(3),
  welcomeEmail: 'c0f90000-0000-4000-8000-200000000002',
  reminderEmail: 'e3a10000-0000-4000-8000-400000000001',
};

type Person = { id: string; name: string };

export function lotusWelcomeDefinition(formId: string) {
  return {
    trigger: { kind: 'form_submitted', formId },
    entry: { reEntry: 'never' },
    goal: { condition: { kind: 'event', event: 'purchase', happened: true } },
    start: 'welcome',
    nodes: [
      // M09-01: canvas positions (a step card is 240 wide; the yes way on the left, the no way on the right).
      { id: 'welcome', type: 'send_email', position: { x: 0, y: 0 }, config: { templateId: SEED_JOURNEYS.welcomeEmail } },
      { id: 'wait-2d', type: 'wait', position: { x: 0, y: 150 }, config: { mode: 'duration', amount: 2, unit: 'days', quietHours: true } },
      { id: 'opened', type: 'branch', position: { x: 0, y: 300 }, config: { condition: { kind: 'event', event: 'email_opened', happened: true } } },
      { id: 'offer', type: 'send_whatsapp', position: { x: -170, y: 460 }, config: { template: 'diwali_whatsapp_greeting_en', language: 'en', offer: { offer_code: 'DIWALI20', offer_end_date: '15 November' } } },
      { id: 'reminder', type: 'send_email', position: { x: 170, y: 460 }, config: { templateId: SEED_JOURNEYS.reminderEmail } },
    ],
    edges: [
      { from: 'welcome', to: 'wait-2d' },
      { from: 'wait-2d', to: 'opened' },
      { from: 'opened', to: 'offer', branch: 'yes' },
      { from: 'opened', to: 'reminder', branch: 'no' },
    ],
  };
}

export async function seedJourneySamples(client: pg.Client, country: 'IN' | 'AE', owner: Person): Promise<void> {
  const journeyId = country === 'IN' ? SEED_JOURNEYS.lotusWelcome : SEED_JOURNEYS.desertBirthday;
  if ((await client.query('SELECT 1 FROM journeys.journeys WHERE id = $1', [journeyId])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [country === 'IN' ? 'Lotus Home' : 'Desert Bloom', tenantId])).rows[0]?.id;
  if (!brand) return;
  const dbNow = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const hoursAgo = (hours: number) => new Date(dbNow.getTime() - hours * 3_600_000);

  if (country === 'AE') {
    await client.query(
      `INSERT INTO contacts.custom_fields (key, label_en, label_ar, label_hi, type, position) VALUES ('birthday', 'Birthday', 'تاريخ الميلاد', 'जन्मदिन', 'date', 10) ON CONFLICT (tenant_id, key) DO NOTHING`,
    );
    await client.query(`UPDATE contacts.contacts SET custom = custom || jsonb_build_object('birthday', '1990-03-14') WHERE id = 'c0c00000-0000-4000-8000-100000000001'`);
    await client.query(`UPDATE contacts.contacts SET custom = custom || jsonb_build_object('birthday', '1988-12-20') WHERE id = 'c0c00000-0000-4000-8000-100000000003'`);
    const definition = {
      trigger: { kind: 'date', field: 'birthday', offsetDays: 0, time: '10:00' },
      entry: { reEntry: 'after_days', days: 300 },
      goal: null,
      start: 'greeting',
      nodes: [
        { id: 'greeting', type: 'send_whatsapp', position: { x: 0, y: 0 }, config: {} },
        { id: 'tag', type: 'tag', position: { x: 0, y: 150 }, config: { add: ['عيد ميلاد 2026'], remove: [], rescore: false } },
      ],
      edges: [{ from: 'greeting', to: 'tag' }],
    };
    await client.query(
      `INSERT INTO journeys.journeys (id, brand_id, name, description, status, latest_version, trigger_kind, sample, created_by, created_by_name, updated_by_name, created_at, updated_at)
       VALUES ($1, $2, 'تهنئة عيد الميلاد', 'رسالة واتساب في يوم ميلاد العميل الساعة 10 صباحًا بتوقيت دبي. اختر قالبًا معتمدًا قبل التشغيل.', 'draft', 1, 'date', true, $3, $4, $4, $5, $5)`,
      [journeyId, brand, owner.id, owner.name, hoursAgo(26)],
    );
    await client.query('INSERT INTO journeys.versions (journey_id, version, definition, created_by_name, created_at) VALUES ($1, 1, $2, $3, $4)', [journeyId, JSON.stringify(definition), owner.name, hoursAgo(26)]);
    return;
  }

  await client.query(
    `INSERT INTO journeys.settings (cap_messages, cap_days, webhook_hosts, updated_by, updated_by_name) VALUES (3, 7, ARRAY['hooks.lotus-home.example'], $1, $2) ON CONFLICT (tenant_id) DO NOTHING`,
    [owner.id, owner.name],
  );
  const definition = lotusWelcomeDefinition(SEED_LEADS.lotusForm);
  await client.query(
    `INSERT INTO journeys.journeys (id, brand_id, name, description, status, latest_version, live_version, trigger_kind, sample, created_by, created_by_name, updated_by_name, created_at, updated_at, activated_at)
     VALUES ($1, $2, 'Diwali welcome', 'Welcome people who ask about Diwali gifts, then a WhatsApp offer if they opened the welcome email or a reminder email if not.', 'live', 1, 1, 'form_submitted', true, $3, $4, $4, $5, $5, $5)`,
    [journeyId, brand, owner.id, owner.name, hoursAgo(24 * 9)],
  );
  await client.query('INSERT INTO journeys.versions (journey_id, version, definition, created_by_name, published_at, created_at) VALUES ($1, 1, $2, $3, $4, $4)', [journeyId, JSON.stringify(definition), owner.name, hoursAgo(24 * 9)]);
  await seedAiDraft(client, brand, owner, hoursAgo(5));

  // Outcome codes as the engine writes them (branch_yes / branch_no, compliance:<reason> for a gate block).
  type Step = { node: string; type: string; status: string; outcome: string | null; at: number; next?: string | null; message?: { channel: string; category: string; marketing: boolean; status: string; template: string; reasons?: string[] } };
  const welcome = (at: number): Step => ({ node: 'welcome', type: 'send_email', status: 'done', outcome: 'sent', at, next: 'wait-2d', message: { channel: 'email', category: 'service', marketing: false, status: 'sent', template: 'Thanks for your enquiry (EN)' } });
  const waited = (at: number): Step => ({ node: 'wait-2d', type: 'wait', status: 'done', outcome: 'waited', at, next: 'opened' });
  const people: { contact: string; enteredHours: number; status: string; current: string | null; opened: boolean; steps: Step[]; pendingWaitHours?: number }[] = [
    {
      contact: SEED_LEADS.priya,
      enteredHours: 24 * 6,
      status: 'completed',
      current: null,
      opened: true,
      steps: [welcome(24 * 6), waited(24 * 4), { node: 'opened', type: 'branch', status: 'done', outcome: 'branch_yes', at: 24 * 4, next: 'offer' }, { node: 'offer', type: 'send_whatsapp', status: 'done', outcome: 'sent', at: 24 * 4 - 0.1, next: null, message: { channel: 'whatsapp', category: 'marketing', marketing: true, status: 'sent', template: 'diwali_whatsapp_greeting_en' } }],
    },
    {
      contact: SEED_LEADS.rahul,
      enteredHours: 24 * 3,
      status: 'completed',
      current: null,
      opened: false,
      steps: [welcome(24 * 3), waited(24), { node: 'opened', type: 'branch', status: 'done', outcome: 'branch_no', at: 24, next: 'reminder' }, { node: 'reminder', type: 'send_email', status: 'done', outcome: 'sent', at: 23.9, next: null, message: { channel: 'email', category: 'promotional', marketing: true, status: 'sent', template: 'Winter sale preview email (EN)' } }],
    },
    {
      contact: SEED_LEADS.anjali,
      enteredHours: 20,
      status: 'active',
      current: 'wait-2d',
      opened: false,
      steps: [welcome(20)],
      pendingWaitHours: 20,
    },
    {
      contact: SEED_LEADS.vikram,
      enteredHours: 24 * 8,
      status: 'completed',
      current: null,
      opened: false,
      steps: [welcome(24 * 8), waited(24 * 6), { node: 'opened', type: 'branch', status: 'done', outcome: 'branch_no', at: 24 * 6, next: 'reminder' }, { node: 'reminder', type: 'send_email', status: 'blocked', outcome: 'compliance:consent_missing', at: 24 * 6 - 0.1, next: null, message: { channel: 'email', category: 'promotional', marketing: true, status: 'blocked', template: 'Winter sale preview email (EN)', reasons: ['compliance:consent_missing'] } }],
    },
  ];
  for (const person of people) {
    const exists = await client.query<{ brand_ids: string[] }>('SELECT brand_ids FROM contacts.contacts WHERE id = $1', [person.contact]);
    if (!exists.rows[0]?.brand_ids.includes(brand)) continue;
    const event = await client.query<{ id: string }>(
      `INSERT INTO journeys.events (source, source_id, type, contact_id, data, occurred_at, received_at, processed_at, brand_id) VALUES ('sample', $1, 'form_submitted', $2, $3, $4, $4, $4, $5) RETURNING id`,
      [`diwali-welcome:${person.contact}`, person.contact, JSON.stringify({ summary: { formId: SEED_LEADS.lotusForm }, brandId: brand }), hoursAgo(person.enteredHours), brand],
    );
    if (person.opened) {
      // The welcome email opened (Lotus Home's own email: branches count only the journey's brand's events).
      await client.query(`INSERT INTO journeys.events (source, source_id, type, contact_id, data, occurred_at, received_at, processed_at, brand_id) VALUES ('sample', $1, 'email_opened', $2, $3, $4, $4, $4, $5)`, [`diwali-welcome-open:${person.contact}`, person.contact, JSON.stringify({ brandId: brand }), hoursAgo(person.enteredHours - 3), brand]);
    }
    const finished = person.status === 'active' ? null : hoursAgo(person.steps.at(-1)!.at);
    const enrolment = await client.query<{ id: string }>(
      `INSERT INTO journeys.enrolments (journey_id, version, contact_id, status, source, event_id, current_node, entered_by_name, entered_at, finished_at, sample) VALUES ($1, 1, $2, $3, 'event', $4, $5, 'Diwali gift enquiry', $6, $7, true) RETURNING id`,
      [journeyId, person.contact, person.status, event.rows[0]!.id, person.current, hoursAgo(person.enteredHours), finished],
    );
    await client.query(`INSERT INTO journeys.trigger_log (journey_id, event_id, contact_id, outcome, enrolment_id, version, at) VALUES ($1, $2, $3, 'enrolled', $4, 1, $5)`, [journeyId, event.rows[0]!.id, person.contact, enrolment.rows[0]!.id, hoursAgo(person.enteredHours)]);
    for (const step of person.steps) {
      const row = await client.query<{ id: string }>(
        `INSERT INTO journeys.steps (enrolment_id, journey_id, version, node_id, node_type, status, due_at, attempts, claimed_at, finished_at, outcome, detail, next_node, created_at, updated_at)
         VALUES ($1, $2, 1, $3, $4, $5, $6, 1, $6, $6, $7, $8, $9, $6, $6) RETURNING id`,
        [enrolment.rows[0]!.id, journeyId, step.node, step.type, step.status, hoursAgo(step.at), step.outcome, JSON.stringify(step.message?.reasons ? { reasons: step.message.reasons } : {}), step.next ?? null],
      );
      if (step.message) {
        await client.query(
          `INSERT INTO journeys.messages (journey_id, enrolment_id, step_id, contact_id, channel, category, marketing, status, template, reasons, sent_at, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
          [journeyId, enrolment.rows[0]!.id, row.rows[0]!.id, person.contact, step.message.channel, step.message.category, step.message.marketing, step.message.status, step.message.template, JSON.stringify((step.message.reasons ?? []).map((code) => ({ code }))), step.message.status === 'sent' ? hoursAgo(step.at) : null, hoursAgo(step.at)],
        );
      }
    }
    if (person.pendingWaitHours !== undefined) {
      // Waiting: the wait step is due 2 days after the welcome email (it then branches).
      await client.query(
        `INSERT INTO journeys.steps (enrolment_id, journey_id, version, node_id, node_type, status, due_at, attempts, detail, created_at, updated_at) VALUES ($1, $2, 1, 'wait-2d', 'wait', 'pending', $3, 0, $4, $5, $5)`,
        [enrolment.rows[0]!.id, journeyId, new Date(hoursAgo(person.pendingWaitHours).getTime() + 48 * 3_600_000), JSON.stringify({ until: new Date(hoursAgo(person.pendingWaitHours).getTime() + 48 * 3_600_000).toISOString() }), hoursAgo(person.pendingWaitHours)],
      );
    }
  }
}

/**
 * M09-05: a Draft the Journey agent built from a sentence (sample data: no model call). The WhatsApp
 * offer values are left "to fill", so Make live lists them until the person types them.
 */
async function seedAiDraft(client: pg.Client, brand: string, owner: Person, at: Date): Promise<void> {
  const definition = {
    trigger: { kind: 'form_submitted', formId: SEED_LEADS.lotusForm },
    entry: { reEntry: 'never' },
    goal: null,
    start: 'send-email-1',
    nodes: [
      { id: 'send-email-1', type: 'send_email', position: { x: 0, y: 0 }, config: { templateId: SEED_JOURNEYS.welcomeEmail } },
      { id: 'wait-1', type: 'wait', position: { x: 0, y: 150 }, config: { mode: 'duration', amount: 3, unit: 'days', quietHours: true } },
      { id: 'branch-1', type: 'branch', position: { x: 0, y: 300 }, config: { condition: { kind: 'event', event: 'email_opened', happened: true } } },
      { id: 'send-whatsapp-1', type: 'send_whatsapp', position: { x: 0, y: 450 }, config: { template: 'diwali_whatsapp_greeting_en', language: 'en', offer: {} } },
    ],
    edges: [
      { from: 'send-email-1', to: 'wait-1' },
      { from: 'wait-1', to: 'branch-1' },
      { from: 'branch-1', to: 'send-whatsapp-1', branch: 'yes' },
    ],
  };
  const prompt = 'When someone fills the Diwali gift form, send the thank-you email, wait 3 days, then if they opened it send the WhatsApp Diwali offer';
  const detail = {
    language: 'en',
    agent: 'Journey agent',
    prompt,
    explanation: 'A draft built from your sentence: a thank-you email, three days to read it, then the WhatsApp Diwali offer for people who opened it.',
    confidence: '0.75',
    reasons: ['Each part of your sentence became one step.', 'Only templates and forms of Lotus Home are used.', 'The offer code, end date and store link are left for you to fill.'],
    warnings: ['to_fill'],
    steps: {
      'send-email-1': 'Sends the thank-you email you asked for (a service message).',
      'wait-1': 'Waits three days, keeping quiet hours.',
      'branch-1': 'Only people who opened the email get the offer.',
      'send-whatsapp-1': 'Sends the WhatsApp Diwali offer (marketing: only with WhatsApp consent). Fill in the offer code, end date and store link.',
    },
    fill: ['definition.nodes.3.config.offer.offer_code', 'definition.nodes.3.config.offer.offer_end_date', 'definition.nodes.3.config.offer.store_link'],
  };
  await client.query(
    `INSERT INTO journeys.journeys (id, brand_id, name, description, status, latest_version, trigger_kind, sample, created_by, created_by_name, updated_by_name, created_at, updated_at, origin, origin_detail)
     VALUES ($1, $2, 'Diwali enquiry follow-up (AI draft)', $3, 'draft', 1, 'form_submitted', true, $4, $5, $5, $6, $6, 'ai', $7)`,
    [SEED_JOURNEYS.lotusAiDraft, brand, detail.explanation, owner.id, owner.name, at, JSON.stringify(detail)],
  );
  await client.query('INSERT INTO journeys.versions (journey_id, version, definition, created_by_name, created_at) VALUES ($1, 1, $2, $3, $4)', [SEED_JOURNEYS.lotusAiDraft, JSON.stringify(definition), owner.name, at]);
}
