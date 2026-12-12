// M27-06: AI test ideas. Pure: rule-based ideas from the figures (A/B kinds only for a campaign),
// the people each needs from the sample-size calculator, an AI answer checked (unknown kinds dropped,
// numbers always from the calculator), in EN/AR/HI. Over the API: campaigns:edit; through the gateway
// with figures only (no contact data); kept as an AI suggestion; nothing is created; with the AI off or
// over budget, rule-based ideas labelled as such.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { FakeAiProvider } from '../ai/providers.js';
import { checkedIdeas, type IdeaFacts, ruleIdeas, sizeOf } from './test-ideas.js';

const empty: IdeaFacts = { tests: [], otherTests: { journey: 0, page: 0, offer: 0 }, channels: ['email'], rates: {}, dailyPeople: null, campaign: false };

describe('M27-06 test idea rules', () => {
  it('ideas from the figures: up to 3, with a hypothesis, versions, why and the people needed (the calculator)', () => {
    const ideas = ruleIdeas(empty, 'en');
    expect(ideas).toHaveLength(3);
    expect(ideas[0]).toMatchObject({ kind: 'subject', channel: 'email', metric: 'open', reason: 'few_tests', baselinePct: 20, minLiftPct: 10 });
    expect(ideas[0]!.peoplePerVariant).toBe(sizeOf('subject', 'open', empty).peoplePerVariant);
    expect(ideas[0]!.peoplePerVariant).toBeGreaterThan(5000);
    expect(ideas[0]!.variants.length).toBeGreaterThanOrEqual(2);
    // A campaign gets A/B kinds only; a tested subject with a clear winner moves on to other things.
    const tested: IdeaFacts = { ...empty, campaign: true, tests: [{ variable: 'subject', channel: 'email', metric: 'open', status: 'completed', winner: true, confidence: 0.99, lift: 0.2 }] };
    const forCampaign = ruleIdeas(tested, 'en');
    expect(forCampaign.every((idea) => ['subject', 'content', 'send_time', 'offer', 'multivariate'].includes(idea.kind))).toBe(true);
    expect(forCampaign.map((idea) => idea.kind)).toEqual(['content', 'send_time', 'offer']);
    // Journey and page ideas on the Experiments page when none were tested.
    const others = ruleIdeas({ ...tested, campaign: false, tests: [...tested.tests, { variable: 'content', channel: 'email', metric: 'click', status: 'completed', winner: true, confidence: 0.99, lift: 0.1 }, { variable: 'send_time', channel: 'email', metric: 'open', status: 'completed', winner: true, confidence: 0.99, lift: 0.1 }, { variable: 'offer', channel: 'email', metric: 'order', status: 'completed', winner: true, confidence: 0.99, lift: 0.1 }] }, 'en');
    expect(others.map((idea) => idea.kind)).toEqual(['multivariate', 'journey', 'page']);
    expect(others[0]!.reason).toBe('winner_found');
    expect(ruleIdeas(empty, 'ar')[0]!.hypothesis).toMatch(/عنوان/);
    expect(ruleIdeas(empty, 'hi')[0]!.hypothesis).toMatch(/सब्जेक्ट/);
  });

  it('an AI answer is checked: unknown kinds and A/B-only for a campaign; numbers from the calculator', () => {
    const answer = {
      ideas: [
        { kind: 'subject', metric: 'open', hypothesis: 'Emoji in the subject', variants: ['Plain', 'With emoji'], why: 'Never tried', reason: 'untested', peoplePerVariant: 3 },
        { kind: 'banner', metric: 'click', hypothesis: 'x', variants: ['a', 'b'], why: 'y' },
        { kind: 'journey', metric: 'order', hypothesis: 'Longer wait', variants: ['1 day', '3 days'], why: 'Unclear' },
        { kind: 'content', metric: 'click', hypothesis: 'One version only', variants: ['a'], why: 'z' },
      ],
    };
    const checked = checkedIdeas(answer, { ...empty, campaign: true });
    expect(checked.map((idea) => idea.kind)).toEqual(['subject']);
    expect(checked[0]!.peoplePerVariant).toBe(sizeOf('subject', 'open', empty).peoplePerVariant);
    expect(checkedIdeas(answer, empty).map((idea) => idea.kind)).toEqual(['subject', 'journey']);
    expect(checkedIdeas('nonsense', empty)).toEqual([]);
  });
});

describe('M27-06 test ideas over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let manager: request.Agent;
  let viewer: request.Agent;
  let fake: FakeAiProvider;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    fake = new FakeAiProvider();
    app.get(AiProviderHolder).use(fake);
    await resetAiLimits(app.get(Database).pool);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
  }, 60_000);
  afterAll(async () => {
    await asAdmin((client) => client.query(`DELETE FROM ai.company_settings WHERE tenant_id = $1`, [LOTUS_ID]));
    await app?.close();
  });

  it('needs campaigns:edit; through the gateway with figures only; kept as an AI suggestion; nothing created', async () => {
    await viewer.post('/v1/experiments/ideas').send({}).expect(403);
    await manager.post('/v1/experiments/ideas').send({ extra: 1 }).expect(400);
    const testsBefore = Number((await asAdmin((client) => client.query(`SELECT (SELECT count(*) FROM campaigns.ab_tests WHERE tenant_id = $1) + (SELECT count(*) FROM experiments.tests WHERE tenant_id = $1) AS n`, [LOTUS_ID]))).rows[0].n);
    const answer = (await manager.post('/v1/experiments/ideas').send({ language: 'hi' }).expect(200)).body;
    expect(answer).toMatchObject({ source: 'ai', fallback: null, language: 'hi' });
    expect(answer.ideas.length).toBeGreaterThan(0);
    expect(answer.ideas.length).toBeLessThanOrEqual(3);
    expect(answer.confidence).toBeGreaterThan(0);
    expect(answer.reasons).toContain('calculator');
    for (const idea of answer.ideas) expect(idea.peoplePerVariant).toBeGreaterThan(0);
    expect(answer.ideas[0].hypothesis).toMatch(/[ऀ-ॿ]/);
    const sent = fake.requests.at(-1)!;
    expect(sent.purpose).toBe('suggest.test_ideas');
    const prompt = sent.messages.map((message) => message.content).join('\n');
    expect(prompt).toContain('<data label="test_figures">');
    expect(prompt).not.toMatch(/@example\.|\+91|\+971/);
    const logged = (await asAdmin((client) => client.query(`SELECT agent, target_type, status, proposed FROM ai.suggestions WHERE id = $1`, [answer.suggestionId]))).rows[0];
    expect(logged).toMatchObject({ agent: 'analyst', target_type: 'test_ideas', status: 'proposed' });
    expect(logged.proposed.ideas).toHaveLength(answer.ideas.length);
    const call = (await asAdmin((client) => client.query(`SELECT purpose, outcome FROM ai.calls WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`, [LOTUS_ID]))).rows[0];
    expect(call).toMatchObject({ purpose: 'suggest.test_ideas', outcome: 'ok' });
    const testsAfter = Number((await asAdmin((client) => client.query(`SELECT (SELECT count(*) FROM campaigns.ab_tests WHERE tenant_id = $1) + (SELECT count(*) FROM experiments.tests WHERE tenant_id = $1) AS n`, [LOTUS_ID]))).rows[0].n);
    expect(testsAfter).toBe(testsBefore);
  });

  it('for a campaign: A/B ideas only; another company’s campaign is not found', async () => {
    const campaign = (await asAdmin((client) => client.query(`SELECT id FROM campaigns.campaigns WHERE tenant_id = $1 AND brand_id IS NOT NULL LIMIT 1`, [LOTUS_ID]))).rows[0].id as string;
    const answer = (await manager.post('/v1/experiments/ideas').send({ campaignId: campaign, language: 'en' }).expect(200)).body;
    expect(answer.ideas.every((idea: { kind: string }) => ['subject', 'content', 'send_time', 'offer', 'multivariate'].includes(idea.kind))).toBe(true);
    const other = (await asAdmin((client) => client.query(`SELECT id FROM campaigns.campaigns WHERE tenant_id <> $1 LIMIT 1`, [LOTUS_ID]))).rows[0]?.id as string | undefined;
    if (other) await manager.post('/v1/experiments/ideas').send({ campaignId: other }).expect(404);
  });

  it('AI off or over budget: rule-based ideas, labelled as such', async () => {
    app.get(AiProviderHolder).use();
    const off = (await manager.post('/v1/experiments/ideas').send({ language: 'ar' }).expect(200)).body;
    expect(off).toMatchObject({ source: 'rules', fallback: 'ai_off', confidence: null, reasons: ['rules'] });
    expect(off.ideas.length).toBeGreaterThan(0);
    expect(off.ideas[0].hypothesis).toMatch(/[؀-ۿ]/);
    app.get(AiProviderHolder).use(fake);
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0) ON CONFLICT (tenant_id) DO UPDATE SET monthly_budget = EXCLUDED.monthly_budget`, [LOTUS_ID]));
    const over = (await manager.post('/v1/experiments/ideas').send({}).expect(200)).body;
    expect(over).toMatchObject({ source: 'rules', fallback: 'ai_budget_reached' });
  });
});
