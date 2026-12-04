// M14-01, M14-03 (`pnpm db:seed`): sample events with registrations and check-ins.
// - Lotus Home (India): "Diwali showroom evening" in person in 3 days (capacity 30: full, 3
//   on the waitlist, Arjun Mehta on the check-in staff), "Webinar: small spaces" online in 14 days
//   (8 registered, join link), and "Small spaces design day" hybrid happening now (12 in person with
//   6 checked in and one walk-in, 5 online; Arjun on staff).
// - Desert Bloom (UAE): "أمسية تصميم رمضان" in person in 10 days, Arabic first (6 registered).
// Guests are sample contacts at *.example addresses with email consent from the event form. The
// ticket hashes use BETTER_AUTH_SECRET (as the API does), so seeded tickets scan in the check-in app.
// M14-02: the Diwali evening sells a paid "VIP preview" (₹1,499, GST included; 6 sold through the
//   local mock gateway, two with the DIWALI10 code, one more paid and fully refunded) and a free
//   "Showroom entry" ticket (everyone else, and the waitlist).
// M14-04: "Webinar: festive lighting" ended two days ago: recording and survey links, followed up
//   (3 attended, 3 no-shows marked; thank-you / missed-you emails sent), a live "Webinar thank-you"
//   journey (trigger: attended this webinar) with the three attendees enrolled, and their scores.
// Fixed ids; seeding again adds nothing.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { ticketCode, ticketHash } from '../src/modules/events/ticket-code.ts';
import { loadActivity, loadFacts } from '../src/modules/leads/scoring-data.ts';
import { changesBetween, computeScore, type ScoringRule } from '../src/modules/leads/scoring-rules.ts';

const id = (c: 'a' | 'b', kind: number, n: number) => `e7e00000-0000-4000-8000-${c === 'a' ? '1' : '2'}${kind}${String(n).padStart(10, '0')}`;
export const SEED_EVENTS = {
  diwali: id('a', 1, 1),
  webinar: id('a', 1, 2),
  designDay: id('a', 1, 3),
  pastWebinar: id('a', 1, 4),
  desert: id('b', 1, 1),
  vipTicket: id('a', 7, 1),
  freeTicket: id('a', 7, 2),
  promo: id('a', 7, 3),
  thankYouJourney: id('a', 7, 4),
};
const DIWALI_CAMPAIGN = 'ca400000-0000-4000-8000-100000000001';
const RAMADAN_CAMPAIGN = 'ca400000-0000-4000-8000-200000000001';
type Person = { id: string; name: string };

const LOTUS_NAMES = [
  'Aarav Kapoor', 'Ananya Thakur', 'Vihaan Rao', 'Diya Malhotra', 'Ishaan Verma', 'Saanvi Joshi', 'Reyansh Pillai', 'Myra Chatterjee', 'Kabir Singh', 'Anika Bose',
  'Arnav Desai', 'Kiara Menon', 'Dhruv Saxena', 'Aadhya Kulkarni', 'Vivaan Nair', 'Pari Agarwal', 'Ayaan Khanna', 'Navya Reddy', 'Atharv Mishra', 'Riya Bhat',
  'Shaurya Jain', 'Tara Hegde', 'Krish Shetty', 'Meera Dutta', 'Rudra Pandey', 'Siya Gupta', 'Arjun Rana', 'Zara Qureshi', 'Om Prakash', 'Ira Banerjee',
  'Yash Chawla', 'Avni Mehra', 'Neel Sharma', 'Kavya Rao', 'Laksh Tiwari', 'Mahi Dixit', 'Parth Sinha', 'Sara Fernandes', 'Veer Ahuja', 'Nisha Pillai',
  'Rohan Das', 'Tanvi Ghosh', 'Aryan Bhatt', 'Esha Naidu', 'Kunal Arora', 'Lavanya Shah', 'Manav Kohli', 'Nikita Sethi', 'Pranav Goel', 'Rhea Kaul',
  'Samar Batra', 'Trisha Mathur', 'Uday Chopra', 'Vanya Bedi',
];
const DESERT_NAMES = ['ليلى الحسن', 'عمر الشامسي', 'نورة المهيري', 'خالد الكتبي', 'مريم السويدي', 'يوسف النعيمي'];

export async function seedEventSamples(client: pg.Client, country: 'IN' | 'AE', people: { owner: Person; marketer: Person }): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('events.events') AS found`);
  if (!tables[0].found) return;
  const c = country === 'IN' ? 'a' : 'b';
  if ((await client.query('SELECT 1 FROM events.events WHERE id = $1', [c === 'a' ? SEED_EVENTS.diwali : SEED_EVENTS.desert])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const brandName = c === 'a' ? 'Lotus Home' : 'Desert Bloom';
  const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [brandName, tenantId])).rows[0]?.id;
  if (!brand) return;
  const campaign = (await client.query<{ id: string }>(`SELECT id FROM campaigns.campaigns WHERE id = $1`, [c === 'a' ? DIWALI_CAMPAIGN : RAMADAN_CAMPAIGN])).rows[0]?.id ?? null;
  const notice = (await client.query<{ id: string }>(`SELECT id FROM notices.versions WHERE tenant_id = $1 AND status = 'published' ORDER BY effective_from DESC LIMIT 1`, [tenantId])).rows[0]?.id ?? null;
  const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now.getTime();
  // Whole hours from now, so times look like real event times.
  const hour = 3_600_000;
  const at = (days: number, hours = 0) => new Date(Math.floor((now + days * 86_400_000) / hour) * hour + hours * hour);
  // A wall-clock time on a later day in the event's zone (offset in minutes: India +330, UAE +240).
  const localAt = (days: number, hh: number, offset: number) => {
    const day = new Date(now + days * 86_400_000 + offset * 60_000);
    return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hh, 0) - offset * 60_000);
  };
  // The API's secret: the seeded tickets then scan like real ones. Without it they never match a scan.
  const secret = process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32 ? process.env.BETTER_AUTH_SECRET : randomBytes(32).toString('hex');
  const zone = country === 'IN' ? 'Asia/Kolkata' : 'Asia/Dubai';

  const addEvent = async (eventId: string, values: { name: string; type: string; title: Record<string, string>; description: Record<string, string>; languages: string[]; defaultLanguage: string; starts: Date; ends: Date; venueName: string | null; venueAddress: string | null; joinUrl: string | null; capacity: number | null; consents: string[]; campaign: string | null }) => {
    await client.query(
      `INSERT INTO events.events (id, brand_id, campaign_id, public_key, name, type, status, languages, default_language, title, description, starts_at, ends_at, time_zone, venue_name, venue_address, join_url,
          capacity, waitlist, consents, ask_phone, published_at, sample, created_by, created_by_name, updated_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'published', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, true, $18, true, now() - interval '10 days', true, $19, $20, $19, now() - interval '12 days', now() - interval '10 days')`,
      [eventId, brand, values.campaign, `ev_sample${eventId.slice(-12)}${c}x`, values.name, values.type, values.languages, values.defaultLanguage, JSON.stringify(values.title), JSON.stringify(values.description), values.starts, values.ends, zone, values.venueName, values.venueAddress, values.joinUrl, values.capacity, values.consents, people.marketer.id, people.marketer.name],
    );
  };

  let guest = 0;
  const addGuest = async (eventId: string, name: string, status: 'confirmed' | 'waitlisted', mode: 'in_person' | 'online', language: string, extra: { checkedInHoursAgo?: number; walkIn?: boolean; registeredDaysAgo: number }) => {
    guest += 1;
    const contactId = id(c, 5, guest);
    const registrationId = id(c, 6, guest);
    const [first, ...rest] = name.split(' ');
    const email = `guest${String(guest).padStart(2, '0')}@${c === 'a' ? 'lotus' : 'desert'}-guests.example`;
    const registered = new Date(now - extra.registeredDaysAgo * 86_400_000);
    await client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, language, country, source, brand_ids, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'event', ARRAY[$8::uuid], true, $9, $9) ON CONFLICT (id) DO NOTHING`,
      [contactId, first, rest.join(' ') || null, name, email, language, country, brand, registered],
    );
    const consents = guest % 3 === 0 ? [] : [{ purpose: 'email', wording: `Yes, ${brandName} may send me offers and news by email. I can withdraw this consent at any time.`, noticeVersionId: notice }];
    if (consents.length) {
      await client.query(
        `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, notice_version_id, language, proof, sample) VALUES ($1, 'email', 'given', 'form', $2, $3, $4, $5, true)`,
        [contactId, registered, notice, language, `Event registration (sample) — "${consents[0]!.wording}"`],
      );
    }
    const checkedIn = extra.checkedInHoursAgo !== undefined ? new Date(now - extra.checkedInHoursAgo * hour) : null;
    await client.query(
      `INSERT INTO events.registrations (id, event_id, brand_id, contact_id, status, attend_mode, source, language, display_name, email, consents, ticket_hash, waitlisted_at, confirmed_at,
          checked_in_at, checked_in_by, checked_in_by_name, checked_in_device, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, true, $19, $19)`,
      [
        registrationId,
        eventId,
        brand,
        contactId,
        status,
        mode,
        extra.walkIn ? 'walk_in' : 'form',
        language,
        name,
        email,
        JSON.stringify(consents),
        ticketHash(ticketCode(secret, tenantId, registrationId, 1)),
        status === 'waitlisted' ? registered : null,
        status === 'confirmed' ? registered : null,
        checkedIn,
        checkedIn ? people.marketer.id : null,
        checkedIn ? people.marketer.name : null,
        checkedIn ? (extra.walkIn ? 'walk-in' : 'Door phone') : null,
        registered,
      ],
    );
    await client.query(
      `INSERT INTO contacts.events (contact_id, type, occurred_at, source, summary) VALUES ($1, 'event_registered', $2, 'event', $3)`,
      [contactId, registered, JSON.stringify({ event: eventId === SEED_EVENTS.desert ? 'Ramadan design evening' : 'sample event', eventId, brandId: brand, status, mode })],
    );
  };

  if (c === 'a') {
    await addEvent(SEED_EVENTS.diwali, {
      name: 'Diwali showroom evening',
      type: 'in_person',
      title: { en: 'Diwali showroom evening', hi: 'दिवाली शोरूम शाम' },
      description: {
        en: 'An evening of lights at our Bandra showroom: the new Diwali collection, styling tips from our designers and sweets. Bring a friend (register them too).',
        hi: 'हमारे बांद्रा शोरूम में रोशनी की एक शाम: नया दिवाली कलेक्शन, हमारे डिज़ाइनरों से सजावट के सुझाव और मिठाइयाँ।',
      },
      languages: ['en', 'hi'],
      defaultLanguage: 'en',
      starts: localAt(3, 18, 330),
      ends: localAt(3, 21, 330),
      venueName: 'Lotus Home showroom, Bandra',
      venueAddress: '14 Hill Road, Bandra West, Mumbai 400050',
      joinUrl: null,
      capacity: 30,
      consents: ['email', 'whatsapp'],
      campaign,
    });
    for (let i = 0; i < 30; i += 1) await addGuest(SEED_EVENTS.diwali, LOTUS_NAMES[i]!, 'confirmed', 'in_person', i % 4 === 0 ? 'hi' : 'en', { registeredDaysAgo: 9 - (i % 9) });
    for (let i = 30; i < 33; i += 1) await addGuest(SEED_EVENTS.diwali, LOTUS_NAMES[i]!, 'waitlisted', 'in_person', 'en', { registeredDaysAgo: 1 - (i - 30) * 0.2 });
    await client.query(`INSERT INTO events.staff (event_id, user_id, added_by) VALUES ($1, $2, $3)`, [SEED_EVENTS.diwali, people.marketer.id, people.owner.id]);

    await addEvent(SEED_EVENTS.webinar, {
      name: 'Webinar: small spaces',
      type: 'online',
      title: { en: 'Webinar: making the most of small spaces', hi: 'वेबिनार: छोटी जगहों का बेहतर इस्तेमाल' },
      description: { en: 'A 45-minute live session with our lead designer on storage, light and colour for small homes, with time for your questions.', hi: 'छोटे घरों के लिए स्टोरेज, रोशनी और रंग पर हमारे मुख्य डिज़ाइनर के साथ 45 मिनट का लाइव सत्र।' },
      languages: ['en', 'hi'],
      defaultLanguage: 'en',
      starts: localAt(14, 17, 330),
      ends: localAt(14, 18, 330),
      venueName: null,
      venueAddress: null,
      joinUrl: 'https://meet.lotus-home.example/small-spaces',
      capacity: 500,
      consents: ['email'],
      campaign: null,
    });
    for (let i = 33; i < 41; i += 1) await addGuest(SEED_EVENTS.webinar, LOTUS_NAMES[i]!, 'confirmed', 'online', 'en', { registeredDaysAgo: 3 });

    await addEvent(SEED_EVENTS.designDay, {
      name: 'Small spaces design day',
      type: 'hybrid',
      title: { en: 'Small spaces design day', hi: 'छोटी जगहों का डिज़ाइन दिवस' },
      description: { en: 'Book a 20-minute session with a designer at the showroom, or join the talks online.', hi: 'शोरूम में डिज़ाइनर के साथ 20 मिनट का सत्र बुक करें, या बातचीत में ऑनलाइन जुड़ें।' },
      languages: ['en', 'hi'],
      defaultLanguage: 'en',
      starts: at(0, -1),
      ends: at(0, 4),
      venueName: 'Lotus Home showroom, Bandra',
      venueAddress: '14 Hill Road, Bandra West, Mumbai 400050',
      joinUrl: 'https://meet.lotus-home.example/design-day',
      capacity: 20,
      consents: ['email'],
      campaign: null,
    });
    for (let i = 41; i < 53; i += 1) {
      const n = i - 41;
      await addGuest(SEED_EVENTS.designDay, LOTUS_NAMES[i]!, 'confirmed', 'in_person', 'en', { registeredDaysAgo: 5, ...(n < 5 ? { checkedInHoursAgo: 0.9 - n * 0.15 } : {}) });
    }
    await addGuest(SEED_EVENTS.designDay, LOTUS_NAMES[53]!, 'confirmed', 'in_person', 'en', { registeredDaysAgo: 0, walkIn: true, checkedInHoursAgo: 0.2 });
    for (const name of ['Farah Siddiqui', 'Gaurav Menon', 'Hema Pillai', 'Imran Shaikh', 'Jaya Raman']) await addGuest(SEED_EVENTS.designDay, name, 'confirmed', 'online', 'en', { registeredDaysAgo: 2 });
    await client.query(`INSERT INTO events.staff (event_id, user_id, added_by) VALUES ($1, $2, $3)`, [SEED_EVENTS.designDay, people.marketer.id, people.owner.id]);

    // ---- M14-02: tickets, a promo code, paid orders (one refunded) ----
    const { rows: hasTickets } = await client.query(`SELECT to_regclass('events.ticket_types') AS found`);
    if (!hasTickets[0].found) return;
    const pack = JSON.parse(readFileSync(new URL('../src/modules/country-packs/packs/in.json', import.meta.url), 'utf8')) as { tax: { label: string; eventTickets?: { rate: string } } };
    const rate = pack.tax.eventTickets?.rate ?? null;
    await client.query(
      `INSERT INTO events.ticket_types (id, event_id, name, description, kind, price, currency, capacity, position, sample, created_by, created_at, updated_at) VALUES
         ($1, $3, '{"en": "VIP preview", "hi": "वीआईपी प्रीव्यू"}', '{"en": "Early entry at 5 pm, a styling session with a designer and a Diwali hamper.", "hi": "शाम 5 बजे जल्दी प्रवेश, डिज़ाइनर के साथ सजावट सत्र और दिवाली हैम्पर।"}', 'paid', 1499, 'INR', 10, 0, true, $4, now() - interval '10 days', now() - interval '10 days'),
         ($2, $3, '{"en": "Showroom entry", "hi": "शोरूम प्रवेश"}', '{"en": "Entry from 6 pm.", "hi": "शाम 6 बजे से प्रवेश।"}', 'free', 0, 'INR', NULL, 1, true, $4, now() - interval '10 days', now() - interval '10 days')`,
      [SEED_EVENTS.vipTicket, SEED_EVENTS.freeTicket, SEED_EVENTS.diwali, people.marketer.id],
    );
    await client.query(
      `INSERT INTO events.promo_codes (id, event_id, code, kind, value, ticket_type_ids, max_uses, active, created_by, created_at, updated_at) VALUES ($1, $2, 'DIWALI10', 'percent', 10, ARRAY[$3::uuid], 20, true, $4, now() - interval '10 days', now() - interval '10 days')`,
      [SEED_EVENTS.promo, SEED_EVENTS.diwali, SEED_EVENTS.vipTicket, people.marketer.id],
    );
    await client.query(`INSERT INTO events.payment_settings (tax_registration, address, updated_by) VALUES ('27AAACL1234F1Z5', '14 Hill Road, Bandra West, Mumbai 400050', $1) ON CONFLICT (tenant_id) DO NOTHING`, [people.owner.id]);
    await client.query(`UPDATE events.registrations SET ticket_type_id = $2 WHERE event_id = $1`, [SEED_EVENTS.diwali, SEED_EVENTS.freeTicket]);
    const year = new Date(now).getUTCFullYear();
    const taxIn = (totalPaise: bigint) => (rate === null ? null : (totalPaise * BigInt(Math.round(Number(rate) * 1000)) * 2n + (100_000n + BigInt(Math.round(Number(rate) * 1000)))) / (2n * (100_000n + BigInt(Math.round(Number(rate) * 1000)))));
    const paise = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
    let receipt = 0;
    const addOrder = async (registrationId: string, contactId: string, promo: boolean, daysAgo: number, refunded: boolean) => {
      receipt += 1;
      const list = 149_900n;
      const discount = promo ? 14_990n : 0n;
      const total = list - discount;
      const tax = taxIn(total);
      const paidAt = new Date(now - daysAgo * 86_400_000);
      const order = await client.query<{ id: string }>(
        `INSERT INTO events.orders (number, event_id, registration_id, ticket_type_id, promo_code_id, provider, provider_ref, status, currency, list_price, discount, total, tax_label, tax_rate, tax_amount, refunded, expires_at, paid_at, receipt_sent_at, sample, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'mock_gateway', $6, $7, 'INR', $8, $9, $10, $11, $12, $13, $14, $15, $16, $16, true, $15, $16) RETURNING id`,
        [`R-${year}-${String(receipt).padStart(6, '0')}`, SEED_EVENTS.diwali, registrationId, SEED_EVENTS.vipTicket, promo ? SEED_EVENTS.promo : null, `sample-checkout-${receipt}`, refunded ? 'refunded' : 'paid', paise(list), paise(discount), paise(total), rate ? pack.tax.label : null, rate, tax === null ? null : paise(tax), refunded ? paise(total) : '0', new Date(paidAt.getTime() - 5 * 60_000), paidAt],
      );
      await client.query(`UPDATE events.registrations SET ticket_type_id = $2, promo_code_id = $3 WHERE id = $1`, [registrationId, SEED_EVENTS.vipTicket, promo ? SEED_EVENTS.promo : null]);
      await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, source, summary) VALUES ($1, 'purchase', $2, 'event', $3)`, [contactId, paidAt, JSON.stringify({ event: 'Diwali showroom evening', eventId: SEED_EVENTS.diwali, brandId: brand, amount: paise(total), currency: 'INR', ticket: 'VIP preview' })]);
      if (refunded) {
        await client.query(
          `INSERT INTO events.refunds (order_id, amount, reason, status, provider_ref, ticket_cancelled, created_by, created_by_name, sample, created_at) VALUES ($1, $2, 'Cannot come any more (family function)', 'succeeded', 'rf_mock_sample', true, $3, $4, true, $5)`,
          [order.rows[0]!.id, paise(total), people.owner.id, people.owner.name, new Date(paidAt.getTime() + 86_400_000)],
        );
        await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'refund', confirmed_at = confirmed_at WHERE id = $1`, [registrationId, new Date(paidAt.getTime() + 86_400_000)]);
      }
    };
    // Six VIP guests (the first six registrations; the last two used DIWALI10).
    for (let n = 1; n <= 6; n += 1) await addOrder(id(c, 6, n), id(c, 5, n), n >= 5, 9 - ((n - 1) % 9), false);
    // One more VIP guest who paid and was refunded in full (the ticket cancelled; the seat freed).
    await addGuest(SEED_EVENTS.diwali, 'Ritika Sood', 'confirmed', 'in_person', 'en', { registeredDaysAgo: 8 });
    await addOrder(id(c, 6, guest), id(c, 5, guest), false, 8, true);

    // ---- M14-04: an ended webinar, followed up ----
    await addEvent(SEED_EVENTS.pastWebinar, {
      name: 'Webinar: festive lighting',
      type: 'online',
      title: { en: 'Webinar: festive lighting at home', hi: 'वेबिनार: घर में त्योहार की रोशनी' },
      description: { en: 'Our lighting designer on layering warm light for the festive season.', hi: 'त्योहारों के मौसम के लिए गर्म रोशनी की परतों पर हमारे लाइटिंग डिज़ाइनर।' },
      languages: ['en', 'hi'],
      defaultLanguage: 'en',
      starts: localAt(-2, 17, 330),
      ends: localAt(-2, 18, 330),
      venueName: null,
      venueAddress: null,
      joinUrl: 'https://meet.lotus-home.example/festive-lighting',
      capacity: 200,
      consents: ['email'],
      campaign: null,
    });
    const ended = localAt(-2, 18, 330);
    const doneAt = new Date(ended.getTime() + 2 * hour);
    await client.query(`UPDATE events.events SET recording_url = 'https://video.lotus-home.example/festive-lighting', survey_url = 'https://forms.lotus-home.example/festive-lighting-survey', followups_done_at = $2 WHERE id = $1`, [SEED_EVENTS.pastWebinar, doneAt]);
    const webinarGuests: { name: string; attended: boolean }[] = [
      { name: 'Aditi Kaur', attended: true },
      { name: 'Bhavesh Patel', attended: true },
      { name: 'Chitra Sen', attended: true },
      { name: 'Deepak Nanda', attended: false },
      { name: 'Ekta Sharma', attended: false },
      { name: 'Faisal Ahmed', attended: false },
    ];
    const attendees: string[] = [];
    const touched: string[] = [];
    for (const person of webinarGuests) {
      await addGuest(SEED_EVENTS.pastWebinar, person.name, 'confirmed', 'online', 'en', { registeredDaysAgo: 6 });
      const registrationId = id(c, 6, guest);
      const contactId = id(c, 5, guest);
      touched.push(contactId);
      const summary = JSON.stringify({ event: 'Webinar: festive lighting', eventId: SEED_EVENTS.pastWebinar, brandId: brand });
      if (person.attended) {
        attendees.push(contactId);
        await client.query(`UPDATE events.registrations SET checked_in_at = $2, checked_in_by = $3, checked_in_by_name = $4, checked_in_device = 'marked', attended_marked_by = $4 WHERE id = $1`, [registrationId, new Date(ended.getTime() - 50 * 60_000), people.marketer.id, people.marketer.name]);
        await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, source, summary) VALUES ($1, 'event_attended', $2, 'event', $3)`, [contactId, doneAt, summary]);
      } else {
        await client.query(`UPDATE events.registrations SET no_show_at = $2 WHERE id = $1`, [registrationId, doneAt]);
        await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, source, summary) VALUES ($1, 'event_no_show', $2, 'event', $3)`, [contactId, doneAt, summary]);
      }
      await client.query(`INSERT INTO events.messages (registration_id, kind, status, created_at) VALUES ($1, $2, 'sent', $3)`, [registrationId, person.attended ? 'thank_you' : 'missed_you', doneAt]);
    }

    // The live "Webinar thank-you" journey: attended this webinar → a thank-you email (sample enrolments, done).
    const definition = {
      trigger: { kind: 'event_attended', eventId: SEED_EVENTS.pastWebinar },
      entry: { reEntry: 'never' },
      goal: null,
      start: 'thanks',
      nodes: [{ id: 'thanks', type: 'send_email', position: { x: 0, y: 0 }, config: { templateId: 'c0f90000-0000-4000-8000-200000000002' } }],
      edges: [],
    };
    const journeyAt = new Date(ended.getTime() - 3 * 86_400_000);
    await client.query(
      `INSERT INTO journeys.journeys (id, brand_id, name, description, status, latest_version, live_version, trigger_kind, sample, created_by, created_by_name, updated_by_name, created_at, updated_at, activated_at)
       VALUES ($1, $2, 'Webinar thank-you', 'People who came to the festive lighting webinar get a thank-you email.', 'live', 1, 1, 'event_attended', true, $3, $4, $4, $5, $5, $5)`,
      [SEED_EVENTS.thankYouJourney, brand, people.marketer.id, people.marketer.name, journeyAt],
    );
    await client.query('INSERT INTO journeys.versions (journey_id, version, definition, created_by_name, published_at, created_at) VALUES ($1, 1, $2, $3, $4, $4)', [SEED_EVENTS.thankYouJourney, JSON.stringify(definition), people.marketer.name, journeyAt]);
    for (const contactId of attendees) {
      // The outbox row the attended event made (journeys.from_contact_event), marked processed.
      const event = (await client.query<{ id: string }>(`SELECT id FROM journeys.events WHERE contact_id = $1 AND type = 'event_attended' ORDER BY occurred_at DESC LIMIT 1`, [contactId])).rows[0];
      if (event) await client.query(`UPDATE journeys.events SET processed_at = $2 WHERE id = $1`, [event.id, doneAt]);
      const enrolment = await client.query<{ id: string }>(
        `INSERT INTO journeys.enrolments (journey_id, version, contact_id, status, source, event_id, current_node, entered_by_name, entered_at, finished_at, sample) VALUES ($1, 1, $2, 'completed', 'event', $3, NULL, 'Webinar: festive lighting', $4, $5, true) RETURNING id`,
        [SEED_EVENTS.thankYouJourney, contactId, event?.id ?? null, doneAt, new Date(doneAt.getTime() + 60_000)],
      );
      await client.query(`INSERT INTO journeys.trigger_log (journey_id, event_id, contact_id, outcome, enrolment_id, version, at) VALUES ($1, $2, $3, 'enrolled', $4, 1, $5)`, [SEED_EVENTS.thankYouJourney, event?.id ?? null, contactId, enrolment.rows[0]!.id, doneAt]);
      const step = await client.query<{ id: string }>(
        `INSERT INTO journeys.steps (enrolment_id, journey_id, version, node_id, node_type, status, due_at, attempts, claimed_at, finished_at, outcome, detail, next_node, created_at, updated_at)
         VALUES ($1, $2, 1, 'thanks', 'send_email', 'done', $3, 1, $3, $3, 'sent', '{}', NULL, $3, $3) RETURNING id`,
        [enrolment.rows[0]!.id, SEED_EVENTS.thankYouJourney, new Date(doneAt.getTime() + 60_000)],
      );
      await client.query(
        `INSERT INTO journeys.messages (journey_id, enrolment_id, step_id, contact_id, channel, category, marketing, status, template, reasons, sent_at, created_at, updated_at) VALUES ($1, $2, $3, $4, 'email', 'service', false, 'sent', 'Thanks for your enquiry (EN)', '[]', $5, $5, $5)`,
        [SEED_EVENTS.thankYouJourney, enrolment.rows[0]!.id, step.rows[0]!.id, contactId, new Date(doneAt.getTime() + 60_000)],
      );
    }

    // Their scores: the company model's rules (with the event rules) on their activity now.
    const model = (await client.query<{ id: string; rules: ScoringRule[] }>(`SELECT id, rules FROM scoring.models WHERE brand_id IS NULL LIMIT 1`)).rows[0];
    if (model) {
      const facts = await loadFacts(client, touched);
      const moment = new Date(now);
      const activity = await loadActivity(client, touched, moment);
      for (const contactId of touched) {
        const fact = facts.get(contactId);
        if (!fact) continue;
        const result = computeScore(model.rules, fact, activity.get(contactId) ?? [], moment);
        await client.query(`INSERT INTO scoring.history (contact_id, model_id, score_before, score_after, changes, trigger, became_mql, occurred_at) VALUES ($1, $2, 0, $3, $4, 'activity', false, $5)`, [contactId, model.id, result.score, JSON.stringify(changesBetween(model.rules, {}, result.parts)), doneAt]);
        await client.query(`INSERT INTO scoring.scores (contact_id, model_id, score, parts, computed_at, mql_at) VALUES ($1, $2, $3, $4, $5, NULL) ON CONFLICT DO NOTHING`, [contactId, model.id, result.score, JSON.stringify(result.parts), moment]);
      }
    }
    return;
  }

  await addEvent(SEED_EVENTS.desert, {
    name: 'Ramadan design evening',
    type: 'in_person',
    title: { ar: 'أمسية تصميم رمضان', en: 'Ramadan design evening' },
    description: {
      ar: 'أمسية في معرضنا في دبي مع أفكار لتزيين المنزل في رمضان، وتمر وقهوة عربية. التسجيل مجاني والأماكن محدودة.',
      en: 'An evening at our Dubai showroom with ideas for dressing the home for Ramadan, with dates and Arabic coffee. Free; places are limited.',
    },
    languages: ['ar', 'en'],
    defaultLanguage: 'ar',
    starts: localAt(10, 20, 240),
    ends: localAt(10, 23, 240),
    venueName: 'معرض ديزرت بلوم',
    venueAddress: 'Shop 12, Al Wasl Road, Jumeirah 1, Dubai',
    joinUrl: null,
    capacity: 40,
    consents: ['email', 'whatsapp'],
    campaign,
  });
  for (const [i, name] of DESERT_NAMES.entries()) await addGuest(SEED_EVENTS.desert, name, 'confirmed', 'in_person', i === 5 ? 'en' : 'ar', { registeredDaysAgo: 4 - (i % 3) });
  await client.query(`INSERT INTO events.staff (event_id, user_id, added_by) VALUES ($1, $2, $2)`, [SEED_EVENTS.desert, people.owner.id]);
}
