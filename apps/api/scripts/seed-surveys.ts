// M16-01, M16-02, M16-03 (`pnpm db:seed`): sample surveys.
// - Lotus Retail (India), brand Lotus Home: "Customer NPS" (active, quarterly, email, EN/HI) with
//   answers from sample customers — promoters (Aarav Sharma 10, Meera Joshi 9, Rohan Das 9), a
//   passive (Diya Reddy 8) and detractors with comments about late delivery and price (Ananya Iyer,
//   Pooja Menon, Kabir Singh, each with an open call-back task), each on the customer's timeline; "Delivery CSAT" (active, after
//   delivery, 2 days) with one answer; "Showroom visit feedback", a custom anonymous survey in draft
//   with a choice question and show-if logic.
// - Desert Bloom (UAE): "استطلاع رضا العملاء" (NPS in Arabic first, active, quarterly) with three
//   answers from sample customers.
// Seeding again adds nothing.
import type pg from 'pg';
import { categoryOf, newPublicKey, type Question, TEMPLATES } from '../src/modules/surveys/survey-rules.ts';

const fixed = (c: 'a' | 'b', n: number) => `16a10000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
export const SEED_SURVEYS = { lotusNps: fixed('a', 1), lotusCsat: fixed('a', 2), lotusCustom: fixed('a', 3), desertNps: fixed('b', 1) };

const SHOWROOM: Question[] = [
  { key: 'visit', type: 'rating', required: true, label: { en: 'How was your showroom visit?', hi: 'शोरूम विज़िट कैसी रही?' } },
  {
    key: 'looked_for',
    type: 'multi',
    required: false,
    label: { en: 'What were you looking for?', hi: 'आप क्या ढूँढ रहे थे?' },
    options: [
      { key: 'sofas', label: { en: 'Sofas', hi: 'सोफ़े' } },
      { key: 'dining', label: { en: 'Dining', hi: 'डाइनिंग' } },
      { key: 'bedroom', label: { en: 'Bedroom', hi: 'बेडरूम' } },
    ],
  },
  { key: 'improve', type: 'text', required: false, label: { en: 'What should we improve?', hi: 'हमें क्या सुधारना चाहिए?' }, showIf: { question: 'visit', in: ['1', '2', '3'] } },
];

export async function seedSurveySamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string; name: string }): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('surveys.surveys') AS found`);
  if (!tables[0].found) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  if ((await client.query('SELECT 1 FROM surveys.surveys WHERE tenant_id = $1 AND sample', [tenantId])).rowCount) return;
  const india = country === 'IN';
  const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [india ? 'Lotus Home' : 'Desert Bloom', tenantId])).rows[0]?.id;
  if (!brand) return;
  const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const day = 86_400_000;
  const quarter = `${now.getUTCFullYear()}-Q${Math.floor(now.getUTCMonth() / 3) + 1}`;

  const survey = async (id: string, kind: 'nps' | 'csat' | 'custom', values: { name: string; title: object; intro: object; thanks: object; questions: Question[]; languages: string[]; status: string; trigger: string; anonymous?: boolean; lastQuarter?: string | null }) => {
    await client.query(
      `INSERT INTO surveys.surveys (id, brand_id, kind, name, title, intro, thanks, questions, languages, status, anonymous, public_key, trigger, last_quarter, event_cursor, sample, created_by, updated_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, (SELECT coalesce(max(seq), 0) FROM contacts.events), true, $15, $15, $16)`,
      [id, brand, kind, values.name, values.title, values.intro, values.thanks, JSON.stringify(values.questions), values.languages, values.status, values.anonymous ?? false, newPublicKey(), values.trigger, values.lastQuarter ?? null, owner.id, new Date(now.getTime() - 40 * day)],
    );
  };
  const answer = async (surveyId: string, kind: 'nps' | 'csat', name: string | null, score: number, comment: string | null, daysAgo: number, language: string, commentKey: string) => {
    const contact = name
      ? (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND display_name = $2 AND sample AND erased_at IS NULL ORDER BY created_at LIMIT 1`, [tenantId, name])).rows[0]?.id
      : null;
    if (name && !contact) return;
    const at = new Date(now.getTime() - daysAgo * day);
    const answers: Record<string, unknown> = { [kind]: score, ...(comment ? { [commentKey]: comment } : {}) };
    const category = categoryOf(kind, score);
    let inviteId: string | null = null;
    if (contact) {
      inviteId = (
        await client.query<{ id: string }>(
          `INSERT INTO surveys.invites (survey_id, contact_id, channel, trigger_key, status, language, sent_at, expires_at, answered_at, sample, created_at)
           VALUES ($1, $2, 'email', $3, 'answered', $4, $5, $5::timestamptz + interval '30 days', $6, true, $5) RETURNING id`,
          [surveyId, contact, `quarter:${quarter}`, language, new Date(at.getTime() - day), at],
        )
      ).rows[0]!.id;
      await client.query(
        `INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source) VALUES ($1, 'survey_answered', $2, 'email', $3, 'survey')`,
        [contact, at, JSON.stringify({ survey: kind === 'nps' ? 'Customer NPS' : 'Delivery CSAT', surveyId, kind, score, category })],
      );
    }
    // A detractor's call-back task on the built-in pipeline (as the survey would make it).
    const taskId =
      category === 'detractor' && contact
        ? (
            await client.query<{ id: string }>(
              `INSERT INTO pipeline.records (kind, brand_id, contact_id, title, note, status, owner_id, owner_name, due_on, source, system, sample, created_by, created_by_name, created_at)
               VALUES ('task', $1, $2, $3, $4, 'open', $5, $6, ($7::timestamptz + interval '2 days')::date, 'survey', 'built_in', true, $5, $8, $7) RETURNING id`,
              [brand, contact, `Call back: unhappy customer (${kind === 'nps' ? 'Customer NPS' : 'Delivery CSAT'}, score ${score})`, 'Survey: read the answer in Surveys before calling.', owner.id, owner.name, at, `Survey: ${kind === 'nps' ? 'Customer NPS' : 'Delivery CSAT'}`],
            )
          ).rows[0]!.id
        : null;
    await client.query(
      `INSERT INTO surveys.responses (survey_id, invite_id, contact_id, via, language, score, category, answers, task_id, task_system, follow_up, sample, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, $12)`,
      [surveyId, inviteId, contact, contact ? 'email' : 'link', language, score, category, JSON.stringify(answers), taskId, taskId ? 'built_in' : null, taskId ? 'task_created' : null, at],
    );
  };

  if (india) {
    await survey(SEED_SURVEYS.lotusNps, 'nps', { ...TEMPLATES.nps, name: 'Customer NPS', languages: ['en', 'hi'], status: 'active', trigger: 'quarterly', lastQuarter: quarter });
    await answer(SEED_SURVEYS.lotusNps, 'nps', 'Aarav Sharma', 10, 'Great quality sofa and very helpful staff at the showroom.', 6, 'en', 'reason');
    await answer(SEED_SURVEYS.lotusNps, 'nps', 'Meera Joshi', 9, 'Comfortable and sturdy. Delivery was on time.', 5, 'en', 'reason');
    await answer(SEED_SURVEYS.lotusNps, 'nps', 'Rohan Das', 9, null, 4, 'en', 'reason');
    await answer(SEED_SURVEYS.lotusNps, 'nps', 'Diya Reddy', 8, 'Good, but the website checkout was slow.', 4, 'en', 'reason');
    await answer(SEED_SURVEYS.lotusNps, 'nps', 'Ananya Iyer', 4, 'Delivery was late by a week and nobody called.', 3, 'en', 'reason');
    await answer(SEED_SURVEYS.lotusNps, 'nps', 'Pooja Menon', 5, 'डिलीवरी में बहुत देर हुई और कीमत भी महँगी लगी।', 2, 'hi', 'reason');
    await answer(SEED_SURVEYS.lotusNps, 'nps', 'Kabir Singh', 3, 'The table arrived damaged. Too expensive for the quality.', 1, 'en', 'reason');
    await survey(SEED_SURVEYS.lotusCsat, 'csat', { ...TEMPLATES.csat, name: 'Delivery CSAT', languages: ['en', 'hi'], status: 'active', trigger: 'after_delivery' });
    await answer(SEED_SURVEYS.lotusCsat, 'csat', 'Meera Joshi', 5, 'The delivery team was careful and polite.', 10, 'en', 'comment');
    await survey(SEED_SURVEYS.lotusCustom, 'custom', {
      name: 'Showroom visit feedback',
      title: { en: 'Your showroom visit', hi: 'आपकी शोरूम विज़िट' },
      intro: { en: 'Three short questions about your visit.', hi: 'आपकी विज़िट के बारे में तीन छोटे सवाल।' },
      thanks: TEMPLATES.nps.thanks,
      questions: SHOWROOM,
      languages: ['en', 'hi'],
      status: 'draft',
      trigger: 'manual',
      anonymous: true,
    });
  } else {
    await survey(SEED_SURVEYS.desertNps, 'nps', {
      ...TEMPLATES.nps,
      name: 'استطلاع رضا العملاء',
      languages: ['ar', 'en'],
      status: 'active',
      trigger: 'quarterly',
      lastQuarter: quarter,
    });
    const names = (await client.query<{ display_name: string }>(`SELECT display_name FROM contacts.contacts WHERE tenant_id = $1 AND sample AND erased_at IS NULL AND $2::uuid = ANY(brand_ids) ORDER BY created_at LIMIT 3`, [tenantId, brand])).rows.map((row) => row.display_name);
    const answers: [number, string | null][] = [
      [10, 'خدمة ممتازة وجودة عالية في الأثاث.'],
      [7, null],
      [4, 'تأخر التوصيل أسبوعًا كاملًا.'],
    ];
    for (const [index, name] of names.entries()) await answer(SEED_SURVEYS.desertNps, 'nps', name, answers[index]![0], answers[index]![1], 3 - index, 'ar', 'reason');
  }
}
