// M01-01, M01-03, M01-04: sample contacts, consent records, timeline events and privacy notices
// (`pnpm db:seed`). Fixed ids: seeding again adds nothing, and nothing a person changed is touched.
// Runs inside the company's tenant setting (seed.ts), so row-level security applies.
import type pg from 'pg';

type Person = { first: string; last: string; city: string; language: 'en' | 'ar' | 'hi'; company?: string };

const LOTUS_PEOPLE: Person[] = [
  { first: 'Aarav', last: 'Sharma', city: 'Mumbai', language: 'en' },
  { first: 'Ananya', last: 'Iyer', city: 'Chennai', language: 'en', company: 'Iyer Interiors' },
  { first: 'Vihaan', last: 'Patel', city: 'Ahmedabad', language: 'hi' },
  { first: 'Diya', last: 'Reddy', city: 'Hyderabad', language: 'en' },
  { first: 'Arjun', last: 'Nair', city: 'Kochi', language: 'en' },
  { first: 'Saanvi', last: 'Gupta', city: 'Delhi', language: 'hi' },
  { first: 'Kabir', last: 'Singh', city: 'Chandigarh', language: 'hi' },
  { first: 'Meera', last: 'Joshi', city: 'Pune', language: 'en', company: 'Joshi & Co' },
  { first: 'Rohan', last: 'Das', city: 'Kolkata', language: 'en' },
  { first: 'Isha', last: 'Kulkarni', city: 'Pune', language: 'en' },
  { first: 'Aditya', last: 'Verma', city: 'Lucknow', language: 'hi' },
  { first: 'Pooja', last: 'Menon', city: 'Bengaluru', language: 'en' },
  { first: 'Rahul', last: 'Chatterjee', city: 'Kolkata', language: 'en' },
  { first: 'Neha', last: 'Agarwal', city: 'Jaipur', language: 'hi' },
  { first: 'Siddharth', last: 'Rao', city: 'Bengaluru', language: 'en', company: 'Rao Builders' },
  { first: 'Kavya', last: 'Pillai', city: 'Thiruvananthapuram', language: 'en' },
  { first: 'Yash', last: 'Malhotra', city: 'Delhi', language: 'hi' },
  { first: 'Tanvi', last: 'Desai', city: 'Surat', language: 'en' },
  { first: 'Nikhil', last: 'Bhatt', city: 'Vadodara', language: 'hi' },
  { first: 'Riya', last: 'Kapoor', city: 'Mumbai', language: 'en' },
  { first: 'Harsh', last: 'Mishra', city: 'Varanasi', language: 'hi' },
  { first: 'Sneha', last: 'Banerjee', city: 'Kolkata', language: 'en' },
  { first: 'Manish', last: 'Yadav', city: 'Patna', language: 'hi' },
  // Possible duplicates: the same person entered twice (name + city), and a phone used as WhatsApp.
  { first: 'Ananya', last: 'Iyer', city: 'Chennai', language: 'en' },
  { first: 'Aarav', last: 'S.', city: 'Mumbai', language: 'en' },
];

const DESERT_PEOPLE: Person[] = [
  { first: 'Fatima', last: 'Al Mansoori', city: 'Dubai', language: 'ar' },
  { first: 'Omar', last: 'Al Hashimi', city: 'Abu Dhabi', language: 'ar' },
  { first: 'Aisha', last: 'Al Nuaimi', city: 'Sharjah', language: 'ar' },
  { first: 'Khalid', last: 'Al Suwaidi', city: 'Dubai', language: 'en', company: 'Suwaidi Holdings' },
  { first: 'Mariam', last: 'Al Ketbi', city: 'Al Ain', language: 'ar' },
  { first: 'Yousef', last: 'Haddad', city: 'Dubai', language: 'en' },
  { first: 'Noura', last: 'Al Falasi', city: 'Dubai', language: 'ar' },
  { first: 'Hamdan', last: 'Al Mazrouei', city: 'Abu Dhabi', language: 'ar' },
  { first: 'Layla', last: 'Khoury', city: 'Dubai', language: 'en' },
  { first: 'Saeed', last: 'Al Dhaheri', city: 'Abu Dhabi', language: 'ar' },
  { first: 'Reem', last: 'Al Shamsi', city: 'Sharjah', language: 'ar' },
  { first: 'Ahmed', last: 'Farouk', city: 'Dubai', language: 'en', company: 'Farouk Trading' },
  { first: 'Sara', last: 'Al Qasimi', city: 'Ras Al Khaimah', language: 'ar' },
  { first: 'Rashid', last: 'Al Muhairi', city: 'Dubai', language: 'ar' },
  { first: 'Hessa', last: 'Al Blooshi', city: 'Ajman', language: 'ar' },
  { first: 'Tariq', last: 'Nasser', city: 'Dubai', language: 'en' },
  { first: 'Maitha', last: 'Al Romaithi', city: 'Abu Dhabi', language: 'ar' },
  { first: 'Ali', last: 'Al Zaabi', city: 'Fujairah', language: 'ar' },
  { first: 'Dana', last: 'Saleh', city: 'Dubai', language: 'en' },
  { first: 'Majid', last: 'Al Owais', city: 'Sharjah', language: 'ar' },
  { first: 'Shamma', last: 'Al Hammadi', city: 'Dubai', language: 'ar' },
  { first: 'Imran', last: 'Siddiqui', city: 'Dubai', language: 'en' },
  { first: 'Latifa', last: 'Al Marri', city: 'Dubai', language: 'ar' },
  { first: 'Fatima', last: 'Al Mansoori', city: 'Dubai', language: 'ar' },
  { first: 'Zayed', last: 'Al Kaabi', city: 'Abu Dhabi', language: 'ar' },
];

const TAGS = ['vip', 'newsletter', 'diwali-2026', 'repeat-buyer', 'store-walk-in', 'webinar'];
const AE_TAGS = ['vip', 'newsletter', 'ramadan-2026', 'repeat-buyer', 'showroom', 'dubai-mall'];
const SOURCES = ['website', 'store', 'import', 'event', 'referral', 'manual'];

const id = (block: string, company: 'a' | 'b', n: number) => `${block}-0000-4000-8000-${company === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const pad = (n: number) => String(n).padStart(2, '0');

/** The sample notices: Lotus (IN) en + hi v1 (older) and v2 (current); Desert Bloom (AE) en + ar v1. */
function noticesOf(country: 'IN' | 'AE') {
  if (country === 'IN') {
    return [
      { key: 1, language: 'en', version: 1, effective: '2026-01-01', title: 'Lotus Retail privacy notice', body: LOTUS_EN_V1 },
      { key: 2, language: 'en', version: 2, effective: '2026-11-01', title: 'Lotus Retail privacy notice', body: LOTUS_EN_V2 },
      { key: 3, language: 'hi', version: 1, effective: '2026-01-01', title: 'लोटस रिटेल गोपनीयता सूचना', body: LOTUS_HI_V1 },
      { key: 4, language: 'hi', version: 2, effective: '2026-11-01', title: 'लोटस रिटेल गोपनीयता सूचना', body: LOTUS_HI_V2 },
    ];
  }
  return [
    { key: 1, language: 'en', version: 1, effective: '2026-06-01', title: 'Desert Bloom privacy notice', body: DESERT_EN },
    { key: 2, language: 'ar', version: 1, effective: '2026-06-01', title: 'إشعار الخصوصية من ديزرت بلوم', body: DESERT_AR },
  ];
}

export async function seedContactSamples(client: pg.Client, country: 'IN' | 'AE', ownerIds: string[]): Promise<void> {
  const c = country === 'IN' ? 'b' : 'a';
  const people = country === 'IN' ? LOTUS_PEOPLE : DESERT_PEOPLE;
  const tags = country === 'IN' ? TAGS : AE_TAGS;
  const currency = country === 'IN' ? 'INR' : 'AED';

  // Notices first: consent records name a version.
  const noticeIds = new Map<string, string>();
  for (const notice of noticesOf(country)) {
    const noticeId = id('d0d00000', c, notice.key);
    noticeIds.set(`${notice.language}-${notice.version}`, noticeId);
    await client.query(
      `INSERT INTO notices.versions (id, language, version, title, body, effective_from, status, published_at, sample)
       VALUES ($1, $2, $3, $4, $5, $6, 'published', $6::date - 3, true) ON CONFLICT (id) DO NOTHING`,
      [noticeId, notice.language, notice.version, notice.title, notice.body, notice.effective],
    );
  }
  // The seed runs as the database admin (row-level security does not apply): name the company.
  const { rows: brands } = await client.query<{ id: string }>(
    `SELECT id FROM tenant.brands WHERE tenant_id = current_setting('app.tenant_id')::uuid ORDER BY created_at, name`,
  );
  if (!brands.length) throw new Error('seed-contacts: the company has no brands');

  for (const [index, person] of people.entries()) {
    const n = index + 1;
    const contactId = id('c0c00000', c, n);
    const duplicateOfFirst = index === people.length - 1 && country === 'IN';
    const local = `${person.first}.${person.last}`.toLowerCase().replace(/[^a-z.]/g, '');
    const email = `${local}${index >= 23 ? n : ''}@example.${country === 'IN' ? 'in' : 'ae'}`;
    const phone = country === 'IN' ? `+9198${String(20000000 + n * 7919).slice(0, 8)}` : `+97150${String(1000000 + n * 7919).slice(0, 7)}`;
    // The last Lotus person uses the first person's phone as WhatsApp (a possible duplicate).
    const firstPhone = country === 'IN' ? `+9198${String(20000000 + 7919).slice(0, 8)}` : '';
    const whatsapp = duplicateOfFirst ? firstPhone : index % 3 === 0 ? phone : null;
    const brandIds = brands.length > 1 ? (index % 4 === 3 ? [brands[1]!.id] : index % 5 === 0 ? brands.map((b) => b.id) : [brands[0]!.id]) : [brands[0]!.id];
    const inserted = await client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, phone, whatsapp, language, city, country,
         company_name, source, owner_id, tags, brand_ids, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, true, now() - ($16 || ' days')::interval, now() - ($16 || ' days')::interval)
       ON CONFLICT (id) DO NOTHING`,
      [
        contactId,
        person.first,
        person.last,
        `${person.first} ${person.last}`,
        email,
        duplicateOfFirst ? null : phone,
        whatsapp,
        person.language,
        person.city,
        country,
        person.company ?? null,
        SOURCES[index % SOURCES.length],
        ownerIds[index % ownerIds.length] ?? null,
        [tags[index % tags.length]!, ...(index % 4 === 0 ? [tags[(index + 2) % tags.length]!] : [])],
        brandIds,
        String(60 - n),
      ],
    );
    if (!inserted.rowCount) continue;

    // Consent: every status, several sources, notice versions old and current.
    const noticeLanguage = country === 'IN' ? (person.language === 'hi' ? 'hi' : 'en') : person.language === 'ar' ? 'ar' : 'en';
    const oldVersion = country === 'IN' && index % 4 === 1;
    const notice = noticeIds.get(`${noticeLanguage}-${oldVersion ? 1 : country === 'IN' ? 2 : 1}`);
    const at = (daysAgo: number, hour = 11) => `now() - interval '${daysAgo} days' + interval '${hour} minutes'`;
    const consent = async (purpose: string, status: string, source: string, daysAgo: number, proof: string | null, withNotice = true) =>
      client.query(
        `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, notice_version_id, language, ip, user_agent, proof, sample)
         VALUES ($1, $2, $3, $4, ${at(daysAgo)}, $5, $6, $7, $8, $9, true)`,
        [
          contactId,
          purpose,
          status,
          source,
          withNotice && status === 'given' ? notice : null,
          noticeLanguage,
          source === 'form' ? (country === 'IN' ? `49.36.${n}.${10 + n}` : `94.200.${n}.${20 + n}`) : null,
          source === 'form' ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1' : null,
          proof,
        ],
      );
    const sourceOf = ['form', 'import', 'form', 'manual', 'form'][index % 5]!;
    const proofOf = (source: string) =>
      source === 'form' ? 'Website sign-up form, consent box ticked' : source === 'import' ? 'Store loyalty sign-up sheet (import)' : 'Asked in the showroom';
    if (index % 7 !== 6) await consent('email', 'given', sourceOf, 50 - n, proofOf(sourceOf));
    if (index % 2 === 0) await consent('whatsapp', 'given', 'form', 45 - n, proofOf('form'));
    if (index % 3 === 0) await consent('sms', 'given', sourceOf, 44 - n, proofOf(sourceOf));
    if (index % 5 === 2) await consent('profiling', 'given', 'form', 40 - n, proofOf('form'));
    if (index % 6 === 4) await consent('calls', 'given', 'manual', 30, 'Asked on a sales call');
    // Withdrawals and objections later on.
    if (index % 6 === 0) await consent('sms', 'withdrawn', 'stop_keyword', 5, 'Replied STOP');
    if (index % 7 === 3) await consent('email', 'withdrawn', 'preference_centre', 3, 'Unsubscribed in the preference centre');
    if (country === 'AE' && index % 8 === 5) await consent('whatsapp', 'objected', 'manual', 2, 'Objected to direct marketing by phone');

    // Timeline (no message bodies).
    const event = async (type: string, daysAgo: number, channel: string | null, summary: Record<string, unknown>, amount?: string) =>
      client.query(
        `INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source, amount, currency)
         VALUES ($1, $2, ${at(daysAgo, 30)}, $3, $4, $5, $6, $7)`,
        [contactId, type, channel, JSON.stringify(summary), type === 'purchase' ? 'store' : 'website', amount ?? null, amount ? currency : null],
      );
    await event('page_visit', 40 - (n % 10), 'web', { page: country === 'IN' ? '/diwali-offers' : '/ramadan-collection' });
    if (index % 2 === 0) await event('form_submitted', 38 - (n % 10), 'web', { form: country === 'IN' ? 'Newsletter sign-up' : 'Showroom visit request' });
    if (index % 3 !== 2) await event('message_sent', 20 - (n % 10), 'email', { subject: country === 'IN' ? 'Your Diwali offers: up to 30% off' : 'Ramadan Kareem: new collection' });
    if (index % 3 === 0) await event('message_opened', 19 - (n % 10), 'email', { subject: country === 'IN' ? 'Your Diwali offers: up to 30% off' : 'Ramadan Kareem: new collection' });
    if (index % 4 !== 1) {
      const amount = country === 'IN' ? `${(1499 + n * 350).toFixed(2)}` : `${(249 + n * 45).toFixed(2)}`;
      await event('purchase', 10 - (n % 8), null, { order: `${country === 'IN' ? 'LR' : 'DB'}-${2026}${pad(n)}` }, amount);
    }
  }
  await checkContactBrands(client);
}

/** Seed self-check (M01 system test MF-1): fails loudly when any contact names another company's brand. */
export async function checkContactBrands(client: pg.Client): Promise<void> {
  const { rows } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM contacts.contacts c
      WHERE EXISTS (SELECT 1 FROM unnest(c.brand_ids) AS b JOIN tenant.brands tb ON tb.id = b WHERE tb.tenant_id <> c.tenant_id)
         OR EXISTS (SELECT 1 FROM unnest(c.brand_ids) AS b WHERE NOT EXISTS (SELECT 1 FROM tenant.brands tb WHERE tb.id = b))`,
  );
  if (rows[0]!.n > 0) throw new Error(`Seed check failed: ${rows[0]!.n} contacts carry a brand of another company`);
}

const LOTUS_EN_V1 = `Lotus Retail Pvt Ltd ("we") collects your name, email address and phone number when you sign up in our stores or on our website.

What we use it for
- Sending you offers by email, WhatsApp or SMS, only for the purposes you agree to.

Your rights
- You can withdraw your consent at any time, as easily as you gave it: use the link in any message, reply STOP, or write to privacy@lotusretail.example.

Contact: Grievance Officer, Lotus Retail Pvt Ltd, Mumbai.`;

const LOTUS_EN_V2 = `Lotus Retail Pvt Ltd ("we") is the Data Fiduciary for the personal data described here (Digital Personal Data Protection Act, 2023).

1. What we collect
- Your name, email address, mobile number and WhatsApp number, your city and the language you prefer.
- What you buy from us and which of our messages you open.

2. Why we use it (each purpose needs your separate consent)
- Email offers and newsletters.
- WhatsApp offers.
- SMS offers.
- Calls about offers.
- Understanding what you like, to make our offers more relevant (profiling).

3. Your rights
- Withdraw any consent at any time, as easily as you gave it: use the link in any message, reply STOP, or write to us.
- Ask to see, correct or erase your data, and nominate someone to act for you.
- Complain to the Data Protection Board of India if we do not resolve your grievance.

4. Contact
Grievance Officer, Lotus Retail Pvt Ltd, Mumbai · privacy@lotusretail.example`;

const LOTUS_HI_V1 = `लोटस रिटेल प्रा. लि. ("हम") आपका नाम, ईमेल पता और फ़ोन नंबर लेता है जब आप हमारे स्टोर या वेबसाइट पर साइन अप करते हैं।

हम इसका उपयोग किसलिए करते हैं
- आपको ईमेल, WhatsApp या SMS से ऑफ़र भेजने के लिए, केवल उन्हीं उद्देश्यों के लिए जिनकी आप सहमति देते हैं।

आपके अधिकार
- आप अपनी सहमति कभी भी उतनी ही आसानी से वापस ले सकते हैं जितनी आसानी से दी थी।

संपर्क: शिकायत अधिकारी, लोटस रिटेल प्रा. लि., मुंबई।`;

const LOTUS_HI_V2 = `लोटस रिटेल प्रा. लि. ("हम") यहाँ बताए गए व्यक्तिगत डेटा के डेटा फ़िड्यूशियरी हैं (डिजिटल व्यक्तिगत डेटा संरक्षण अधिनियम, 2023)।

1. हम क्या लेते हैं
- आपका नाम, ईमेल पता, मोबाइल और WhatsApp नंबर, आपका शहर और आपकी पसंद की भाषा।
- आप हमसे क्या ख़रीदते हैं और हमारे कौन-से संदेश खोलते हैं।

2. हम इसका उपयोग क्यों करते हैं (हर उद्देश्य के लिए आपकी अलग सहमति)
- ईमेल से ऑफ़र और न्यूज़लेटर।
- WhatsApp से ऑफ़र।
- SMS से ऑफ़र।
- ऑफ़र के बारे में कॉल।
- आपकी पसंद समझना, ताकि ऑफ़र आपके काम के हों (प्रोफ़ाइलिंग)।

3. आपके अधिकार
- कोई भी सहमति कभी भी उतनी ही आसानी से वापस लें जितनी आसानी से दी थी: किसी भी संदेश का लिंक इस्तेमाल करें, STOP लिखकर भेजें, या हमें लिखें।
- अपना डेटा देखने, सुधारने या मिटाने को कहें, और अपनी ओर से किसी को नामित करें।
- शिकायत का समाधान न हो तो भारतीय डेटा संरक्षण बोर्ड से शिकायत करें।

4. संपर्क
शिकायत अधिकारी, लोटस रिटेल प्रा. लि., मुंबई · privacy@lotusretail.example`;

const DESERT_EN = `Desert Bloom Trading LLC ("we") processes your personal data under the UAE Personal Data Protection Law (Federal Decree-Law No. 45 of 2021).

1. What we collect: your name, email address, mobile and WhatsApp numbers, city and preferred language, and what you buy from us.

2. Why: to send you offers by email, WhatsApp, SMS or calls, only for the purposes you consent to, and to understand what you like (profiling) if you agree.

3. Your rights: you may withdraw consent or object to direct marketing at any time, and ask to see, correct or erase your data.

4. Contact: privacy@desertbloom.example · Dubai, UAE.`;

const DESERT_AR = `تعالج شركة ديزرت بلوم للتجارة ذ.م.م ("نحن") بياناتك الشخصية وفق قانون حماية البيانات الشخصية في الإمارات (المرسوم بقانون اتحادي رقم 45 لسنة 2021).

1. ما نجمعه: اسمك وبريدك الإلكتروني ورقمَي هاتفك المحمول وواتساب ومدينتك ولغتك المفضّلة، وما تشتريه منّا.

2. لماذا: لنرسل إليك العروض عبر البريد الإلكتروني أو واتساب أو الرسائل النصية أو المكالمات، فقط للأغراض التي توافق عليها، ولنفهم ما تفضّله (التنميط) إن وافقت.

3. حقوقك: يمكنك سحب موافقتك أو الاعتراض على التسويق المباشر في أي وقت، وطلب الاطلاع على بياناتك أو تصحيحها أو محوها.

4. للتواصل: privacy@desertbloom.example · دبي، الإمارات.`;
