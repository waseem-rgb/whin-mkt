// M08-01, M08-04: sample forms, their answers and lead scoring (`pnpm db:seed`).
// - Lotus Retail (IN): Lotus Home's "Diwali gift enquiry" form (published, English + Hindi, consent
//   boxes for email and WhatsApp confirmed by email) with four answers from new people (UTM tags from
//   Google, Meta, Instagram and none; the Diwali offer campaign matched by its UTM campaign), two
//   confirmed, one waiting for its confirmation, one without consent; a few spam and duplicate counts.
//   Two won and two lost built-in leads (for "Suggest weights").
// - Desert Bloom (AE): an Arabic + English "Showroom visit request" form (published) with one answer.
// - Each company: a scoring model (fit + behaviour rules, MQL at 50). Scores and their history are
//   worked out with the same rules as the API at three moments (10 and 3 days ago, and now, from
//   the database's clock), so a few contacts show a history and one crosses the MQL threshold.
// Fixed ids; seeding again adds nothing. Fake numbers and .example addresses only.
import type pg from 'pg';
import type { FormDefinition } from '../src/modules/leads/form-rules.ts';
import { changesBetween, computeScore, type ScoringRule } from '../src/modules/leads/scoring-rules.ts';
import { loadActivity, loadFacts } from '../src/modules/leads/scoring-data.ts';

const id = (company: 'a' | 'b', n: number) => `c0f80000-0000-4000-8000-${company === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
export const SEED_LEADS = {
  lotusForm: id('b', 1),
  lotusFormKey: 'fm_lotushome_diwali_0001',
  desertForm: id('a', 1),
  desertFormKey: 'fm_desertbloom_visit_001',
  lotusModel: id('b', 2),
  desertModel: id('a', 2),
  /** The new people who answered the Diwali form (Priya crosses the MQL threshold). */
  priya: id('b', 11),
  rahul: id('b', 12),
  anjali: id('b', 13),
  vikram: id('b', 14),
  salma: id('a', 11),
};

const WORDS_IN = {
  en: 'Yes, Lotus Home may use my contact details to send me offers and news by {channel}, as described in the privacy notice. I can withdraw this consent at any time, as easily as I gave it.',
  channel: { email: 'email', whatsapp: 'WhatsApp' } as Record<string, string>,
};

export async function seedLeadSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string; name: string }): Promise<void> {
  const c = country === 'IN' ? 'b' : 'a';
  const formId = country === 'IN' ? SEED_LEADS.lotusForm : SEED_LEADS.desertForm;
  if ((await client.query('SELECT 1 FROM forms.forms WHERE id = $1', [formId])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const brandName = country === 'IN' ? 'Lotus Home' : 'Desert Bloom';
  const brandId = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [brandName, tenantId])).rows[0]?.id;
  if (!brandId) return;
  const dbNow = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const daysAgo = (days: number, minutes = 0) => new Date(dbNow.getTime() - days * 86_400_000 + minutes * 60_000);

  // ---- The form ----
  const definition: FormDefinition =
    country === 'IN'
      ? {
          languages: ['en', 'hi'],
          defaultLanguage: 'en',
          submitLabel: { en: 'Send my enquiry', hi: 'पूछताछ भेजें' },
          spam: { minSeconds: 3, challenge: 'none', captcha: 'none' },
          doubleOptIn: true,
          title: { en: 'Diwali gift enquiry', hi: 'दिवाली उपहार पूछताछ' },
          intro: { en: 'Tell us what you are looking for and we will suggest gifts within your budget.', hi: 'बताइए आप क्या ढूँढ रहे हैं, हम आपके बजट में उपहार सुझाएँगे।' },
          fields: [
            { key: 'name', type: 'text', label: { en: 'Your name', hi: 'आपका नाम' }, required: true, maps: 'name', maxLength: 120 },
            { key: 'email', type: 'email', label: { en: 'Email', hi: 'ईमेल' }, required: true, maps: 'email' },
            { key: 'mobile', type: 'phone', label: { en: 'Mobile number', hi: 'मोबाइल नंबर' }, required: false, maps: 'phone', defaultCountry: 'IN' },
            {
              key: 'budget',
              type: 'select',
              label: { en: 'Gift budget', hi: 'उपहार का बजट' },
              required: true,
              options: [
                { value: 'under-5000', label: { en: 'Under ₹5,000', hi: '₹5,000 से कम' } },
                { value: '5000-20000', label: { en: '₹5,000 – ₹20,000', hi: '₹5,000 – ₹20,000' } },
                { value: 'over-20000', label: { en: 'Above ₹20,000', hi: '₹20,000 से ज़्यादा' } },
              ],
            },
            { key: 'occasion', type: 'hidden', label: {}, required: false, value: 'diwali-2026' },
            { key: 'message', type: 'textarea', label: { en: 'Anything else?', hi: 'कुछ और?' }, required: false, maxLength: 1000 },
          ],
          consents: ['email', 'whatsapp'],
          thankYou: { kind: 'message', message: { en: 'Thank you! Our gift team will reach out within a day.', hi: 'धन्यवाद! हमारी उपहार टीम एक दिन में आपसे संपर्क करेगी।' } },
        }
      : {
          languages: ['ar', 'en'],
          defaultLanguage: 'ar',
          submitLabel: { ar: 'إرسال الطلب', en: 'Send request' },
          spam: { minSeconds: 3, challenge: 'proof_of_work', captcha: 'none' },
          doubleOptIn: true,
          title: { ar: 'طلب زيارة المعرض', en: 'Showroom visit request' },
          intro: { ar: 'احجز زيارة خاصة لمعرضنا في دبي.', en: 'Book a private visit to our Dubai showroom.' },
          fields: [
            { key: 'name', type: 'text', label: { ar: 'الاسم', en: 'Name' }, required: true, maps: 'name', maxLength: 120 },
            { key: 'email', type: 'email', label: { ar: 'البريد الإلكتروني', en: 'Email' }, required: true, maps: 'email' },
            { key: 'mobile', type: 'phone', label: { ar: 'رقم الجوال', en: 'Mobile number' }, required: true, maps: 'whatsapp', defaultCountry: 'AE' },
            { key: 'visit_date', type: 'date', label: { ar: 'تاريخ الزيارة المفضل', en: 'Preferred visit date' }, required: false },
          ],
          consents: ['email', 'whatsapp'],
          thankYou: { kind: 'message', message: { ar: 'شكرًا لك! سنتصل بك لتأكيد موعد الزيارة.', en: 'Thank you! We will call you to confirm your visit.' } },
        };
  const campaign = (await client.query<{ id: string }>(`SELECT id FROM campaigns.campaigns WHERE name = 'Diwali offer' AND tenant_id = $1`, [tenantId])).rows[0]?.id ?? null;
  await client.query(
    `INSERT INTO forms.forms (id, brand_id, name, public_key, status, draft, draft_changed, published_version, campaign_id, sample, created_by, created_by_name, updated_by, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'live', $5, false, 1, $6, true, $7, $8, $7, $9, $9)`,
    [formId, brandId, country === 'IN' ? 'Diwali gift enquiry' : 'Showroom visit request', country === 'IN' ? SEED_LEADS.lotusFormKey : SEED_LEADS.desertFormKey, JSON.stringify(definition), country === 'IN' ? campaign : null, owner.id, owner.name, daysAgo(20)],
  );
  await client.query(`INSERT INTO forms.versions (form_id, version, definition, published_at, published_by, published_by_name) VALUES ($1, 1, $2, $3, $4, $5)`, [formId, JSON.stringify(definition), daysAgo(20), owner.id, owner.name]);

  // ---- Answers (new people) ----
  const notice = (await client.query<{ id: string }>(`SELECT id FROM notices.versions WHERE tenant_id = $1 AND language = $2 AND status = 'published' ORDER BY version DESC LIMIT 1`, [tenantId, country === 'IN' ? 'en' : 'ar'])).rows[0]?.id ?? null;
  type Answerer = { contact: string; name: string; email: string; phone: string; daysAgo: number; utm: Record<string, string>; consents: string[]; consentStatus: 'confirmed' | 'pending' | 'none'; budget?: string; language: 'en' | 'hi' | 'ar' };
  const people: Answerer[] =
    country === 'IN'
      ? [
          { contact: SEED_LEADS.priya, name: 'Priya Shah', email: 'priya.shah@example.in', phone: '+919876500011', daysAgo: 6, utm: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'diwali-offer', utm_term: 'diwali gifts' }, consents: ['email', 'whatsapp'], consentStatus: 'confirmed', budget: 'over-20000', language: 'en' },
          { contact: SEED_LEADS.rahul, name: 'Rahul Mehta', email: 'rahul.mehta@example.in', phone: '+919876500012', daysAgo: 2, utm: { utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'diwali-offer', utm_content: 'meta-ads-diwali-decor' }, consents: ['email'], consentStatus: 'confirmed', budget: '5000-20000', language: 'en' },
          { contact: SEED_LEADS.anjali, name: 'Anjali Rao', email: 'anjali.rao@example.in', phone: '+919876500013', daysAgo: 1, utm: { utm_source: 'instagram', utm_medium: 'social', utm_campaign: 'diwali-lights' }, consents: ['email', 'whatsapp'], consentStatus: 'pending', budget: 'under-5000', language: 'hi' },
          { contact: SEED_LEADS.vikram, name: 'Vikram Joshi', email: 'vikram.joshi@example.in', phone: '+919876500014', daysAgo: 10, utm: {}, consents: [], consentStatus: 'none', budget: '5000-20000', language: 'en' },
        ]
      : [{ contact: SEED_LEADS.salma, name: 'سلمى الحمادي', email: 'salma.hammadi@example.ae', phone: '+971501230011', daysAgo: 3, utm: { utm_source: 'instagram', utm_medium: 'social', utm_campaign: 'showroom-visit' }, consents: ['email'], consentStatus: 'confirmed', language: 'ar' }];
  for (const [index, person] of people.entries()) {
    const at = daysAgo(person.daysAgo, 37);
    const [first, ...rest] = person.name.split(' ');
    // Priya told the gift team where she works (a fit rule): she becomes the sample MQL.
    const isPriya = person.contact === SEED_LEADS.priya;
    await client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, phone, whatsapp, language, city, country, company_name, source, brand_ids, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'form', ARRAY[$12::uuid], true, $13, $13) ON CONFLICT (id) DO NOTHING`,
      [person.contact, first, rest.join(' ') || null, person.name, person.email, country === 'IN' ? person.phone : null, country === 'AE' ? person.phone : null, person.language, isPriya ? 'Mumbai' : null, country, isPriya ? 'Shah Interiors' : null, brandId, at],
    );
    const submissionId = id(c, 21 + index);
    const answers: Record<string, unknown> = { name: person.name, email: person.email, mobile: person.phone, ...(person.budget ? { budget: person.budget } : {}), ...(country === 'IN' ? { occasion: 'diwali-2026' } : {}) };
    const wording = (purpose: string) =>
      country === 'IN' ? WORDS_IN.en.replace('{channel}', WORDS_IN.channel[purpose] ?? purpose) : `نعم، أوافق على أن ترسل Desert Bloom العروض والأخبار إليّ عبر ${purpose === 'email' ? 'البريد الإلكتروني' : 'واتساب'}. يمكنني سحب موافقتي أو الاعتراض على التسويق المباشر في أي وقت.`;
    const consents = person.consents.map((purpose) => ({ purpose, wording: wording(purpose), noticeVersionId: notice }));
    const campaignId = person.utm.utm_campaign === 'diwali-offer' ? campaign : null;
    const lead = id(c, 41 + index);
    await client.query(
      `INSERT INTO pipeline.records (id, kind, brand_id, contact_id, title, status, source, system, utm, campaign_id, form_id, submission_id, consent_basis, last_activity_at, sample, created_at, updated_at)
       VALUES ($1, 'lead', $2, $3, $4, 'new', 'form', 'built_in', $5, $6, $7, $8, $9, $10, true, $10, $10)`,
      [lead, brandId, person.contact, country === 'IN' ? 'Diwali gift enquiry' : 'Showroom visit request', JSON.stringify(person.utm), campaignId, formId, submissionId, person.consentStatus === 'confirmed' ? 'consent' : person.consentStatus === 'pending' ? 'consent_pending' : 'service_reply_only', at],
    );
    await client.query(
      `INSERT INTO forms.submissions (id, form_id, version, brand_id, status, language, answers, utm, page, referrer, consents, consent_status, confirmed_at, confirm_email, confirm_expires_at, contact_id, lead_id, campaign_id, ip, user_agent, sample, received_at)
       VALUES ($1, $2, 1, $3, 'received', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1', true, $18)`,
      [
        submissionId,
        formId,
        brandId,
        person.language,
        JSON.stringify(answers),
        JSON.stringify(person.utm),
        country === 'IN' ? 'https://lotushome.example/diwali/gifts' : 'https://desertbloom.example/showroom',
        person.utm.utm_source === 'google' ? 'https://www.google.example/' : null,
        JSON.stringify(consents),
        person.consentStatus === 'none' ? 'none' : person.consentStatus,
        person.consentStatus === 'confirmed' ? daysAgo(person.daysAgo, 50) : null,
        person.consentStatus === 'pending' ? person.email : null,
        person.consentStatus === 'pending' ? daysAgo(person.daysAgo - 7) : null,
        person.contact,
        lead,
        campaignId,
        country === 'IN' ? `49.36.80.${20 + index}` : `94.200.10.${20 + index}`,
        at,
      ],
    );
    await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source) VALUES ($1, 'created', $2, NULL, $3, 'form')`, [person.contact, at, JSON.stringify({ via: country === 'IN' ? 'Diwali gift enquiry' : 'Showroom visit request' })]);
    await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source) VALUES ($1, 'form_submitted', $2, 'web', $3, 'form')`, [
      person.contact,
      at,
      JSON.stringify({ form: country === 'IN' ? 'Diwali gift enquiry' : 'Showroom visit request', version: 1, ...(person.utm.utm_campaign ? { utmCampaign: person.utm.utm_campaign } : {}) }),
    ]);
    if (person.consentStatus === 'confirmed') {
      for (const consent of consents) {
        await client.query(
          `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, notice_version_id, language, ip, user_agent, proof, sample)
           VALUES ($1, $2, 'given', 'form_double_opt_in', $3, $4, $5, $6, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1', $7, true)`,
          [person.contact, consent.purpose, daysAgo(person.daysAgo, 50), notice, person.language, country === 'IN' ? `49.36.80.${20 + index}` : `94.200.10.${20 + index}`, `Form "${country === 'IN' ? 'Diwali gift enquiry' : 'Showroom visit request'}" (${formId}) version 1 — "${consent.wording}" Confirmed by the link emailed to this address.`.slice(0, 1000)],
        );
      }
    }
  }
  // Priya kept going: she opened and clicked the gift guide email and visited the decor page.
  if (country === 'IN') {
    await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source) VALUES ($1, 'message_opened', $2, 'email', $3, 'email'), ($1, 'message_clicked', $4, 'email', $3, 'email'), ($1, 'page_visit', $5, 'web', $6, 'website')`, [
      SEED_LEADS.priya,
      daysAgo(5),
      JSON.stringify({ subject: 'Your Diwali gift guide' }),
      daysAgo(5, 3),
      daysAgo(1),
      JSON.stringify({ page: '/diwali/decor' }),
    ]);
    // Spam and duplicates are only counted.
    for (const [n, status, reason] of [
      [1, 'spam', 'honeypot'],
      [2, 'spam', 'too_fast'],
      [3, 'duplicate', null],
    ] as const) {
      await client.query(`INSERT INTO forms.submissions (id, form_id, version, brand_id, status, spam_reason, language, sample, received_at) VALUES ($1, $2, 1, $3, $4, $5, 'en', true, $6)`, [id(c, 30 + n), formId, brandId, status, reason, daysAgo(n)]);
    }
    // Won and lost built-in leads (for "Suggest weights"): two customers with a company won, two without lost.
    const sample = (n: number) => `c0c00000-0000-4000-8000-2${String(n).padStart(11, '0')}`;
    for (const [n, contactNo, status] of [
      [51, 2, 'won'],
      [52, 15, 'won'],
      [53, 7, 'lost'],
      [54, 14, 'lost'],
    ] as const) {
      const contact = (await client.query<{ brand_ids: string[] }>('SELECT brand_ids FROM contacts.contacts WHERE id = $1', [sample(contactNo)])).rows[0];
      if (!contact) continue;
      await client.query(
        `INSERT INTO pipeline.records (id, kind, brand_id, contact_id, title, status, source, system, consent_basis, sample, closed_at, created_at, updated_at)
         VALUES ($1, 'lead', $2, $3, $4, $5, 'manual', 'built_in', 'consent', true, $6, $7, $6)`,
        [id(c, n), contact.brand_ids[0], sample(contactNo), status === 'won' ? 'Bulk Diwali gifting order' : 'Diwali gifting enquiry', status, daysAgo(8 + n - 50), daysAgo(30)],
      );
    }
  }

  // ---- The scoring model and the scores ----
  const rules: ScoringRule[] = [
    { id: 'fit-country', kind: 'fit', label: country === 'IN' ? 'Lives in India' : 'Lives in the UAE', field: 'country', operator: 'equals', value: country, points: 10 },
    { id: 'fit-company', kind: 'fit', label: 'Has a company name', field: 'company_name', operator: 'is_set', value: null, points: 5 },
    { id: 'fit-metro', kind: 'fit', label: country === 'IN' ? 'Metro city' : 'Dubai or Abu Dhabi', field: 'city', operator: 'in', value: country === 'IN' ? ['Mumbai', 'Delhi', 'Bengaluru', 'Chennai'] : ['Dubai', 'Abu Dhabi'], points: 5 },
    { id: 'form', kind: 'behaviour', label: 'Sent a form', event: 'form_submitted', points: 25, cap: 40, windowDays: 180, decay: { kind: 'half_life', days: 30 } },
    { id: 'email-open', kind: 'behaviour', label: 'Opened an email', event: 'email_opened', points: 3, cap: 12, windowDays: 90, decay: { kind: 'step', lose: 1, everyDays: 30 } },
    { id: 'email-click', kind: 'behaviour', label: 'Clicked an email link', event: 'email_clicked', points: 8, cap: 24, windowDays: 90, decay: { kind: 'half_life', days: 30 } },
    { id: 'whatsapp-reply', kind: 'behaviour', label: 'Replied on WhatsApp', event: 'whatsapp_reply', points: 10, cap: 30, windowDays: 90, decay: { kind: 'half_life', days: 30 } },
    { id: 'page-visit', kind: 'behaviour', label: 'Visited a page', event: 'page_visit', points: 2, cap: 10, windowDays: 60, decay: { kind: 'step', lose: 1, everyDays: 14 } },
    // M14-04: coming to an event (checked in or marked attended); registering and not coming.
    { id: 'event-attended', kind: 'behaviour', label: 'Came to an event', event: 'event_attended', points: 15, cap: 30, windowDays: 180, decay: { kind: 'half_life', days: 60 } },
    { id: 'event-no-show', kind: 'behaviour', label: 'Registered but did not come', event: 'event_no_show', points: -5, cap: 10, windowDays: 90, decay: { kind: 'none' } },
  ];
  const modelId = country === 'IN' ? SEED_LEADS.lotusModel : SEED_LEADS.desertModel;
  await client.query(
    `INSERT INTO scoring.models (id, brand_id, name, mql_threshold, rules, version, last_run_at, sample, updated_by, updated_by_name, created_at, updated_at)
     VALUES ($1, NULL, $2, 50, $3, 1, $4, true, $5, $6, $7, $7)`,
    [modelId, country === 'IN' ? 'Lotus lead score' : 'Desert Bloom lead score', JSON.stringify(rules), dbNow, owner.id, owner.name, daysAgo(30)],
  );
  const contacts = (await client.query<{ id: string; brand_ids: string[] }>(`SELECT id, brand_ids FROM contacts.contacts WHERE tenant_id = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL ORDER BY seq`, [tenantId])).rows;
  const ids = contacts.map((row) => row.id);
  const facts = await loadFacts(client, ids);
  const parts = new Map<string, { score: number; parts: Record<string, number>; mqlAt: Date | null }>();
  for (const moment of [daysAgo(10), daysAgo(3), dbNow]) {
    const activity = await loadActivity(client, ids, moment);
    for (const contactId of ids) {
      const fact = facts.get(contactId);
      if (!fact) continue;
      const result = computeScore(rules, fact, activity.get(contactId) ?? [], moment);
      const before = parts.get(contactId) ?? { score: 0, parts: {}, mqlAt: null };
      const crossing = !before.mqlAt && result.score >= 50;
      if (before.score !== result.score || crossing) {
        await client.query(`INSERT INTO scoring.history (contact_id, model_id, score_before, score_after, changes, trigger, became_mql, occurred_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
          contactId,
          modelId,
          before.score,
          result.score,
          JSON.stringify(changesBetween(rules, before.parts, result.parts)),
          moment === dbNow && result.score < before.score ? 'decay' : 'activity',
          crossing,
          moment,
        ]);
      }
      if (crossing) {
        await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, summary, source) VALUES ($1, 'lead_mql', $2, $3, 'scoring')`, [contactId, moment, JSON.stringify({ model: country === 'IN' ? 'Lotus lead score' : 'Desert Bloom lead score', score: result.score, threshold: 50 })]);
        await client.query(`UPDATE pipeline.records SET mql_at = $2 WHERE contact_id = $1 AND kind = 'lead' AND status IN ('new', 'working', 'qualified') AND mql_at IS NULL`, [contactId, moment]);
      }
      parts.set(contactId, { score: result.score, parts: result.parts, mqlAt: before.mqlAt ?? (crossing ? moment : null) });
    }
  }
  for (const [contactId, value] of parts) {
    await client.query(`INSERT INTO scoring.scores (contact_id, model_id, score, parts, computed_at, mql_at) VALUES ($1, $2, $3, $4, $5, $6)`, [contactId, modelId, value.score, JSON.stringify(value.parts), dbNow, value.mqlAt]);
    await client.query(`UPDATE pipeline.records SET score = $2 WHERE contact_id = $1 AND kind = 'lead'`, [contactId, value.score]);
  }
}
