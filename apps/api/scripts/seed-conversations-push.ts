// M07-04, M07-07: sample conversations and push for Lotus Home (India company only).
// - Conversations: the reply to the Diwali broadcast (3 days ago, outside the 24-hour window, with
//   a built-in lead made from it), one inside the window (2 hours ago, unread), one outside it
//   (30 hours ago, assigned to the marketer with an internal note and a tag) and an SMS one.
// - Push: Lotus Home's web push set-up (a VAPID key pair made now, at seed time; never stored in
//   git), three subscribers with push consent in the ledger and one who unsubscribed, a list of
//   them, and one sent push with delivered / clicked results.
// Idempotent: does nothing when the first sample conversation already exists. Fake numbers and
// .example addresses only.
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';
import { generateVapidKeys } from '../src/modules/push/push-crypto.ts';
import { SEED_MESSAGING } from './seed-messaging.ts';

const id = (n: number) => `c0a70000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SEED_CONVERSATIONS = {
  broadcastReply: id(1),
  insideWindow: id(2),
  outsideWindow: id(3),
  sms: id(4),
  lead: id(11),
  note: id(21),
  pushSettings: id(31),
  pushList: '5e900000-0000-4000-8000-100000000031',
  pushSend: id(41),
};
/** The sample site key of Lotus Home's push prompt (public by design: it only names the brand). */
export const SEED_PUSH_SITE_KEY = 'pk_lotushome_sample_0001';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

type Person = { id: string; name: string };

export async function seedConversationPushSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person, marketer: Person): Promise<void> {
  if (country !== 'IN') return;
  if ((await client.query('SELECT 1 FROM messaging.conversations WHERE id = $1', [SEED_CONVERSATIONS.insideWindow])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const home = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = 'Lotus Home' AND tenant_id = $1`, [tenantId])).rows[0]?.id;
  if (!home) return;
  const people = (
    await client.query<{ id: string; phone: string; email: string | null; name: string }>(
      `SELECT c.id, coalesce(c.whatsapp, c.phone) AS phone, c.email, c.display_name AS name FROM contacts.contacts c
        WHERE c.sample AND c.tenant_id = $2 AND $1::uuid = ANY(c.brand_ids) AND coalesce(c.whatsapp, c.phone) IS NOT NULL AND c.status = 'active'
          AND EXISTS (SELECT 1 FROM contacts.consent_current x WHERE x.contact_id = c.id AND x.purpose = 'whatsapp' AND x.status = 'given')
        ORDER BY c.seq LIMIT 12`,
      [home, tenantId],
    )
  ).rows;
  // The first six got the Diwali broadcast; the new conversations use others (its reply counts stay as they were).
  if (people.length < 9) return;

  // ---- Conversations ----
  const inbound = async (channel: 'whatsapp' | 'sms', person: { id: string; phone: string }, text: string, at: Date, key: string) => {
    const config = channel === 'whatsapp' ? SEED_MESSAGING.lotusWhatsApp : SEED_MESSAGING.lotusSms;
    const event = (
      await client.query<{ id: string }>(
        `INSERT INTO messaging.provider_events (config_id, provider, event_id, type, phone, provider_message_id, outcome, occurred_at, received_at)
         VALUES ($1, 'mock', $2, 'inbound', $3, $4, 'stored', $5, $5) RETURNING id`,
        [config, `seed-conversation-${key}`, person.phone, `mock.seed-conv-${key}`, at],
      )
    ).rows[0]!.id;
    await client.query(
      `INSERT INTO messaging.inbound_messages (brand_id, channel, config_id, number_id, event_id, provider_message_id, from_phone, contact_id, kind, text, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'text', $9, $10)`,
      [home, channel, config, channel === 'whatsapp' ? SEED_MESSAGING.lotusNumber : null, event, `mock.seed-conv-${key}`, person.phone, person.id, text, at],
    );
  };
  const conversation = async (cid: string, channel: 'whatsapp' | 'sms', person: { id: string; phone: string }, at: Date, extra: { unread?: number; assigned?: Person; tags?: string[]; lastOutbound?: Date } = {}) => {
    await client.query(
      `INSERT INTO messaging.conversations (id, brand_id, channel, phone, contact_id, status, assigned_to, assigned_name, tags, last_inbound_at, last_outbound_at, last_message_at, unread, sample, created_at)
       VALUES ($1, $2, $3, $4, $5, 'open', $6, $7, $8::text[], $9::timestamptz, $10::timestamptz, greatest($9::timestamptz, coalesce($10::timestamptz, $9::timestamptz)), $11, true, $9::timestamptz)
       ON CONFLICT (tenant_id, brand_id, channel, phone) DO UPDATE SET assigned_to = EXCLUDED.assigned_to, assigned_name = EXCLUDED.assigned_name, tags = EXCLUDED.tags, sample = true`,
      [cid, home, channel, person.phone, person.id, extra.assigned?.id ?? null, extra.assigned?.name ?? null, extra.tags ?? [], at, extra.lastOutbound ?? null, extra.unread ?? 0],
    );
    return (await client.query<{ id: string }>('SELECT id FROM messaging.conversations WHERE brand_id = $1 AND channel = $2 AND phone = $3', [home, channel, person.phone])).rows[0]!.id;
  };
  const outbound = async (conversationId: string, channel: 'whatsapp' | 'sms', person: { id: string; phone: string }, body: string, at: Date, key: string) => {
    await client.query(
      `INSERT INTO messaging.messages (brand_id, channel, kind, category, contact_id, to_phone, status, compliance, config_id, provider, attempts, provider_message_id, cost, currency, body, conversation_id, created_at, updated_at)
       VALUES ($1, $2, 'reply', 'service', $3, $4, 'read', $5, $6, 'mock', $7, $8, 0, 'INR', $9, $10, $11, $11)`,
      [
        home, channel, person.id, person.phone,
        JSON.stringify({ decision: 'allow', pack: 'IN', stage: 'send', at: at.toISOString(), checkedAt: at.toISOString(), dnd: null, reasons: [] }),
        channel === 'whatsapp' ? SEED_MESSAGING.lotusWhatsApp : SEED_MESSAGING.lotusSms,
        JSON.stringify([{ provider: 'mock', role: 'primary', mode: 'mock', result: 'sent' }]), `mock.seed-conv-out-${key}`, body, conversationId, at,
      ],
    );
  };

  // 1. The reply to the Diwali broadcast (stored by the broadcast sample, 3 days ago): outside the window.
  const reply = (await client.query<{ received_at: Date }>(`SELECT received_at FROM messaging.inbound_messages WHERE provider_message_id = 'mock.seed-in-0' AND from_phone = $1`, [people[0]!.phone])).rows[0];
  const broadcastAt = reply?.received_at ?? hoursAgo(72);
  if (!reply) await inbound('whatsapp', people[0]!, 'Thank you! Do you deliver to Pune before Diwali?', broadcastAt, 'reply');
  const first = await conversation(SEED_CONVERSATIONS.broadcastReply, 'whatsapp', people[0]!, broadcastAt, { unread: 0, tags: ['delivery'] });
  // The lead made from it (built in: no CRM link in the sample company).
  await client.query(
    `INSERT INTO pipeline.records (id, kind, brand_id, contact_id, conversation_id, title, note, status, owner_id, owner_name, due_on, source, system, sample, created_by, created_by_name, created_at)
     VALUES ($1, 'lead', $2, $3, $4, 'Delivery to Pune before Diwali', 'Asked about delivery after the Diwali broadcast. Wants the teak dining set.', 'new', $5, $6, (now() + interval '3 days')::date, 'conversation', 'built_in', true, $5, $6, $7)
     ON CONFLICT (id) DO NOTHING`,
    [SEED_CONVERSATIONS.lead, home, people[0]!.id, first, marketer.id, marketer.name, new Date(broadcastAt.getTime() + 3_600_000)],
  );

  // 2. Inside the 24-hour window: 2 hours ago, nobody has looked yet.
  await inbound('whatsapp', people[6]!, 'Hi, is the teak dining table back in stock? Can I see it in the Bandra showroom this weekend?', hoursAgo(2), 'inside');
  await conversation(SEED_CONVERSATIONS.insideWindow, 'whatsapp', people[6]!, hoursAgo(2), { unread: 1 });

  // 3. Outside the window: 30 hours ago, assigned to the marketer, with a note and a tag.
  await inbound('whatsapp', people[7]!, 'My order arrived with a scratched side table. What can you do?', hoursAgo(31), 'outside-1');
  const third = await conversation(SEED_CONVERSATIONS.outsideWindow, 'whatsapp', people[7]!, hoursAgo(30), { unread: 0, assigned: marketer, tags: ['complaint'], lastOutbound: hoursAgo(30.5) });
  await outbound(third, 'whatsapp', people[7]!, 'So sorry to hear that. Could you send a photo of the scratch? We will sort it out.', hoursAgo(30.5), 'outside');
  await inbound('whatsapp', people[7]!, 'Photo sent by email. Order LH-10422.', hoursAgo(30), 'outside-2');
  await client.query(
    `INSERT INTO messaging.conversation_notes (id, conversation_id, text, author_id, author_name, sample, created_at) VALUES ($1, $2, $3, $4, $5, true, $6) ON CONFLICT (id) DO NOTHING`,
    [SEED_CONVERSATIONS.note, third, 'Checked with the warehouse: a replacement top can ship Monday. Send the "order shipped" template once it leaves.', marketer.id, marketer.name, hoursAgo(29)],
  );

  // 4. An SMS reply (5 hours ago).
  const smsPerson = (await client.query<{ phone: string | null }>('SELECT phone FROM contacts.contacts WHERE id = $1', [people[8]!.id])).rows[0]?.phone;
  if (smsPerson) {
    await inbound('sms', { id: people[8]!.id, phone: smsPerson }, 'Is the Diwali code valid on cushions too?', hoursAgo(5), 'sms');
    await conversation(SEED_CONVERSATIONS.sms, 'sms', { id: people[8]!.id, phone: smsPerson }, hoursAgo(5), { unread: 1 });
  }

  // Every other stored reply of the brand gets its conversation too (as the migration does).
  await client.query(
    `INSERT INTO messaging.conversations (brand_id, channel, phone, contact_id, last_inbound_at, last_message_at, unread, sample, created_at)
     SELECT r.brand_id, r.channel, r.from_phone, (array_agg(r.contact_id ORDER BY r.received_at DESC) FILTER (WHERE r.contact_id IS NOT NULL))[1], max(r.received_at), max(r.received_at), count(*), true, min(r.received_at)
       FROM messaging.inbound_messages r WHERE r.brand_id = $1 GROUP BY r.brand_id, r.channel, r.from_phone
     ON CONFLICT DO NOTHING`,
    [home],
  );

  // ---- Push ----
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  if (!box) return; // The private key is never stored unsealed.
  if ((await client.query('SELECT 1 FROM push.settings WHERE brand_id = $1', [home])).rowCount) return;
  const vapid = generateVapidKeys(); // Made now: a local-only pair, never in git.
  await client.query(
    `INSERT INTO push.settings (id, brand_id, site_key, mode, vapid_public_key, vapid_private_encrypted, vapid_subject, vapid_created_at, sample, created_by, updated_by, created_at)
     VALUES ($1, $2, $3, 'mock', $4, $5, 'mailto:push@lotus-home.example', now() - interval '10 days', true, $6, $6, now() - interval '10 days')`,
    [SEED_CONVERSATIONS.pushSettings, home, SEED_PUSH_SITE_KEY, vapid.publicKey, box.seal(vapid.privateKey, `${tenantId}/push/${SEED_CONVERSATIONS.pushSettings}/vapid`), owner.id],
  );
  // Subscribers: the first four people (the fourth unsubscribed later). Fake mock endpoints and keys.
  const subscribers = people.slice(0, 4);
  const subscriptionIds: string[] = [];
  for (const [index, person] of subscribers.entries()) {
    const at = new Date(Date.now() - (9 - index) * 86_400_000);
    const device = generateVapidKeys(); // A P-256 point, as a browser would hand over.
    const consent = (
      await client.query<{ id: string }>(
        `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, language, user_agent, proof, sample)
         VALUES ($1, 'push', 'given', 'push_prompt', $2, 'en', 'Mozilla/5.0 (sample)', $3, true) RETURNING id`,
        [person.id, at, 'Push subscribe prompt (Lotus Home) on https://lotus-home.example/: "Get our offers as notifications?"'],
      )
    ).rows[0]!.id;
    const unsubscribed = index === 3;
    const subscription = (
      await client.query<{ id: string }>(
        `INSERT INTO push.subscriptions (brand_id, contact_id, platform, endpoint, p256dh, auth, status, language, consent_record_id, subscribed_at, unsubscribed_at, sample)
         VALUES ($1, $2, 'web', $3, $4, $5, $6, 'en', $7, $8, $9, true) RETURNING id`,
        [home, person.id, `https://push.mock.example/sample/lotus-home-${index + 1}`, device.publicKey, `sampleauth${String(index + 1).padStart(6, '0')}`, unsubscribed ? 'unsubscribed' : 'active', consent, at, unsubscribed ? hoursAgo(48) : null],
      )
    ).rows[0]!.id;
    if (unsubscribed) {
      await client.query(
        `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, language, proof, sample) VALUES ($1, 'push', 'withdrawn', 'push_prompt', $2, 'en', 'Unsubscribed in the push prompt (Lotus Home)', true)`,
        [person.id, hoursAgo(48)],
      );
    } else subscriptionIds.push(subscription);
  }
  // A list of them (and one person without a subscription).
  await client.query(
    `INSERT INTO segments.segments (id, kind, name, description, brand_id, marketable_for, member_count, sample) VALUES ($1, 'list', 'Lotus Home web visitors', 'Visitors who signed up on the website', $2, '{}', 5, true) ON CONFLICT (id) DO NOTHING`,
    [SEED_CONVERSATIONS.pushList, home],
  );
  await client.query(`INSERT INTO segments.list_members (list_id, contact_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [SEED_CONVERSATIONS.pushList, people.slice(0, 5).map((person) => person.id)]);
  // The sent push: 2 days ago, 11:00 IST. Three deliveries: delivered and clicked, delivered, sent.
  const sentAt = new Date(Date.now() - 2 * 86_400_000);
  await client.query(
    `INSERT INTO push.sends (id, brand_id, name, category, title, body, link, language, segment_id, status, requested_at, scheduled_at, time_zone, audience, compliance_summary, started_at, finished_at, sample, created_by, created_by_name, updated_by, created_at)
     VALUES ($1, $2, 'Diwali lights are back', 'promotional', 'Diwali lights are back', 'New brass lamps and string lights in store and online. 20% off this week.', 'https://lotus-home.example/diwali-lights', 'en', $3, 'sent', $4, $4, 'Asia/Kolkata', $5, $6, $4, $4::timestamptz + interval '1 minute', true, $7, $8, $7, $4::timestamptz - interval '1 day')`,
    [
      SEED_CONVERSATIONS.pushSend, home, SEED_CONVERSATIONS.pushList, sentAt,
      JSON.stringify({ members: 5, notSubscribed: 2, noConsent: 0, blocked: 0, subscribers: 3, willSend: 3, moved: 0 }),
      JSON.stringify({ stage: 'schedule', checkedAt: sentAt.toISOString(), total: 3, allow: 3, warn: 0, block: 0, reasons: [] }),
      marketer.id, marketer.name,
    ],
  );
  for (const [index, subscription] of subscriptionIds.entries()) {
    const at = new Date(sentAt.getTime() + index * 1000);
    await client.query(
      `INSERT INTO push.deliveries (send_id, subscription_id, contact_id, status, due_at, sent_at, delivered_at, clicked_at, provider, provider_message_id, compliance, sample)
       VALUES ($1, $2, $3, $4, $5, $5, $6, $7, 'mock', $8, $9, true)`,
      [
        SEED_CONVERSATIONS.pushSend, subscription, subscribers[index]!.id, index < 2 ? 'delivered' : 'sent', at,
        index < 2 ? new Date(at.getTime() + 5_000) : null, index === 0 ? new Date(at.getTime() + 15 * 60_000) : null, `mockpush.sample-${index + 1}`,
        JSON.stringify({ decision: 'allow', pack: 'IN', stage: 'send', at: at.toISOString(), checkedAt: at.toISOString(), dnd: null, reasons: [] }),
      ],
    );
  }
}
