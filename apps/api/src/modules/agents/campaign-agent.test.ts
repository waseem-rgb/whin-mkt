// M29-01 through the API (fake AI provider): the Campaign agent turns a brief into drafts — the
// audience, a message draft per channel, a journey draft, practice ad drafts, the campaign draft with
// its dates linking the audience — through tools and the policy; nothing is submitted, scheduled,
// sent or spent; a simulation first changes nothing.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { campaignCandidates, daysOf, readBrief } from './campaign-agent.service.js';
import { resolveRefs } from './loop.service.js';

const tag = Math.random().toString(36).slice(2, 7);

describe('M29-01 Campaign agent', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  const brief = { name: `Diwali lamps ${tag}`, goal: 'Bring back last year’s Diwali buyers for the new lamp range.', objective: 'retention', channels: 'email-sms-ads', startsOn: '2027-01-10', endsOn: '2027-01-19', budget: '2000' };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM agents.ad_drafts WHERE tenant_id = $1 AND name LIKE $2`, [LOTUS_ID, `%${tag}%`]);
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE tenant_id = $1 AND name LIKE $2`, [LOTUS_ID, `%${tag}%`]);
    });
    await app.close();
  });

  it('reads a brief and builds the candidates (pure)', () => {
    const read = readBrief(brief);
    expect(read).toMatchObject({ objective: 'retention', channels: ['email', 'sms', 'ads'], budget: '2000', brandId: null, language: 'en' });
    expect(() => readBrief({ ...brief, endsOn: '2027-01-01' })).toThrow();
    expect(() => readBrief({ ...brief, channels: ['fax'] })).toThrow();
    expect(() => readBrief({ goal: 'x' })).toThrow();
    expect(daysOf('2027-01-10', '2027-01-19')).toBe(10);
    const candidates = campaignCandidates(read, { brandId: 'b', country: 'IN', segmentExists: false });
    expect(candidates.map((candidate) => `${candidate.key}:${candidate.tool}`)).toEqual([
      'audience:segments.create',
      'content-email:content.draftMessage',
      'content-sms:content.draftMessage',
      'journey:journeys.draftFromStarter',
      'ad-meta:ads.draftPracticeAd',
      'ad-google:ads.draftPracticeAd',
      'campaign:campaigns.draft',
    ]);
    expect(candidates[4]!.input).toMatchObject({ dailyBudget: '100.00' });
    expect(candidates[3]!.input).toMatchObject({ starter: 'win_back' });
    expect(candidates[6]!.input).toMatchObject({ segmentIds: [{ $ref: 'audience.id' }], startsOn: '2027-01-10' });
    const withSegment = campaignCandidates({ ...read, segmentId: 's1' }, { brandId: 'b', country: 'IN', segmentExists: true });
    expect(withSegment.some((candidate) => candidate.key === 'audience')).toBe(false);
    expect(withSegment.at(-1)!.input).toMatchObject({ segmentIds: ['s1'] });
    expect(resolveRefs({ a: [{ $ref: 'x.id' }, 'k'], b: { $ref: 'y.id' } }, { x: { id: '1' } })).toEqual({ a: ['1', 'k'] });
  });

  it('a simulation first changes nothing; the run makes every draft and links them', async () => {
    const count = () =>
      asAdmin(async (client) => ({
        campaigns: (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM campaigns.campaigns WHERE tenant_id = $1 AND name = $2`, [LOTUS_ID, brief.name])).rows[0]!.n,
        ads: (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM agents.ad_drafts WHERE tenant_id = $1 AND name LIKE $2`, [LOTUS_ID, `%${tag}%`])).rows[0]!.n,
      }));
    const sim = (await owner.post('/v1/agents/campaign/runs').send({ params: brief, simulation: true }).expect(200)).body;
    expect(sim.steps.filter((step: { kind: string }) => step.kind === 'tool').every((step: { outcome: string }) => step.outcome === 'dry_run')).toBe(true);
    expect(await count()).toEqual({ campaigns: 0, ads: 0 });

    const run = (await owner.post(`/v1/agents/runs/${sim.id}/run-for-real`).expect(200)).body;
    const tools = run.steps.filter((step: { kind: string }) => step.kind === 'tool');
    expect(tools.map((step: { tool: string; outcome: string }) => `${step.tool}:${step.outcome}`)).toEqual([
      'segments.create:executed',
      'content.draftMessage:executed',
      'content.draftMessage:executed',
      'journeys.draftFromStarter:executed',
      'ads.draftPracticeAd:executed',
      'ads.draftPracticeAd:executed',
      'campaigns.draft:executed',
    ]);
    expect(tools.every((step: { reason: string | null }) => Boolean(step.reason))).toBe(true);
    const segmentId = tools[0].output.id;
    const campaign = tools[6].output;
    expect(tools[6].input.segmentIds).toEqual([segmentId]);
    expect(await count()).toEqual({ campaigns: 1, ads: 2 });
    const saved = await asAdmin(async (client) => (await client.query(`SELECT status FROM campaigns.campaigns WHERE id = $1`, [campaign.id])).rows[0]);
    expect(saved.status).toBe('draft');
    const template = await asAdmin(async (client) => (await client.query(`SELECT status FROM content.item_versions WHERE item_id = $1 ORDER BY version DESC LIMIT 1`, [tools[1].output.id])).rows[0]);
    expect(template.status).toBe('draft');
    const journey = await asAdmin(async (client) => (await client.query(`SELECT status FROM journeys.journeys WHERE id = $1`, [tools[3].output.id])).rows[0]);
    expect(journey.status).toBe('draft');
    expect(run.review.counts).toMatchObject({ done: 7, waiting: 0, refused: 0 });

    // The practice ad drafts can be undone.
    await owner.post(`/v1/agents/runs/${run.id}/steps/${tools[4].seq}/undo`).expect(200);
    expect((await count()).ads).toBe(1);
  });

  it('checks the brief and who may run it', async () => {
    expect((await owner.post('/v1/agents/campaign/runs').send({ params: { ...brief, objective: 'fame' } }).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'objective' })]);
    await viewer.post('/v1/agents/campaign/runs').send({ params: brief }).expect(403);
    const loops = (await owner.get('/v1/agents/loops').expect(200)).body.items;
    expect(loops.find((item: { agent: string }) => item.agent === 'campaign')).toMatchObject({ name: 'Campaign agent', fields: expect.arrayContaining([expect.objectContaining({ key: 'goal' })]) });
  });
});
