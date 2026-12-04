// M14-01, M14-03 (`pnpm db:seed`): sample events with registrations and check-ins.
// - Lotus Home (India): "Diwali showroom evening" in person in 3 days (capacity 30: full, 3
//   on the waitlist, Arjun Mehta on the check-in staff), "Webinar: small spaces" online in 14 days
//   (8 registered, join link), and "Small spaces design day" hybrid happening now (12 in person with
//   6 checked in and one walk-in, 5 online; Arjun on staff).
// - Desert Bloom (UAE): "أمسية تصميم رمضان" in person in 10 days, Arabic first (6 registered).
// Guests are sample contacts at *.example addresses with email consent from the event form. The
// ticket hashes use BETTER_AUTH_SECRET (as the API does), so seeded tickets scan in the check-in app.
// Fixed ids; seeding again adds nothing.
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { ticketCode, ticketHash } from '../src/modules/events/ticket-code.ts';

const id = (c: 'a' | 'b', kind: number, n: number) => `e7e00000-0000-4000-8000-${c === 'a' ? '1' : '2'}${kind}${String(n).padStart(10, '0')}`;
export const SEED_EVENTS = {
  diwali: id('a', 1, 1),
  webinar: id('a', 1, 2),
  designDay: id('a', 1, 3),
  desert: id('b', 1, 1),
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
