// M06-06, M06-01: sample email set-ups (`pnpm db:seed`). Fixed ids: seeding again adds nothing and
// changes nothing a person changed. Reserved .example domains only (RFC 2606), answered by the
// local mock DNS zone, so the periodic re-check keeps the same answers on this computer.
// - Lotus Home: mock provider, domain mail.lotus-home.example verified 5 days ago (warm-up day 6),
//   sandbox off.
// - Lotus Kids: mock provider, domain mail.lotus-kids.example not verified yet (nothing in the mock
//   DNS), sandbox on.
// - Desert Bloom: an SMTP-type set-up in mock mode, domain mail.desert-bloom.example with SPF and
//   DKIM published but DMARC missing (so not verified), sandbox on.
// The records here are the adapters' own (email.test.ts checks they stay equal).
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';

const id = (kind: number, n: number) => `e3a10000-0000-4000-8000-${kind}${String(n).padStart(11, '0')}`;
export const SEED_EMAIL = {
  lotusHomeConfig: id(1, 1),
  lotusKidsConfig: id(1, 2),
  desertConfig: id(1, 3),
  lotusHomeDomain: id(2, 1),
  lotusKidsDomain: id(2, 2),
  desertDomain: id(2, 3),
};

const MOCK_HOST = 'mock-esp.whin-mkt.example';

type Spec = { kind: string; type: 'TXT' | 'CNAME' | 'MX'; name: string; value: string; required: boolean; check: { how: string; match: string } };

/** The mock adapter's records (providers/smtp.ts mockAdapter.dnsRecords). */
export function mockRecords(domain: string): Spec[] {
  return [
    { kind: 'spf', type: 'TXT', name: domain, value: `v=spf1 include:spf.${MOCK_HOST} ~all`, required: true, check: { how: 'txt_contains', match: `include:spf.${MOCK_HOST}` } },
    { kind: 'dkim', type: 'CNAME', name: `whin1._domainkey.${domain}`, value: `whin1.dkim.${MOCK_HOST}`, required: true, check: { how: 'cname', match: `whin1.dkim.${MOCK_HOST}` } },
    { kind: 'return_path', type: 'CNAME', name: `bounces.${domain}`, value: `return.${MOCK_HOST}`, required: true, check: { how: 'cname', match: `return.${MOCK_HOST}` } },
    dmarc(domain),
  ];
}

/** The SMTP adapter's records with spfInclude unset and DKIM selector "db1". */
export function smtpRecords(domain: string): Spec[] {
  return [
    { kind: 'spf', type: 'TXT', name: domain, value: 'v=spf1 a mx ~all', required: true, check: { how: 'txt_starts', match: 'v=spf1' } },
    { kind: 'dkim', type: 'TXT', name: `db1._domainkey.${domain}`, value: 'v=DKIM1; k=rsa; p=<your server’s public key>', required: true, check: { how: 'txt_starts', match: 'v=DKIM1' } },
    dmarc(domain),
  ];
}

function dmarc(domain: string): Spec {
  return { kind: 'dmarc', type: 'TXT', name: `_dmarc.${domain}`, value: `v=DMARC1; p=none; rua=mailto:dmarc-reports@${domain}`, required: true, check: { how: 'txt_starts', match: 'v=DMARC1' } };
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

export async function seedEmailSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string }): Promise<void> {
  const exists = await client.query('SELECT 1 FROM email.provider_configs WHERE id = $1', [country === 'IN' ? SEED_EMAIL.lotusHomeConfig : SEED_EMAIL.desertConfig]);
  if (exists.rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  const webhookSecret = (configId: string) => (box ? box.seal(`whsec_seed_${configId.slice(-6)}_local_only`, `${tenantId}/email/${configId}/webhook`) : null);
  const brand = async (name: string) => (await client.query<{ id: string }>('SELECT id FROM tenant.brands WHERE name = $1', [name])).rows[0]!.id;

  const addConfig = async (configId: string, brandId: string, provider: string, settings: object, sandbox: boolean, connected: boolean) => {
    await client.query(
      `INSERT INTO email.provider_configs (id, brand_id, provider, mode, settings, webhook_secret_encrypted, status, last_tested_at, per_second, per_day, ip_mode, sandbox, created_by, updated_by)
       VALUES ($1, $2, $3, 'mock', $4, $5, $6, $7, 10, 10000, 'shared', $8, $9, $9)`,
      [configId, brandId, provider, JSON.stringify(settings), webhookSecret(configId), connected ? 'connected' : 'not_connected', connected ? daysAgo(5) : null, sandbox, owner.id],
    );
  };
  const publish = async (records: Spec[]) => {
    for (const record of records) {
      await client.query('INSERT INTO email.mock_dns_records (type, name, value) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [record.type, record.name, record.value]);
    }
  };
  const addDomain = async (domainId: string, brandId: string, domain: string, provider: string, records: Spec[], published: (record: Spec) => boolean, verifiedDaysAgo: number | null) => {
    const checked = records.map((record) => ({ ...record, status: published(record) ? 'verified' : 'missing', found: published(record) ? [record.value] : [] }));
    const verified = verifiedDaysAgo !== null;
    await client.query(
      `INSERT INTO email.sending_domains (id, brand_id, domain, status, records, checked_provider, last_checked_at, verified_at, warmup, warmup_started_on, status_changed_at, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9, $7, $10, $10)`,
      [domainId, brandId, domain, verified ? 'verified' : 'pending', JSON.stringify(checked), provider, daysAgo(0.1), verified ? daysAgo(verifiedDaysAgo) : null, verified ? daysAgo(verifiedDaysAgo).toISOString().slice(0, 10) : null, owner.id],
    );
  };

  if (country === 'IN') {
    const home = await brand('Lotus Home');
    const kids = await brand('Lotus Kids');
    await addConfig(SEED_EMAIL.lotusHomeConfig, home, 'mock', {}, false, true);
    await addConfig(SEED_EMAIL.lotusKidsConfig, kids, 'mock', {}, true, true);
    const homeRecords = mockRecords('mail.lotus-home.example');
    await publish(homeRecords);
    await addDomain(SEED_EMAIL.lotusHomeDomain, home, 'mail.lotus-home.example', 'mock', homeRecords, () => true, 5);
    await addDomain(SEED_EMAIL.lotusKidsDomain, kids, 'mail.lotus-kids.example', 'mock', mockRecords('mail.lotus-kids.example'), () => false, null);
  } else {
    const bloom = await brand('Desert Bloom');
    await addConfig(SEED_EMAIL.desertConfig, bloom, 'smtp', { host: 'smtp.desert-bloom.example', port: 587, secure: false, dkimSelector: 'db1' }, true, true);
    const records = smtpRecords('mail.desert-bloom.example');
    const withoutDmarc = (record: Spec) => record.kind !== 'dmarc';
    await publish(records.filter(withoutDmarc));
    await addDomain(SEED_EMAIL.desertDomain, bloom, 'mail.desert-bloom.example', 'smtp', records, withoutDmarc, null);
  }
}

// ------------------------------------------------------------ M06-03, M06-04: sends and suppressions

const sendId = (kind: number, n: number) => `e3a10000-0000-4000-8000-${kind}${String(n).padStart(11, '0')}`;
export const SEED_SENDS = {
  template: sendId(4, 1),
  list: sendId(4, 2),
  sentSend: sendId(5, 1),
  scheduledSend: sendId(5, 2),
};
const DIWALI_CAMPAIGN = 'ca400000-0000-4000-8000-100000000001';
const DIWALI_EMAIL_ACTIVITY = 'ac700000-0000-4000-8000-100000000002';

/**
 * Lotus Home (India only): an approved block email ("Winter sale preview"), a list of ten email
 * customers, the Diwali gift guide email already sent on 8 November (recipient rows delivered,
 * opened, clicked, soft-bounced and one hard bounce), the winter sale preview scheduled for next
 * week at 10:00 India time, and a few suppressions of each reason (addresses that are not contacts,
 * except the hard bounce).
 */
export async function seedSendSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string; name: string }, approver: { id: string; name: string } | null): Promise<void> {
  if (country !== 'IN') return;
  if ((await client.query('SELECT 1 FROM email.sends WHERE id = $1', [SEED_SENDS.sentSend])).rowCount) return;
  if (!(await client.query('SELECT 1 FROM email.provider_configs WHERE id = $1', [SEED_EMAIL.lotusHomeConfig])).rowCount) return;
  const home = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = 'Lotus Home' AND tenant_id = current_setting('app.tenant_id')::uuid`)).rows[0]?.id;
  if (!home) return;
  // A block document (whin.email-blocks v1, the shape email-blocks.ts reads); its words are the body text.
  const heading = 'Winter comfort, {{first_name|friend}}';
  const text = 'Our **winter sale** starts next week: warm throws, soft cushions and lamps for the cosy season.\n\nUse code {{offer_code|WINTER15}} before {{offer_end_date|the end of the month}}.';
  const document = {
    schema: 'whin.email-blocks',
    version: 1,
    blocks: [
      { id: 'b1', type: 'text', style: 'heading', text: heading, align: 'start' },
      { id: 'b2', type: 'text', style: 'body', text, align: 'start' },
      { id: 'b3', type: 'button', label: 'See the sale', url: '{{store_link}}', colour: null, textColour: null, align: 'center' },
      { id: 'footer', type: 'footer', preferences: true },
    ],
  };
  const words = `${heading}\n\n${text.replace(/\*\*/g, '')}\n\nSee the sale`;
  const body = { subject: 'Winter sale preview for you, {{first_name|friend}}', preheader: 'Early access before everyone else', body: words, blocks: document };
  await client.query(
    `INSERT INTO content.items (id, kind, brand_id, name, channel, language, category, sample, created_by, created_by_name, created_at, updated_by, updated_at)
     VALUES ($1, 'template', $2, 'Winter sale preview email (EN)', 'email', 'en', 'promotional', true, $3, $4, now() - interval '3 days', $3, now() - interval '3 days')`,
    [SEED_SENDS.template, home, owner.id, owner.name],
  );
  await client.query(
    `INSERT INTO content.item_versions (item_id, version, body, status, submitted_by, submitted_by_name, submitted_at, decided_by, decided_by_name, decided_at, sample, created_by, created_by_name, created_at)
     VALUES ($1, 1, $2, 'approved', $3, $4, now() - interval '3 days', $5, $6, now() - interval '2 days', true, $3, $4, now() - interval '3 days')`,
    [SEED_SENDS.template, JSON.stringify(body), owner.id, owner.name, approver?.id ?? owner.id, approver?.name ?? owner.name],
  );
  // A list of the brand's customers with email consent.
  await client.query(`INSERT INTO segments.segments (id, kind, name, description, brand_id, marketable_for, sample) VALUES ($1, 'list', 'Winter sale early access', 'Customers who asked for early sale news', $2, '{email}', true)`, [SEED_SENDS.list, home]);
  const people = await client.query<{ id: string; email: string }>(
    `SELECT c.id, c.email FROM contacts.contacts c JOIN contacts.consent_current cc ON cc.contact_id = c.id AND cc.purpose = 'email' AND cc.status = 'given'
      WHERE c.tenant_id = current_setting('app.tenant_id')::uuid AND c.email IS NOT NULL AND $1::uuid = ANY(c.brand_ids) AND c.erased_at IS NULL ORDER BY c.seq LIMIT 10`,
    [home],
  );
  for (const person of people.rows) await client.query('INSERT INTO segments.list_members (list_id, contact_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [SEED_SENDS.list, person.id]);
  await client.query(`UPDATE segments.segments SET member_count = $2 WHERE id = $1`, [SEED_SENDS.list, people.rows.length]);

  const base = [home, SEED_EMAIL.lotusHomeDomain, SEED_SENDS.list, owner.id, owner.name];
  // The Diwali gift guide email, sent on 8 November at 09:00 India time.
  await client.query(
    `INSERT INTO email.sends (id, brand_id, campaign_id, activity_id, name, template_id, template_version, language, category, domain_id, from_local, from_name, segment_id, offer_values, subject, preheader,
                              status, scheduled_at, time_zone, audience, started_at, finished_at, sample, created_by, created_by_name, created_at, updated_by)
     VALUES ($1, $2, $7, $8, 'Diwali gift guide email', $9, 1, 'en', 'promotional', $3, 'offers', 'Lotus Home', $4, $10, 'Diwali gifts picked for you', 'Up to 30% off until 15 December',
             'sent', '2026-11-08T03:30:00Z', 'Asia/Kolkata', $11, '2026-11-08T03:30:00Z', '2026-11-08T03:31:00Z', true, $5, $6, '2026-11-06T06:00:00Z', $5)`,
    [SEED_SENDS.sentSend, ...base, DIWALI_CAMPAIGN, DIWALI_EMAIL_ACTIVITY, SEED_SENDS.template, JSON.stringify({ offer_code: 'DIWALI30' }), JSON.stringify({ members: 12, noConsent: 2, suppressed: 0, sandbox: 0, unreachable: 0, willSend: people.rows.length })],
  );
  const outcomes: { outcome: string | null; opened?: boolean; clicked?: boolean }[] = [
    { outcome: 'delivered', opened: true, clicked: true },
    { outcome: 'delivered', opened: true },
    { outcome: 'delivered', opened: true },
    { outcome: 'delivered' },
    { outcome: 'delivered' },
    { outcome: 'delivered', opened: true },
    { outcome: 'soft_bounced' },
    { outcome: 'delivered' },
    { outcome: 'delivered', opened: true, clicked: true },
    { outcome: 'bounced' },
  ];
  for (const [index, person] of people.rows.entries()) {
    const shape = outcomes[index] ?? { outcome: 'delivered' };
    await client.query(
      `INSERT INTO email.send_messages (send_id, brand_id, contact_id, email, status, due_at, attempts, provider_message_id, sent_at, first_sent_at, outcome, opened_at, clicked_at, sample)
       VALUES ($1, $2, $3, $4, 'sent', '2026-11-08T03:30:00Z', $5, $6, '2026-11-08T03:30:30Z', '2026-11-08T03:30:30Z', $7, $8, $9, true)`,
      [
        SEED_SENDS.sentSend, home, person.id, person.email, shape.outcome === 'soft_bounced' ? 3 : 1, `seed-diwali-${index + 1}@mock-esp.whin-mkt.example`, shape.outcome,
        shape.opened ? '2026-11-08T05:10:00Z' : null, shape.clicked ? '2026-11-08T05:12:00Z' : null,
      ],
    );
  }
  // The winter sale preview, scheduled for next week at 10:00 India time (04:30 UTC).
  await client.query(
    `INSERT INTO email.sends (id, brand_id, name, template_id, template_version, language, category, domain_id, from_local, from_name, segment_id, offer_values, subject, preheader,
                              status, scheduled_at, time_zone, sto, sample, created_by, created_by_name, updated_by)
     VALUES ($1, $2, 'Winter sale preview', $7, 1, 'en', 'promotional', $3, 'offers', 'Lotus Home', $4, $8, $9, 'Early access before everyone else',
             'scheduled', (current_date + 7)::timestamp + interval '4 hours 30 minutes', 'Asia/Kolkata', true, true, $5, $6, $5)`,
    [SEED_SENDS.scheduledSend, ...base, SEED_SENDS.template, JSON.stringify({ offer_code: 'WINTER15', offer_end_date: '31 December', store_link: 'https://lotusretail.example/winter' }), body.subject],
  );
  // Suppressions: one hard bounce from the Diwali email, and others of each reason.
  const bounced = people.rows[9];
  const add = (email: string, reason: string, source: string, note: string | null, daysAgo: number) =>
    client.query(`INSERT INTO email.suppressions (email, reason, source, provider, brand_id, note, created_at, created_by) VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(days => $7), $8)`, [
      email, reason, source, source === 'provider_webhook' ? 'mock' : null, home, note, daysAgo, source === 'manual' ? owner.id : null,
    ]);
  if (bounced) await add(bounced.email, 'hard_bounce', 'provider_webhook', null, 25);
  await add('old.mailbox@example.in', 'hard_bounce', 'provider_webhook', null, 40);
  await add('always.full@example.in', 'soft_bounce_repeated', 'provider_webhook', null, 12);
  await add('not.interested@example.in', 'complaint', 'provider_webhook', null, 20);
  await add('moved.away@example.in', 'unsubscribe', 'one_click', null, 6);
  await add('competitor.watch@example.in', 'manual', 'manual', 'Asked by phone never to be emailed again', 3);
}

// ------------------------------------------------------------ M06-05: report data for the Diwali email

const DIWALI_LINKS = ['https://lotusretail.example/diwali/gifts', 'https://lotusretail.example/diwali/lamps', 'https://lotusretail.example/stores'];

/**
 * The Diwali gift guide email gets what a report needs (India only, added once): its three tracked
 * links, open events over the first days (two people only ever "opened" through Apple Mail Privacy
 * Protection, one person both), clicks on the links, and orders in INR from the sample shop: two
 * attributed by click (one carrying the click id), one by the person's last click, one not from
 * email at all.
 */
export async function seedEmailReportSamples(client: pg.Client, country: 'IN' | 'AE'): Promise<void> {
  if (country !== 'IN') return;
  const send = SEED_SENDS.sentSend;
  if (!(await client.query('SELECT 1 FROM email.sends WHERE id = $1', [send])).rowCount) return;
  if ((await client.query('SELECT 1 FROM email.send_links WHERE send_id = $1', [send])).rowCount) return;
  const messages = (
    await client.query<{ id: string; email: string; contact_id: string | null; brand_id: string; n: number }>(
      `SELECT id, email, contact_id, brand_id, substring(provider_message_id FROM 'seed-diwali-([0-9]+)@')::int - 1 AS n FROM email.send_messages WHERE send_id = $1 ORDER BY 5`,
      [send],
    )
  ).rows;
  const at = (n: number) => messages.find((message) => message.n === n);
  if (messages.length < 10) return;
  const links: string[] = [];
  for (const [index, url] of DIWALI_LINKS.entries()) {
    links.push((await client.query<{ id: string }>('INSERT INTO email.send_links (send_id, position, url, created_at) VALUES ($1, $2, $3, $4) RETURNING id', [send, index + 1, url, '2026-11-08T03:30:30Z'])).rows[0]!.id);
  }
  // Opens: [recipient, when, machine]. Recipients 3 and 4 were only opened by Apple's proxy.
  const opens: [number, string, boolean][] = [
    [0, '2026-11-08T05:10:00Z', false],
    [0, '2026-11-09T14:02:00Z', false],
    [1, '2026-11-08T03:31:10Z', true],
    [1, '2026-11-08T16:45:00Z', false],
    [2, '2026-11-08T07:20:00Z', false],
    [3, '2026-11-08T03:31:05Z', true],
    [4, '2026-11-08T03:31:20Z', true],
    [4, '2026-11-09T03:31:40Z', true],
    [5, '2026-11-09T11:30:00Z', false],
    [8, '2026-11-08T05:00:00Z', false],
    [8, '2026-11-10T09:15:00Z', false],
  ];
  for (const [index, [n, when, machine]] of opens.entries()) {
    const message = at(n)!;
    await client.query(
      `INSERT INTO email.provider_events (config_id, provider, event_id, type, email, message_id, occurred_at, received_at, outcome, machine_open, send_message_id)
       VALUES ($1, 'mock', $2, 'opened', $3, $4, $5, $5, 'stored', $6, $7) ON CONFLICT DO NOTHING`,
      [SEED_EMAIL.lotusHomeConfig, `seed-diwali-open-${index + 1}`, message.email, `seed-diwali-${n + 1}@mock-esp.whin-mkt.example`, when, machine, message.id],
    );
  }
  for (const n of [3, 4]) await client.query(`UPDATE email.send_messages SET opened_at = '2026-11-08T03:31:05Z', human_opened_at = NULL WHERE id = $1`, [at(n)!.id]);
  for (const n of [0, 1, 2, 5, 8]) {
    const first = opens.filter(([who, , machine]) => who === n && !machine)[0]![1];
    await client.query(`UPDATE email.send_messages SET opened_at = least(coalesce(opened_at, $2), $2), human_opened_at = $2 WHERE id = $1`, [at(n)!.id, first]);
  }
  // Clicks: [recipient, link, when].
  const clicks: [number, number, string][] = [
    [0, 0, '2026-11-08T05:12:00Z'],
    [0, 0, '2026-11-09T14:05:00Z'],
    [0, 1, '2026-11-09T14:07:00Z'],
    [8, 0, '2026-11-08T05:02:00Z'],
    [2, 2, '2026-11-08T07:25:00Z'],
  ];
  const clickIds: string[] = [];
  for (const [n, link, when] of clicks) {
    const message = at(n)!;
    clickIds.push(
      (await client.query<{ id: string }>('INSERT INTO email.link_clicks (send_id, message_id, link_id, clicked_at, sample) VALUES ($1, $2, $3, $4, true) RETURNING id', [send, message.id, links[link], when])).rows[0]!.id,
    );
    await client.query(`UPDATE email.send_messages SET clicked_at = least(coalesce(clicked_at, $2), $2), outcome = coalesce(outcome, 'delivered') WHERE id = $1`, [message.id, when]);
  }
  // Orders from the sample shop, in INR.
  const brand = at(0)!.brand_id;
  const order = (ref: string, n: number | null, email: string | null, clickId: string | null, amount: string, when: string) =>
    client.query(
      `INSERT INTO sales.orders (brand_id, source, external_id, contact_id, email, click_id, currency, amount, ordered_at, sample) VALUES ($1, 'mock_shop', $2, $3, $4, $5, 'INR', $6, $7, true) ON CONFLICT DO NOTHING`,
      [brand, ref, n === null ? null : at(n)!.contact_id, email, clickId, amount, when],
    );
  await order('LH-10241', 0, at(0)!.email, clickIds[0]!, '4999.00', '2026-11-08T05:40:00Z');
  await order('LH-10257', 8, null, null, '1250.50', '2026-11-08T12:10:00Z');
  await order('LH-10302', 0, at(0)!.email, null, '899.00', '2026-11-12T10:00:00Z');
  await order('LH-10310', null, 'walk.in.buyer@example.in', null, '3200.00', '2026-11-09T08:00:00Z');
}
