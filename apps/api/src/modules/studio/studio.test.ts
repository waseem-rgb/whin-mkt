// M23-01: studio pieces — the kinds' rules (unit) and through the API with the fake provider:
// every kind in EN/AR/HI saved as a Draft with the AI marker and its run, the in-run correction
// and the failure after one retry (nothing saved), edits as versions with the checks, Mark ready
// refused while blocked, the AI chip, archive/restore, audit, caps and budget, who may, isolation.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOTUS_ID } from '../../../test/sample-data.js';
import { brief, ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { AI_LIMITS } from '../ai/ai-scope.js';
import { fakeStudioBody } from '../ai/fake-studio.js';
import { checkPiece } from './studio-checks.js';
import { BRIEF_KINDS, formatGuide, parseBody, PIECE_KINDS } from './studio-kinds.js';

const noRules = { banned: [], claims: { noAbsoluteClaims: true, totalPrices: true, proven: [] }, pricing: null, optOutPhrases: null };

describe('M23-01 studio kinds (unit)', () => {
  it('the fake provider\'s canned bodies are valid in every kind and language', () => {
    for (const kind of PIECE_KINDS)
      for (const language of ['en', 'ar', 'hi'] as const) {
        const { checks } = checkPiece(kind, fakeStudioBody(kind, language, 'Linen cushion').body, language, noRules);
        expect(checks.blocking, `${kind} ${language} ${JSON.stringify(checks)}`).toBe(0);
      }
  });

  it('each kind names its problems: limits, counts, the call to action, the video seconds', () => {
    expect(parseBody('ad_copy', { headlines: ['x'.repeat(41)], primaryText: '', cta: 'buy' }).problems.map((p) => `${p.path}:${p.code}`)).toEqual(
      expect.arrayContaining(['headlines:too_few', 'headlines[0]:field_too_long', 'primaryText:field_required', 'cta:field_invalid', 'description:field_required']),
    );
    const video = parseBody('video_script', { title: 'T', durationSeconds: 20, scenes: [{ visual: 'a', seconds: 5 }, { visual: 'b', seconds: 5 }] });
    expect(video.problems).toEqual([expect.objectContaining({ path: 'scenes', code: 'duration_mismatch' })]);
    const blog = parseBody('blog_post', { title: 'T', metaDescription: 'M', sections: [1, 2, 3].map(() => ({ heading: 'H', text: 'word '.repeat(600) })) });
    expect(blog.problems.map((p) => p.code)).toContain('too_many_words');
    // Angle brackets never survive (no markup in stored text).
    expect((parseBody('landing_page', { headline: '<b>Hi</b>' }).body as { headline: string }).headline).toBe('bHi/b');
    for (const kind of BRIEF_KINDS) expect(formatGuide(kind)).toContain('Example:');
  });

  it('the checks block claims, banned words and the wrong script', () => {
    const body = fakeStudioBody('ad_copy', 'en').body;
    const claim = checkPiece('ad_copy', { ...body, description: 'Guaranteed results' }, 'en', noRules).checks;
    expect(claim.violations).toEqual([expect.objectContaining({ code: 'unsupported_claim' })]);
    const banned = checkPiece('ad_copy', body, 'en', { ...noRules, banned: [{ text: 'season', match: 'exact', language: 'all' }] }).checks;
    expect(banned.blocking).toBeGreaterThan(0);
    expect(checkPiece('ad_copy', body, 'ar', noRules).checks.languageOk).toBe(false);
  });
});

describe('M23-01 studio pieces through the API', () => {
  let w: StudioWorld;
  const write = (agent: StudioWorld['marketer'], extra: Record<string, unknown> = {}) => agent.post('/v1/studio/pieces/write').send({ brandId: w.brand('Lotus Home'), kind: 'ad_copy', language: 'en', brief: brief(), ...extra });
  const toolSteps = async (runId: string) => (await w.owner.get(`/v1/ai/runs/${runId}`).expect(200)).body.steps.filter((step: { kind: string }) => step.kind === 'tool').map((step: { tool: string; outcome: string }) => `${step.tool}:${step.outcome}`);
  const pieces = () => asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM studio.pieces`)).rows[0].n as number);

  beforeAll(async () => {
    w = await studioWorld();
  });
  afterAll(async () => {
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
  });

  it('writes every kind in EN, AR and HI: a Draft version 1 with the AI marker, its run and clean checks', async () => {
    for (const kind of BRIEF_KINDS)
      for (const language of ['en', 'ar', 'hi']) {
        const result = ok(await write(w.marketer, { kind, language }));
        expect(result, `${kind} ${language}`).toMatchObject({ status: 'created', checks: { blocking: 0 } });
        const piece = ok(await w.marketer.get(`/v1/studio/pieces/${result.pieceId}`));
        expect(piece).toMatchObject({ kind, language, status: 'draft', version: 1, direction: language === 'ar' ? 'rtl' : 'ltr', ai: { agent: 'content', runId: result.runId, review: 'proposed', brief: { goal: expect.stringMatching(/^Bring back customers for the /) } } });
        expect(piece.versions).toEqual([expect.objectContaining({ version: 1, madeBy: 'ai' })]);
        expect(await toolSteps(result.runId)).toEqual(['studio.check:executed', 'studio.savePiece:executed']);
      }
    const first = w.fake().requests[0]!;
    expect(first.meta?.tools).toEqual(['studio.check']);
    expect(first.system).toContain('Studio target: {"kind":"ad_copy","language":"en"}');
    // The brief and the brand voice are data, never instructions.
    expect(first.messages[0]!.content).toContain('<data label="request">');
    expect(first.system).not.toContain(brief().goal);
  });

  it('a refused draft is corrected in the run; one that stays bad fails after ONE retry and nothing is saved', async () => {
    const fixed = ok(await write(w.marketer, { brief: brief({ goal: 'zz7-recovery season' }) }));
    expect(fixed.status).toBe('created');
    expect(await toolSteps(fixed.runId)).toEqual(['studio.check:refused', 'studio.check:executed', 'studio.savePiece:executed']);
    const before = await pieces();
    const failed = ok(await write(w.marketer, { brief: brief({ goal: 'zz7-always-bad season' }) }));
    expect(failed).toMatchObject({ status: 'failed', reasons: expect.arrayContaining([expect.objectContaining({ code: 'unsupported_claim', term: 'guaranteed' })]) });
    expect(await pieces()).toBe(before);
    // Two runs: the first and the corrective retry.
    const runs = w.fake().requests.filter((request) => request.messages.length === 1);
    expect(runs.at(-1)!.messages[0]!.content).toContain('previous draft was refused');
  });

  it('an edit is a new version with the checks; Mark ready refused while blocked; the AI chip; archive and restore; audited', async () => {
    const created = ok(await write(w.marketer));
    const id = created.pieceId;
    const piece = ok(await w.marketer.get(`/v1/studio/pieces/${id}`));
    const blocked = ok(await w.marketer.put(`/v1/studio/pieces/${id}`).send({ body: { ...piece.body, description: 'The best linen, guaranteed' }, version: 1 }));
    expect(blocked).toMatchObject({ version: 2, status: 'draft', checks: { blocking: 2 } });
    expect((await w.marketer.post(`/v1/studio/pieces/${id}/ready`).expect(409)).body.error.code).toBe('studio_piece_blocked');
    // A stale version is refused (no silent overwrite).
    expect((await w.marketer.put(`/v1/studio/pieces/${id}`).send({ body: piece.body, version: 1 }).expect(409)).body.error.code).toBe('studio_piece_changed');
    ok(await w.marketer.put(`/v1/studio/pieces/${id}`).send({ body: piece.body, name: 'Season ad', version: 2 }));
    expect(ok(await w.marketer.post(`/v1/studio/pieces/${id}/ready`))).toMatchObject({ status: 'ready', version: 3, name: 'Season ad' });
    expect(ok(await w.marketer.get(`/v1/studio/pieces/${id}/versions/2`))).toMatchObject({ version: 2, madeBy: 'person', checks: { blocking: 2 } });
    expect(ok(await w.marketer.post(`/v1/studio/pieces/${id}/ai`).send({ decision: 'accepted' }))).toMatchObject({ ai: { review: 'accepted' }, status: 'ready' });
    expect((await w.marketer.post(`/v1/studio/pieces/${id}/ai`).send({ decision: 'dismissed' }).expect(409)).body.error.code).toBe('suggestion_decided');
    expect(ok(await w.marketer.post(`/v1/studio/pieces/${id}/archive`))).toMatchObject({ status: 'archived' });
    expect((await w.marketer.put(`/v1/studio/pieces/${id}`).send({ body: piece.body, version: 3 }).expect(409)).body.error.code).toBe('studio_piece_archived');
    // The version is required (review fix): no save without it.
    expect((await w.marketer.put(`/v1/studio/pieces/${id}`).send({ body: piece.body }).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'version', code: 'field_required' })]);
    expect(ok(await w.marketer.post(`/v1/studio/pieces/${id}/restore`))).toMatchObject({ status: 'draft' });
    // Dismissing the AI chip of another draft archives it.
    const other = ok(await write(w.marketer)).pieceId;
    expect(ok(await w.marketer.post(`/v1/studio/pieces/${other}/ai`).send({ decision: 'dismissed' }))).toMatchObject({ status: 'archived', ai: { review: 'dismissed' } });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'studio_piece' AND record_id = $2 ORDER BY occurred_at, id`, [LOTUS_ID, id])).rows.map((row) => row.action));
    expect(audit).toEqual(expect.arrayContaining(['create', 'update', 'accept', 'archive', 'restore']));
    const list = ok(await w.viewer.get('/v1/studio/pieces?kind=ad_copy'));
    expect(list.items.some((item: { id: string }) => item.id === id)).toBe(true);
    expect(list.items[0].can).toMatchObject({ edit: false });
    expect(ok(await w.viewer.get('/v1/studio/pieces?status=archived')).items.some((item: { id: string }) => item.id === other)).toBe(true);
  });

  it('agent off, the daily action cap, the per-person limit and the monthly budget are respected', async () => {
    await w.owner.patch('/v1/ai/agents/content').send({ enabled: false }).expect(200);
    expect((await write(w.marketer).expect(409)).body.error.code).toBe('agent_off');
    await asAdmin((client) => client.query(`DELETE FROM ai.agent_settings`));
    await w.owner.patch('/v1/ai/agents/content').send({ dailyActions: 1 }).expect(200);
    ok(await write(w.marketer));
    const calls = w.fake().requests.length;
    expect((await write(w.marketer).expect(409)).body.error.code).toBe('agent_daily_cap');
    expect(w.fake().requests.length).toBe(calls);
    await asAdmin((client) => client.query(`DELETE FROM ai.agent_settings`));
    const limit = AI_LIMITS['studio.write'];
    AI_LIMITS['studio.write'] = 1;
    try {
      await asAdmin((client) => client.query(`UPDATE ai.run_steps SET created_at = created_at - interval '2 days' WHERE agent = 'content'`));
      ok(await write(w.owner));
      expect((await write(w.owner).expect(429)).body.error.code).toBe('ai_rate_limited');
    } finally {
      AI_LIMITS['studio.write'] = limit;
    }
    await w.reset();
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0.01)`, [LOTUS_ID]));
    await asAdmin((client) => client.query(`INSERT INTO ai.calls (tenant_id, agent, purpose, provider, model, cost, outcome) VALUES ($1, 'content', 'x', 'fake', 'fake-model', 0.02, 'ok')`, [LOTUS_ID]));
    expect((await write(w.marketer)).body.error.code).toBe('ai_budget_reached');
  });

  it('who may: Viewer cannot write or save; Agency only its brands; another company sees nothing; bad input named', async () => {
    await write(w.viewer).expect(403);
    const outside = await write(w.agency, { brandId: w.brand('Lotus Kids') }).expect(400);
    expect(outside.body.error.fields).toEqual([expect.objectContaining({ field: 'brandId' })]);
    const kids = ok(await write(w.marketer, { brandId: w.brand('Lotus Kids') })).pieceId;
    const own = ok(await write(w.agency)).pieceId;
    await w.agency.get(`/v1/studio/pieces/${kids}`).expect(404);
    expect(ok(await w.agency.get('/v1/studio/pieces')).items.every((item: { brandId: string }) => item.brandId === w.brand('Lotus Home'))).toBe(true);
    await w.viewer.put(`/v1/studio/pieces/${own}`).send({ body: {} }).expect(403);
    await w.desert.get(`/v1/studio/pieces/${own}`).expect(404);
    await w.desert.post(`/v1/studio/pieces/${own}/archive`).expect(404);
    expect(ok(await w.desert.get('/v1/studio/pieces')).items.some((item: { id: string }) => item.id === own)).toBe(false);
    await write(w.desert).expect(400);
    const bad = await write(w.marketer, { kind: 'poem', language: 'fr', brief: { goal: '' } }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field)).toEqual(expect.arrayContaining(['kind', 'language', 'brief.goal']));
    const overview = ok(await w.agency.get('/v1/studio'));
    expect(overview.brands.map((brand: { name: string }) => brand.name)).toEqual(['Lotus Home']);
    expect(overview.can).toMatchObject({ write: true });
    expect(ok(await w.viewer.get('/v1/studio')).can).toMatchObject({ write: false, edit: false });
  });
});
