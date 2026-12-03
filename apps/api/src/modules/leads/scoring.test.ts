// M08-04: lead scoring through the API and the scoring service with a fixed clock — the model
// (rules, threshold, version), recompute with decay, history only on change, MQL crossing (event,
// audit, the open lead marked or a lead made), the contact page score, the AI "Suggest weights"
// chip from won and lost deals, roles and company isolation.
// Works on a brand this file makes (with its own brand model), so the seeded company model and its
// scores are never touched; everything it makes is removed or archived afterwards.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ScoringService } from './scoring.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const T0 = new Date('2030-01-01T09:00:00Z');
const days = (n: number) => new Date(T0.getTime() + n * 86_400_000);
const mobile = () => `+9198${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

const RULES = [
  { id: 'india', kind: 'fit', label: 'In India', field: 'country', operator: 'equals', value: 'IN', points: 10 },
  { id: 'form', kind: 'behaviour', label: 'Sent a form', event: 'form_submitted', points: 30, cap: 60, windowDays: 90, decay: { kind: 'half_life', days: 10 } },
  { id: 'visit', kind: 'behaviour', label: 'Visited a page', event: 'page_visit', points: 5, cap: 20, windowDays: 90, decay: { kind: 'none' } },
];

describe('Lead scoring (M08-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let scoring: ScoringService;
  let brand: string;
  let model: { id: string; version: number };
  const contacts: Record<string, string> = {};

  async function contact(name: string) {
    const made = (await owner.post('/v1/contacts').send({ firstName: name, lastName: unique(), email: `${name.toLowerCase()}.${unique()}@example.in`, phone: mobile(), brandIds: [brand] }).expect(201)).body;
    contacts[name] = made.id;
    return made.id as string;
  }

  async function event(contactId: string, type: string, at: Date) {
    await asAdmin((client) => client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, source) VALUES ($1, $2, $3, $4, 'test')`, [LOTUS_ID, contactId, type, at]));
  }

  async function lead(contactId: string, status: string) {
    await asAdmin((client) =>
      client.query(`INSERT INTO pipeline.records (tenant_id, kind, brand_id, contact_id, title, status, source, system, consent_basis, created_at, updated_at) VALUES ($1, 'lead', $2, $3, 'Test lead', $4, 'manual', 'built_in', 'consent', $5, $5)`, [
        LOTUS_ID,
        brand,
        contactId,
        status,
        days(-30),
      ]),
    );
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    scoring = app.get(ScoringService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Score ${unique()}`, defaultLanguage: 'en' }).expect(201)).body.id;
  }, 60_000);

  afterAll(async () => {
    // Accepting or undoing a suggestion scores everyone again in the background: let it finish first.
    await scoring.idle();
    const ids = Object.values(contacts);
    await asAdmin(async (client) => {
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[]) OR model_id = $2', [ids, model?.id ?? null]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[]) OR model_id = $2', [ids, model?.id ?? null]);
      await client.query('DELETE FROM pipeline.records WHERE contact_id = ANY($1::uuid[])', [ids]);
      if (model) await client.query('DELETE FROM scoring.models WHERE id = $1', [model.id]);
      // The timeline cannot be deleted: the contacts and the brand this file made are archived.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [ids]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  });

  it('a brand model: only owners (company:edit) make and change it; others read it; rules are checked', async () => {
    await marketer.post('/v1/scoring/models').send({ brandId: brand, name: 'Score', mqlThreshold: 40, rules: RULES }).expect(403);
    const bad = await owner.post('/v1/scoring/models').send({ brandId: brand, name: 'Score', mqlThreshold: 0, rules: [{ id: 'x', kind: 'behaviour', event: 'tweeted', points: 5 }] }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field)).toEqual(expect.arrayContaining(['mqlThreshold', 'rules.0.event']));
    const made = (await owner.post('/v1/scoring/models').send({ brandId: brand, name: 'Score test', mqlThreshold: 40, rules: RULES }).expect(201)).body;
    model = { id: made.id, version: made.version };
    expect(made).toMatchObject({ name: 'Score test', mqlThreshold: 40, brand: { id: brand } });
    // One model per brand.
    await owner.post('/v1/scoring/models').send({ brandId: brand, name: 'Again' }).expect(409);
    // Viewer reads, cannot change or recompute.
    await viewer.get(`/v1/scoring/models/${model.id}`).expect(200);
    await viewer.put(`/v1/scoring/models/${model.id}`).send({ name: 'x', mqlThreshold: 40, rules: RULES }).expect(403);
    await viewer.post(`/v1/scoring/models/${model.id}/recompute`).expect(403);
    // The Agency member does not see this brand's model; Desert Bloom does not see Lotus models.
    await agency.get(`/v1/scoring/models/${model.id}`).expect(404);
    expect((await agency.get('/v1/scoring/models').expect(200)).body.items.some((item: { id: string }) => item.id === model.id)).toBe(false);
    await desert.get(`/v1/scoring/models/${model.id}`).expect(404);
    // The version guards against two people saving at once.
    await owner.put(`/v1/scoring/models/${model.id}`).send({ name: 'Score test', mqlThreshold: 40, rules: RULES, version: model.version + 5 }).expect(409);
  });

  it('scores with a fixed clock: fit + behaviour, cap, decay; history only on change; crossing the threshold makes the contact an MQL once', async () => {
    const asha = await contact('Asha');
    const ravi = await contact('Ravi');
    const meera = await contact('Meera');
    await lead(meera, 'new'); // Meera already has an open lead: it is marked MQL, none is made.
    for (const person of [asha, meera]) {
      await event(person, 'form_submitted', days(0));
      await event(person, 'form_submitted', days(0));
      await event(person, 'form_submitted', days(0)); // the third is over the cap of 60
    }
    await event(ravi, 'page_visit', days(-2));

    const first = await scoring.recomputeModel(LOTUS_ID, model.id, days(0), 'recompute');
    expect(first.becameMql).toBe(2);
    const scores = await asAdmin(async (client) => (await client.query<{ contact_id: string; score: number; mql_at: Date | null }>('SELECT contact_id, score, mql_at FROM scoring.scores WHERE model_id = $1', [model.id])).rows);
    const scoreOf = (id: string) => scores.find((row) => row.contact_id === id);
    expect(scoreOf(asha)).toMatchObject({ score: 70, mql_at: days(0) });
    expect(scoreOf(meera)).toMatchObject({ score: 70, mql_at: days(0) });
    expect(scoreOf(ravi)).toMatchObject({ score: 15, mql_at: null });

    // MQL: a lead was made for Asha (source "score"), Meera's open lead was marked; both carry the score.
    const leads = await asAdmin(async (client) => (await client.query<{ contact_id: string; source: string; mql_at: Date | null; score: number | null }>('SELECT contact_id, source, mql_at, score FROM pipeline.records WHERE contact_id = ANY($1::uuid[])', [[asha, meera, ravi]])).rows);
    expect(leads.filter((row) => row.contact_id === asha)).toEqual([expect.objectContaining({ source: 'score', mql_at: days(0), score: 70 })]);
    expect(leads.filter((row) => row.contact_id === meera)).toEqual([expect.objectContaining({ source: 'manual', mql_at: days(0), score: 70 })]);
    expect(leads.some((row) => row.contact_id === ravi)).toBe(false);
    const trail = await asAdmin(async (client) => ({
      events: (await client.query(`SELECT 1 FROM contacts.events WHERE contact_id = $1 AND type = 'lead_mql'`, [asha])).rowCount,
      audit: (await client.query(`SELECT 1 FROM audit.entries WHERE tenant_id = $1 AND record_type = 'lead_score' AND record_id = $2`, [LOTUS_ID, asha])).rowCount,
    }));
    expect(trail).toEqual({ events: 1, audit: 1 });

    // The same moment again: nothing changed, so no new history.
    expect((await scoring.recomputeModel(LOTUS_ID, model.id, days(0), 'recompute')).changed).toBe(0);

    // Twenty days later each form is worth a quarter (3 × 7.5, under the cap): the score decays, the MQL mark stays, no second event.
    const later = await scoring.recomputeModel(LOTUS_ID, model.id, days(20), 'recompute');
    expect(later.becameMql).toBe(0);
    const page = (await owner.get(`/v1/contacts/${asha}/score`).expect(200)).body;
    const item = page.items.find((entry: { model: { id: string } }) => entry.model.id === model.id);
    expect(item).toMatchObject({ score: 33, mql: true, mqlAt: days(0).toISOString() });
    expect(item.parts).toEqual(expect.arrayContaining([{ ruleId: 'india', label: 'In India', points: 10 }, { ruleId: 'form', label: 'Sent a form', points: 23 }]));
    const history = page.history.filter((entry: { model: { id: string } }) => entry.model.id === model.id);
    expect(history[0]).toMatchObject({ before: 70, after: 33, trigger: 'decay', becameMql: false, changes: [{ ruleId: 'form', label: 'Sent a form', before: 60, after: 23 }] });
    expect(history[1]).toMatchObject({ after: 70, becameMql: true, occurredAt: days(0).toISOString() });
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM contacts.events WHERE contact_id = $1 AND type = 'lead_mql'`, [asha])).rowCount)).toBe(1);

    // The Agency member cannot open this contact (not their brand); Desert Bloom cannot either.
    await agency.get(`/v1/contacts/${asha}/score`).expect(404);
    await desert.get(`/v1/contacts/${asha}/score`).expect(404);
  }, 60_000);

  it('changing the rules scores everyone again (rules_changed) and bumps the version', async () => {
    const current = (await owner.get(`/v1/scoring/models/${model.id}`).expect(200)).body;
    const rules = RULES.map((rule) => (rule.id === 'india' ? { ...rule, points: 20 } : rule));
    const saved = (await owner.put(`/v1/scoring/models/${model.id}`).send({ name: 'Score test', mqlThreshold: 40, rules, version: current.version }).expect(200)).body;
    expect(saved.version).toBe(current.version + 1);
    expect(saved.rules.find((rule: { id: string }) => rule.id === 'india').points).toBe(20);
    const latest = await asAdmin(async (client) => (await client.query<{ trigger: string }>('SELECT trigger FROM scoring.history WHERE contact_id = $1 AND model_id = $2 ORDER BY seq DESC LIMIT 1', [contacts.Ravi, model.id])).rows[0]);
    expect(latest?.trigger).toBe('rules_changed');
  });

  it('Suggest weights: needs won and lost deals; the Lead agent raises what won deals share; accept and undo', async () => {
    const before = (await owner.get(`/v1/scoring/models/${model.id}`).expect(200)).body;
    await marketer.post('/v1/ai/suggestions/scoring-weights').send({ modelId: model.id }).expect(403);
    const none = await owner.post('/v1/ai/suggestions/scoring-weights').send({ modelId: model.id }).expect(409);
    expect(none.body.error.code).toBe('scoring_not_enough_deals');

    // Two won deals whose people visited pages, two lost ones who did not.
    for (const [name, status, visited] of [['Won1', 'won', true], ['Won2', 'won', true], ['Lost1', 'lost', false], ['Lost2', 'lost', false]] as const) {
      const id = await contact(name);
      await lead(id, status);
      // The suggestion looks at activity up to the request time (the API's own clock).
      if (visited) await event(id, 'page_visit', new Date(Date.now() - 5 * 86_400_000));
    }
    const suggestion = (await owner.post('/v1/ai/suggestions/scoring-weights').send({ modelId: model.id }).expect(200)).body;
    expect(suggestion.proposed).toEqual(expect.arrayContaining([{ ruleId: 'visit', points: 10 }]));
    await owner.post(`/v1/ai/suggestions/${suggestion.id}/accept`).expect(200);
    const accepted = (await owner.get(`/v1/scoring/models/${model.id}`).expect(200)).body;
    expect(accepted.rules.find((rule: { id: string }) => rule.id === 'visit').points).toBe(10);
    expect(accepted.version).toBe(before.version + 1);
    await owner.post(`/v1/ai/suggestions/${suggestion.id}/undo`).expect(200);
    const undone = (await owner.get(`/v1/scoring/models/${model.id}`).expect(200)).body;
    expect(undone.rules.find((rule: { id: string }) => rule.id === 'visit').points).toBe(5);
  }, 60_000);

  it('the seeded samples: Lotus Home has a live Diwali form and a company model where Priya is an MQL', async () => {
    const models = (await viewer.get('/v1/scoring/models').expect(200)).body.items as { brand: unknown; mqlThreshold: number }[];
    expect(models.find((item) => item.brand === null)).toMatchObject({ mqlThreshold: 50 });
    const forms = (await viewer.get('/v1/forms').expect(200)).body.items as { name: string; status: string }[];
    expect(forms.find((form) => form.name === 'Diwali gift enquiry')).toMatchObject({ status: 'live' });
    const priya = await asAdmin(async (client) => (await client.query<{ mql_at: Date | null }>(`SELECT s.mql_at FROM scoring.scores s JOIN contacts.contacts c ON c.id = s.contact_id WHERE c.tenant_id = $1 AND c.first_name = 'Priya' AND c.sample`, [LOTUS_ID])).rows);
    expect(priya.some((row) => row.mql_at !== null)).toBe(true);
  });
});
