// M27-02: multivariate A/B tests (a full grid of subjects × contents, results per cell and per
// factor) and journey, page and offer tests on the Experiments page: input rules, a stable arm per
// person or visitor, a journey test entering each person only in their own arm, a page test serving
// the first page's visitors their arm's page and counting views and form answers per arm, an offer
// test replacing the bandit's choice (control group and consent unchanged), Draft → Running →
// Completed / Stopped, applying the winner with one click (audited), permissions and brand scope.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { definitionProblems, type AbDefinition } from '../campaigns/ab-rules.js';
import { PersonalSendService } from '../personal/personal-send.service.js';
import { backdateCampaigns } from '../../../test/park-ab-tests.js';
import { armOf, evenShares, factorsOf, isFullGrid, readTestInput } from './test-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const VIP_LIST = '5e900000-0000-4000-8000-100000000010';
const istDay = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);

const grid = (subjects: string[], contents: string[]) => subjects.flatMap((subject) => contents.map((content) => ({ subject, content })));

describe('M27-02 rules', () => {
  it('reads a test: 2–4 different arms, a known kind and method, outcome days 1–60; unknown fields refused', () => {
    const problems: { field: string; code: string }[] = [];
    const a = '11111111-1111-4111-8111-111111111111';
    const b = '22222222-2222-4222-8222-222222222222';
    expect(readTestInput({ name: 'Welcome A/B', kind: 'journey', arms: [a, b], outcomeDays: 14, method: 'bayesian' }, problems as never)).toEqual({ name: 'Welcome A/B', kind: 'journey', arms: [a, b], outcomeDays: 14, method: 'bayesian' });
    expect(problems).toEqual([]);
    const bad: { field: string; code: string }[] = [];
    readTestInput({ name: '', kind: 'email', arms: [a], outcomeDays: 0, method: 'peek', extra: 1 }, bad as never);
    expect(bad.map((p) => `${p.field}:${p.code}`)).toEqual(['extra:field_invalid', 'name:field_required', 'kind:field_invalid', 'method:field_invalid', 'outcomeDays:field_invalid', 'arms:experiment_arm_count']);
    const same: { field: string; code: string }[] = [];
    readTestInput({ arms: [a, a.toUpperCase()] }, same as never);
    expect(same).toEqual([{ field: 'arms', code: 'experiment_arms_same' }]);
  });

  it('the arm of a key is stable and follows the shares', () => {
    const test = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    expect(armOf(test, 'person-1', evenShares(2))).toBe(armOf(test, 'person-1', evenShares(2)));
    const counts = [0, 0, 0];
    for (let i = 0; i < 3000; i += 1) counts[armOf(test, `p${i}`, evenShares(3))]! += 1;
    for (const count of counts) expect(count).toBeGreaterThan(900);
    // A zero share gets nobody.
    for (let i = 0; i < 200; i += 1) expect(armOf(test, `q${i}`, [1, 0])).toBe(0);
  });

  it('multivariate: a full grid of 2–3 subjects × 2–3 contents; results per factor', () => {
    const cells = grid(['Hi', 'Hello'], ['Body one', 'Body two', 'Body three']).map((c, index) => ({ ...c, label: 'ABCDEF'[index]! }));
    expect(isFullGrid(cells)).toBe(true);
    expect(isFullGrid(cells.slice(0, 5))).toBe(false);
    expect(isFullGrid(grid(['Hi'], ['x', 'y']).map((c, index) => ({ ...c, label: 'AB'[index]! })))).toBe(false);
    expect(isFullGrid(grid(['1', '2', '3', '4'], ['x', 'y']).map((c, index) => ({ ...c, label: 'ABCDEFGH'[index]! })))).toBe(false);
    const factors = factorsOf(cells, cells.map((c, index) => ({ label: c.label, n: 100, x: 10 + index })));
    expect(factors.subject).toEqual([
      { value: 'Hi', n: 300, x: 33, rate: 0.11 },
      { value: 'Hello', n: 300, x: 42, rate: 0.14 },
    ]);
    expect(factors.content.map((level) => level.x)).toEqual([10 + 13, 11 + 14, 12 + 15]);
    const base: AbDefinition = { name: 'MV', delivery: 'practice', method: 'fixed', plannedPerVariant: null, bandit: false, variable: 'multivariate', channel: 'email', activityId: null, metric: 'open', testPercent: '30', waitHours: 4, fallback: 'pick_best', startsAt: '2027-01-05T10:00', variants: [] };
    const variants = (list: { subject: string; content: string }[]) => list.map((c, index) => ({ share: index === 0 ? String(100 - Math.floor(100 / list.length) * (list.length - 1)) : String(Math.floor(100 / list.length)), subject: c.subject, content: c.content, offer: '', sendAt: null }));
    expect(definitionProblems({ ...base, variants: variants(grid(['Hi', 'Hello', 'Hey'], ['a', 'b', 'c'])) })).toEqual([]);
    expect(definitionProblems({ ...base, variants: variants(grid(['Hi', 'Hello'], ['a', 'b'])).slice(0, 3) }).map((p) => p.code)).toContain('ab_split_total');
    expect(definitionProblems({ ...base, variants: variants([{ subject: 'Hi', content: 'a' }, { subject: 'Hello', content: 'b' }, { subject: 'Hi', content: 'b' }, { subject: 'Hi', content: 'a' }]) }).map((p) => p.code)).toEqual(['ab_multivariate_grid']);
    expect(definitionProblems({ ...base, channel: 'sms', metric: 'click', variants: variants(grid(['', ' '], ['a', 'b'])) }).map((p) => p.code)).toContain('ab_multivariate_channel');
    // A test of one variable still has 2–4 variants.
    expect(definitionProblems({ ...base, variable: 'subject', variants: variants(grid(['1', '2', '3', '4', '5'], ['a'])) }).map((p) => p.code)).toContain('ab_variant_count');
  });
});

describe('M27-02 tests through the API', () => {
  const mailer = new RecordingMailer();
  let app: INestApplication;
  let owner: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let home: string;
  let kids: string;
  const publicApi = () => request(app.getHttpServer());

  async function contact(brandId: string, profiling = false) {
    const id = (await owner.post('/v1/contacts').send({ firstName: 'Test', email: `exp.${unique()}@example.in`, brandIds: [brandId] }).expect(201)).body.id as string;
    if (profiling) await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
    return id;
  }
  const purchase = (contactId: string, at: Date) =>
    asAdmin((client) => client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, summary, source) VALUES ($1, $2, 'purchase', $3, '{}', 'test')`, [LOTUS_ID, contactId, at]));

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
  }, 60_000);
  const madeCampaigns: string[] = [];
  afterAll(async () => {
    await backdateCampaigns(madeCampaigns);
    await app?.close();
  });

  it('a multivariate email test: 2 subjects × 2 contents, results per cell and per factor', async () => {
    await owner.put('/v1/campaigns/approval-rules').send({ always: false, maxAudience: 5000, maxBudget: '100000' }).expect(200);
    const c = (await manager.post('/v1/campaigns').send({ name: `MV ${unique()}`, objective: 'sales', segmentIds: [VIP_LIST], channels: ['email'], message: 'Brief', startsOn: istDay(0), endsOn: istDay(20), budget: '5000' }).expect(201)).body;
    madeCampaigns.push(c.id);
    const cells = grid(['Winter offers inside', 'Your winter picks'], ['Our winter range is here. Unsubscribe any time.', 'New for winter: see the range. Unsubscribe any time.']);
    const body = { name: 'Grid', delivery: 'practice', variable: 'multivariate', channel: 'email', metric: 'open', testPercent: '40', waitHours: 4, fallback: 'pick_best', startsAt: `${istDay(1)}T10:00`, variants: cells.map((cell) => ({ share: '25', ...cell })) };
    const made = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(body).expect(201)).body;
    expect(made.variants.map((v: { label: string }) => v.label)).toEqual(['A', 'B', 'C', 'D']);
    const refused = await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send({ ...body, variants: body.variants.slice(0, 3).map((v) => ({ ...v, share: v === body.variants[0] ? '33.4' : '33.3' })) }).expect(400);
    expect(refused.body.error.fields[0]).toMatchObject({ field: 'variants', code: 'ab_multivariate_grid' });
    await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200);
    await asAdmin((client) => client.query(`UPDATE campaigns.ab_tests SET status = 'running', audience = 10000, results = '[]' WHERE id = $1`, [made.id]));
    await manager.post(`/v1/campaigns/${c.id}/ab-tests/${made.id}/results`).send({ variants: [200, 220, 260, 300].map((opens) => ({ sent: 1000, opens, clicks: 10, orders: 1 })) }).expect(200);
    const view = (await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items.find((t: { id: string }) => t.id === made.id);
    expect(view.factors.subject).toEqual([
      { value: 'Winter offers inside', n: 2000, x: 420, rate: 0.21 },
      { value: 'Your winter picks', n: 2000, x: 560, rate: 0.28 },
    ]);
    expect(view.factors.content.map((level: { x: number }) => level.x)).toEqual([460, 520]);
    expect(view.assessment).toMatchObject({ leader: 'D' });
    // The Experiments page lists it with the campaign.
    const listed = (await viewer.get('/v1/experiments/tests').expect(200)).body;
    expect(listed.abTests.find((t: { id: string }) => t.id === made.id)).toMatchObject({ campaignName: c.name, variable: 'multivariate', cells: 4, assessment: { leader: 'D' } });
    expect(listed.can.create).toBe(false);
  });

  it('a journey test: each person enters only their own arm; purchases within the days count; complete, apply pauses the other journey', async () => {
    const flow = { trigger: { kind: 'manual' }, entry: { reEntry: 'after_exit' }, start: 'tag', nodes: [{ id: 'tag', type: 'tag', position: { x: 0, y: 0 }, config: { add: ['exp'] } }], edges: [] };
    const journey = async (name: string) => {
      const id = (await owner.post('/v1/journeys').send({ brandId: home, name, definition: flow }).expect(201)).body.id as string;
      await owner.post(`/v1/journeys/${id}/activate`).expect(200);
      return id;
    };
    const [a, b] = [await journey(`Welcome A ${unique()}`), await journey(`Welcome B ${unique()}`)];
    await viewer.post('/v1/experiments/tests').send({ name: 'Welcome', kind: 'journey', arms: [a, b] }).expect(403);
    const created = (await manager.post('/v1/experiments/tests').send({ name: `Welcome ${unique()}`, kind: 'journey', arms: [a, b], outcomeDays: 7 }).expect(201)).body;
    expect(created).toMatchObject({ status: 'draft', kind: 'journey', brandId: home, outcomeDays: 7, can: { start: true } });
    expect(created.arms.map((arm: { label: string; share: number }) => [arm.label, arm.share])).toEqual([['A', 0.5], ['B', 0.5]]);
    // Arms of two brands are refused.
    const kidsJourney = (await owner.post('/v1/journeys').send({ brandId: kids, name: `Kids ${unique()}`, definition: flow }).expect(201)).body.id;
    expect((await manager.post('/v1/experiments/tests').send({ name: 'Mixed', kind: 'journey', arms: [a, kidsJourney] }).expect(400)).body.error.fields[0].code).toBe('experiment_arm_invalid');
    const started = (await manager.post(`/v1/experiments/tests/${created.id}/status`).send({ action: 'start' }).expect(200)).body;
    expect(started.status).toBe('running');
    // A second test on the same journey cannot run at the same time.
    const other = (await manager.post('/v1/experiments/tests').send({ name: `Other ${unique()}`, kind: 'journey', arms: [b, a] }).expect(201)).body;
    expect((await manager.post(`/v1/experiments/tests/${other.id}/status`).send({ action: 'start' }).expect(409)).body.error.code).toBe('experiment_arm_busy');
    const people = await Promise.all(Array.from({ length: 12 }, () => contact(home)));
    let inA = 0;
    for (const person of people) {
      const own = armOf(created.id, person, [0.5, 0.5]) === 0 ? a : b;
      const wrong = own === a ? b : a;
      expect((await owner.post(`/v1/journeys/${wrong}/enrolments`).send({ contactId: person }).expect(409)).body.error.code).toBe('journey_enrol_other_arm');
      await owner.post(`/v1/journeys/${own}/enrolments`).send({ contactId: person }).expect(201);
      if (own === a) inA += 1;
    }
    // Two people of A buy within the days; one of B buys after the days (not counted). Entered ten days ago.
    await asAdmin((client) => client.query(`UPDATE experiments.exposures SET exposed_at = exposed_at - interval '10 days' WHERE test_id = $1`, [created.id]));
    const exposures = (await asAdmin((client) => client.query<{ contact_id: string; arm: number; exposed_at: Date }>(`SELECT contact_id, arm, exposed_at FROM experiments.exposures WHERE test_id = $1`, [created.id]))).rows;
    expect(exposures).toHaveLength(12);
    const ofA = exposures.filter((x) => x.arm === 0);
    const ofB = exposures.filter((x) => x.arm === 1);
    for (const x of ofA.slice(0, 2)) await purchase(x.contact_id, new Date(x.exposed_at.getTime() + 86_400_000));
    if (ofB[0]) await purchase(ofB[0].contact_id, new Date(ofB[0].exposed_at.getTime() + 8 * 86_400_000));
    const running = (await viewer.get(`/v1/experiments/tests/${created.id}`).expect(200)).body;
    expect(running.arms.map((arm: { n: number; x: number }) => [arm.n, arm.x])).toEqual([[inA, Math.min(2, inA)], [12 - inA, 0]]);
    // Fix round 1: no planned end for these tests — read as at its end, but too few people: keep running.
    expect(running.assessment.recommendation.code).toBe('keep_running');
    expect(running.assessment.guardrails).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'enough_people', passed: false })]));
    // Complete with a winner (a person decides), then apply: B is paused, through the journeys' own rules.
    expect((await manager.post(`/v1/experiments/tests/${created.id}/status`).send({ action: 'complete', winner: 'E' }).expect(400)).body.error.fields[0].code).toBe('experiment_winner_invalid');
    const done = (await manager.post(`/v1/experiments/tests/${created.id}/status`).send({ action: 'complete', winner: 'A' }).expect(200)).body;
    expect(done).toMatchObject({ status: 'completed', winner: { label: 'A' }, applied: null, can: { apply: true } });
    await viewer.post(`/v1/experiments/tests/${created.id}/apply`).expect(403);
    const applied = (await manager.post(`/v1/experiments/tests/${created.id}/apply`).expect(200)).body;
    expect(applied.applied).toMatchObject({ by: expect.any(String) });
    expect((await owner.get(`/v1/journeys/${b}`).expect(200)).body.status).toBe('paused');
    expect((await owner.get(`/v1/journeys/${a}`).expect(200)).body.status).toBe('live');
    expect((await manager.post(`/v1/experiments/tests/${created.id}/apply`).expect(409)).body.error.code).toBe('experiment_already_applied');
    const audit = await asAdmin((client) => client.query<{ action: string; after: Record<string, unknown> }>(`SELECT action, after FROM audit.entries WHERE record_type = 'experiment' AND record_id = $1 ORDER BY seq`, [created.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(['create', 'update', 'update', 'update']);
    expect(audit.rows[3]!.after).toMatchObject({ applied: true, winner: 'A', paused: ['B'] });
    // After the test, people enter journeys as before.
    await owner.post(`/v1/journeys/${a}/enrolments`).send({ contactId: await contact(home) }).expect(201);
  });

  it('a page test: the first page’s visitors get their arm’s page (the same visitor the same page); views and form answers per arm; the applied winner is served', async () => {
    const form = (await owner.post('/v1/forms').send({ brandId: kids, name: `Exp form ${unique()}` }).expect(201)).body;
    const definition = structuredClone(form.draft);
    definition.spam.minSeconds = 0;
    await owner.put(`/v1/forms/${form.id}`).send({ definition }).expect(200);
    const published = (await owner.post(`/v1/forms/${form.id}/publish`).expect(200)).body;
    const page = async (heading: string) => {
      const made = (await owner.post('/v1/pages').send({ brandId: kids, name: `${heading} ${unique()}`, language: 'en', template: 'blank' }).expect(201)).body;
      await owner.put(`/v1/pages/${made.id}`).send({ document: { seo: { title: heading, description: 'Parties' }, blocks: [{ id: 'hero', type: 'hero', heading, text: 'Fun', buttonLabel: 'Book', buttonUrl: '#form' }, { id: 'form', type: 'form', formId: form.id, heading: 'Book' }, { type: 'footer' }] } }).expect(200);
      return (await owner.post(`/v1/pages/${made.id}/publish`).expect(200)).body as { id: string; slug: string; site: { slug: string } };
    };
    const first = await page('Party page one');
    const second = await page('Party page two');
    const test = (await manager.post('/v1/experiments/tests').send({ name: `Party pages ${unique()}`, kind: 'page', arms: [first.id, second.id] }).expect(201)).body;
    await manager.post(`/v1/experiments/tests/${test.id}/status`).send({ action: 'start' }).expect(200);
    const address = `/v1/public/pages/${first.site.slug}/${first.slug}`;
    const seen: Record<string, number> = { one: 0, two: 0 };
    const agents: Record<string, string[]> = { one: [], two: [] };
    for (let i = 0; i < 16; i += 1) {
      const agent = `Visitor ${i} browser ${unique()}`;
      const html = (await publicApi().get(`${address}?count=1`).set('User-Agent', agent).expect(200)).body.html as string;
      // The same visitor gets the same page; fix round 1: a repeat view the same day is not another exposure.
      const again = (await publicApi().get(`${address}?count=1`).set('User-Agent', agent).expect(200)).body.html as string;
      expect(again.includes('Party page two')).toBe(html.includes('Party page two'));
      const arm = html.includes('Party page two') ? 'two' : 'one';
      seen[arm]! += 1;
      agents[arm]!.push(agent);
    }
    expect(seen.one! + seen.two!).toBe(16);
    expect(agents.one!.length).toBeGreaterThan(0);
    expect(agents.two!.length).toBeGreaterThan(0);
    // A form answer on the second page counts for B — from a visitor of B, once a day however often they answer.
    const key = (await asAdmin((client) => client.query<{ public_key: string }>('SELECT public_key FROM pages.pages WHERE id = $1', [second.id]))).rows[0]!.public_key;
    const answer = async (agent: string) => {
      const token = (await publicApi().get(`/v1/public/forms/${published.publicKey}`).set('User-Agent', agent).expect(200)).body.token;
      await publicApi().post(`/v1/public/forms/${published.publicKey}/submit`).set('Origin', ORIGIN).set('User-Agent', agent).send({ token, language: 'en', answers: { name: 'Meera Shah', email: `party.${unique()}@example.in` }, tracking: { via: key } }).expect(201);
    };
    await answer(agents.two![0]!);
    await answer(agents.two![0]!);
    // Fix round 1: an answer on page two from a visitor of A (who came straight to it) is not B's conversion.
    await answer(agents.one![0]!);
    const view = (await viewer.get(`/v1/experiments/tests/${test.id}`).expect(200)).body;
    expect(view.arms.map((arm: { n: number; x: number }) => [arm.n, arm.x])).toEqual([[seen.one, 0], [seen.two, 1]]);
    // The agency (Lotus Home only) does not see this Lotus Kids test.
    expect((await agency.get('/v1/experiments/tests').expect(200)).body.items.some((t: { id: string }) => t.id === test.id)).toBe(false);
    await agency.get(`/v1/experiments/tests/${test.id}`).expect(404);
    // Completed with B and applied: every visitor of the first address gets page two.
    await manager.post(`/v1/experiments/tests/${test.id}/status`).send({ action: 'complete', winner: 'B' }).expect(200);
    await manager.post(`/v1/experiments/tests/${test.id}/apply`).expect(200);
    for (let i = 0; i < 4; i += 1) expect((await publicApi().get(address).set('User-Agent', `After ${i}`).expect(200)).body.html).toContain('Party page two');
  });

  it('fix round 1: a fixed page test is read as at its end (no "wait for the planned end"); a sequential one keeps the running minimum of its p', async () => {
    const page = async (heading: string) => {
      const made = (await owner.post('/v1/pages').send({ brandId: kids, name: `${heading} ${unique()}`, language: 'en', template: 'blank' }).expect(201)).body;
      await owner.put(`/v1/pages/${made.id}`).send({ document: { seo: { title: heading, description: 'Stats' }, blocks: [{ id: 'hero', type: 'hero', heading, text: 'Fun', buttonLabel: 'Book', buttonUrl: 'https://lotus.example/book' }, { type: 'footer' }] } }).expect(200);
      return (await owner.post(`/v1/pages/${made.id}/publish`).expect(200)).body as { id: string };
    };
    const today = new Date().toISOString().slice(0, 10);
    const stats = (testId: string, a: [number, number], b: [number, number]) =>
      asAdmin((client) =>
        client.query(
          `INSERT INTO experiments.arm_stats (tenant_id, test_id, arm, day, exposures, conversions) VALUES ($1, $2, 0, $3, $4, $5), ($1, $2, 1, $3, $6, $7)
           ON CONFLICT (test_id, arm, day) DO UPDATE SET exposures = experiments.arm_stats.exposures + EXCLUDED.exposures, conversions = experiments.arm_stats.conversions + EXCLUDED.conversions`,
          [LOTUS_ID, testId, today, a[0], a[1], b[0], b[1]],
        ),
      );
    const fixed = (await manager.post('/v1/experiments/tests').send({ name: `Fixed pages ${unique()}`, kind: 'page', arms: [(await page('Fixed one')).id, (await page('Fixed two')).id], method: 'fixed' }).expect(201)).body;
    await manager.post(`/v1/experiments/tests/${fixed.id}/status`).send({ action: 'start' }).expect(200);
    await stats(fixed.id, [400, 12], [400, 40]);
    const fixedView = (await viewer.get(`/v1/experiments/tests/${fixed.id}`).expect(200)).body;
    expect(fixedView.assessment.recommendation).toMatchObject({ code: 'send_winner', params: { label: 'B' } });

    const seq = (await manager.post('/v1/experiments/tests').send({ name: `Sequential pages ${unique()}`, kind: 'page', arms: [(await page('Seq one')).id, (await page('Seq two')).id], method: 'sequential' }).expect(201)).body;
    await manager.post(`/v1/experiments/tests/${seq.id}/status`).send({ action: 'start' }).expect(200);
    await stats(seq.id, [400, 12], [400, 40]);
    const strong = (await viewer.get(`/v1/experiments/tests/${seq.id}`).expect(200)).body.assessment.p as number;
    const stored = Number((await asAdmin((client) => client.query('SELECT seq_p FROM experiments.tests WHERE id = $1', [seq.id]))).rows[0].seq_p);
    expect(stored).toBeCloseTo(strong, 8);
    expect(strong).toBeLessThan(0.05);
    // Later figures that alone say much less: the running minimum stays.
    await stats(seq.id, [2000, 200], [2000, 160]);
    const later = (await viewer.get(`/v1/experiments/tests/${seq.id}`).expect(200)).body.assessment.p as number;
    expect(later).toBeCloseTo(strong, 8);
    for (const id of [fixed.id, seq.id]) await manager.post(`/v1/experiments/tests/${id}/status`).send({ action: 'stop' }).expect(200);
  });

  it('an offer test: people get their arm’s offer instead of the bandit’s; control group and consent unchanged; stop', async () => {
    const slot = `exp_${unique()}`;
    const offer = async (name: string, position: number) => {
      const made = (await owner.post('/v1/personal/offers').send({ brandId: home, slot, name, kind: 'discount', costPct: 10, code: `C${position}${unique().toUpperCase()}`.slice(0, 12), position, content: { en: { title: name, text: `${name} text` } } }).expect(201)).body;
      await owner.post(`/v1/personal/offers/${made.id}/status`).send({ status: 'live' }).expect(200);
      return made.id as string;
    };
    const [first, second] = [await offer('Ten off', 0), await offer('Free delivery', 1)];
    const test = (await manager.post('/v1/experiments/tests').send({ name: `Offers ${unique()}`, kind: 'offer', arms: [first, second], method: 'bayesian' }).expect(201)).body;
    await manager.post(`/v1/experiments/tests/${test.id}/status`).send({ action: 'start' }).expect(200);
    const consented = await Promise.all(Array.from({ length: 10 }, () => contact(home, true)));
    const unconsented = await contact(home, false);
    const recipients = [...consented, unconsented].map((id) => ({ contactId: id, ref: id }));
    const values = await app.get(PersonalSendService).valuesFor(LOTUS_ID, { brandId: home, names: [`offer_${slot}`], recipients, language: 'en' });
    const slotRow = (await asAdmin((client) => client.query<{ id: string; control_pct: string }>('SELECT id, control_pct FROM personal.offer_slots WHERE brand_id = $1 AND key = $2', [home, slot]))).rows[0]!;
    const exposures = new Map((await asAdmin((client) => client.query<{ contact_id: string; arm: number }>('SELECT contact_id, arm FROM experiments.exposures WHERE test_id = $1', [test.id]))).rows.map((row) => [row.contact_id, row.arm]));
    for (const id of consented) {
      const text = values.get(id)?.[`offer_${slot}`] ?? '';
      if (!text) {
        // The slot's control group gets no offer and is not in the test.
        expect(exposures.has(id)).toBe(false);
        continue;
      }
      const arm = armOf(test.id, id, [0.5, 0.5]);
      expect(exposures.get(id)).toBe(arm);
      expect(text).toContain(arm === 0 ? 'Ten off' : 'Free delivery');
    }
    // Without profiling consent: the default offer, as before; not in the test.
    expect(values.get(unconsented)![`offer_${slot}`]).toContain('Ten off');
    expect(exposures.has(unconsented)).toBe(false);
    expect(Number(slotRow.control_pct)).toBeGreaterThanOrEqual(0);
    const stopped = (await manager.post(`/v1/experiments/tests/${test.id}/status`).send({ action: 'stop' }).expect(200)).body;
    expect(stopped).toMatchObject({ status: 'stopped', can: { apply: false } });
    await manager.post(`/v1/experiments/tests/${test.id}/apply`).expect(409);
    // Once stopped, the bandit chooses again (no new exposures).
    await app.get(PersonalSendService).valuesFor(LOTUS_ID, { brandId: home, names: [`offer_${slot}`], recipients: [{ contactId: await contact(home, true), ref: 'late' }], language: 'en' });
    expect((await asAdmin((client) => client.query('SELECT 1 FROM experiments.exposures WHERE test_id = $1', [test.id]))).rowCount).toBe(exposures.size);
  });
});
