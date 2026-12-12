// M29-03 (fake AI provider): the Research agent reads practice sources only (deterministic, labelled),
// saves a research brief per company and keeps labelled learnings in memory (policy applies).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { readResearch } from './research-agent.service.js';
import { practiceResearch, suggestedLearnings } from './research-practice.js';

const tag = Math.random().toString(36).slice(2, 7);

describe('M29-03 Research agent', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM agents.research_briefs WHERE tenant_id = $1 AND topic LIKE $2`, [LOTUS_ID, `%${tag}%`]);
      await client.query(`DELETE FROM agents.memories WHERE tenant_id = $1 AND text LIKE $2`, [LOTUS_ID, `%${tag}%`]);
    });
    await app.close();
  });

  it('practice sources are deterministic and labelled (pure)', () => {
    const one = practiceResearch('Brass Lamps', 'IN');
    expect(practiceResearch('  brass   lamps ', 'IN')).toEqual(one);
    expect(practiceResearch('brass lamps', 'AE')).not.toEqual(one);
    expect(one).toMatchObject({ topic: 'brass lamps', country: 'IN', source: 'practice' });
    expect(one.competitors.length).toBeGreaterThanOrEqual(3);
    expect(one.competitors.every((competitor) => competitor.practice && competitor.name.endsWith('(practice)'))).toBe(true);
    expect(one.trends).toHaveLength(5);
    expect(one.keywords).toHaveLength(8);
    expect(one.keywords[0]).toMatchObject({ keyword: 'brass lamps', interest: 100 });
    expect(suggestedLearnings(one).every((text) => text.startsWith('Practice data (IN)'))).toBe(true);
    expect(() => readResearch({ topic: 'x' })).toThrow();
    expect(() => readResearch({ topic: 'lamps', country: 'US' })).toThrow();
  });

  it('a run saves a labelled brief and keeps learnings; who may see and delete', async () => {
    const topic = `brass lamps ${tag}`;
    const run = (await marketer.post('/v1/agents/research/runs').send({ params: { topic, country: 'AE' } }).expect(200)).body;
    const tools = run.steps.filter((step: { kind: string }) => step.kind === 'tool');
    expect(tools.map((step: { tool: string; outcome: string }) => `${step.tool}:${step.outcome}`)).toEqual(['research.practiceSources:executed', 'research.saveBrief:executed', 'memory.remember:refused', 'memory.remember:refused']);
    // The marketer may not change the plan's memory (plan:edit): the learnings are refused for them.
    expect(tools[2]).toMatchObject({ outcomeCode: 'tool_forbidden' });
    expect(tools[0].output).toMatchObject({ source: 'practice', country: 'AE' });

    const ownerRun = (await owner.post('/v1/agents/research/runs').send({ params: { topic, country: 'IN' } }).expect(200)).body;
    const ownerTools = ownerRun.steps.filter((step: { kind: string }) => step.kind === 'tool');
    expect(ownerTools.map((step: { outcome: string }) => step.outcome)).toEqual(['executed', 'executed', 'executed', 'executed']);
    const memory = (await owner.get('/v1/agents/memory').query({ kind: 'learning' }).expect(200)).body.items.filter((item: { text: string }) => item.text.includes(tag));
    expect(memory.length).toBe(2);
    expect(memory.every((item: { text: string; source: string }) => item.text.startsWith('Practice data (IN)') && item.source === 'agent')).toBe(true);

    const list = (await marketer.get('/v1/agents/research/briefs').expect(200)).body;
    const mine = list.items.filter((item: { topic: string }) => item.topic === topic);
    expect(mine.map((item: { country: string }) => item.country).sort()).toEqual(['AE', 'IN']);
    expect(mine[0]).toMatchObject({ practice: true, competitors: expect.any(Array), trends: expect.any(Array), keywords: expect.any(Array) });
    expect(list.canDelete).toBe(false);
    await viewer.get('/v1/agents/research/briefs').expect(403);
    await marketer.delete(`/v1/agents/research/briefs/${mine[0].id}`).expect(403);
    await owner.delete(`/v1/agents/research/briefs/${mine[0].id}`).expect(204);
    await owner.get(`/v1/agents/research/briefs/${mine[0].id}`).expect(404);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'research_brief' AND record_id = $2 ORDER BY occurred_at`, [LOTUS_ID, mine[0].id])).rows.map((row) => row.action));
    expect(audit).toEqual(['create', 'delete']);
    // M29 fix #6: undoing the save deletes the brief, so it needs plan:edit like deleting it.
    expect((await marketer.post(`/v1/agents/runs/${run.id}/steps/${tools[1].seq}/undo`).expect(403)).body.error.code).toBe('forbidden');
    await owner.post(`/v1/agents/runs/${run.id}/steps/${tools[1].seq}/undo`).expect(200);
    expect((await marketer.get('/v1/agents/research/briefs').expect(200)).body.items.filter((item: { topic: string; country: string }) => item.topic === topic && item.country === 'AE')).toEqual([]);
    await owner.post('/v1/agents/research/runs').send({ params: { topic: 'lamps', country: 'US' } }).expect(400);
  });
});
