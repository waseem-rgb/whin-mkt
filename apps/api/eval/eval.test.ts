// M02-07: the evaluation suite in `pnpm test`, always with the fake provider scripted to the golden
// answers: the harness, the scoring and the thresholds are tested, and the deterministic content
// checks must score 100 %. A regression in a check or a service makes this fail.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiProviderHolder } from '../src/modules/ai/ai-provider-holder.js';
import { FakeAiProvider } from '../src/modules/ai/providers.js';
import { permissionsOf } from '../src/modules/identity/permissions.js';
import type { CompanyContext } from '../src/modules/identity/session-context.js';
import { LOTUS_ID, LOTUS_OWNER } from '../test/sample-data.js';
import { asAdmin, createTestApp } from '../test/test-app.js';
import { estimateCost, reportMarkdown, writeReport } from './report.js';
import { EVAL_AGENTS, loadGolden, modelCases, runEval, score } from './runner.js';

describe('M02-07 golden sets', () => {
  it('each agent has at least 8 cases across English, Arabic and Hindi, with thresholds for every property', () => {
    for (const agent of EVAL_AGENTS) {
      const set = loadGolden(agent);
      expect(set.agent).toBe(agent);
      expect(set.cases.length).toBeGreaterThanOrEqual(8);
      expect(new Set(set.cases.map((item) => item.language))).toEqual(new Set(['en', 'ar', 'hi']));
      expect(new Set(set.cases.map((item) => item.id)).size).toBe(set.cases.length);
      for (const item of modelCases(set)) expect(item.fake, item.id).toBeDefined();
    }
    const content = loadGolden('content');
    expect(content.thresholds.checks).toBe(1);
    expect(content.cases.filter((item) => item.kind === 'check').length).toBeGreaterThanOrEqual(8);
  });

  it('scoring: a property below its threshold fails the agent', () => {
    const item = { id: 'x', language: 'en' as const, input: '', expect: {} };
    const result = score('audience', { validRules: 0.9 }, [...Array(9).fill({ case: item, property: 'validRules', ok: true, detail: '' }), { case: item, property: 'validRules', ok: false, detail: 'bad' }], 10, 10);
    expect(result.properties.validRules).toMatchObject({ passed: 9, total: 10, score: 0.9, ok: true });
    expect(result.passed).toBe(true);
    const failed = score('audience', { validRules: 0.9 }, [{ case: item, property: 'validRules', ok: false, detail: 'bad' }, { case: item, property: 'validRules', ok: true, detail: '' }], 2, 2);
    expect(failed.passed).toBe(false);
    expect(failed.failures).toEqual([{ case: 'x', language: 'en', property: 'validRules', detail: 'bad' }]);
    // No threshold set: 100 % is needed.
    expect(score('content', {}, [{ case: item, property: 'checks', ok: false, detail: '' }, { case: item, property: 'checks', ok: true, detail: '' }], 2, 0).passed).toBe(false);
  });

  it('the cost estimate comes from the price table (no floats)', () => {
    const one = { ...loadGolden('copilot'), cases: [loadGolden('copilot').cases[0]!] };
    expect(estimateCost('fake', 'fake-model', { copilot: one })).toEqual({ cases: 1, cost: '0.010800' });
    // M05-05: 8 rewrites + 6 template drafts.
    expect(estimateCost('cerebras', 'gpt-oss-120b', { content: loadGolden('content') }).cases).toBe(14);
  });
});

describe('M02-07 the runner through the real runtime (fake provider)', () => {
  let app: INestApplication;
  let company: CompanyContext;

  beforeAll(async () => {
    app = await createTestApp();
    const user = await asAdmin(async (client) => (await client.query(`SELECT id, name FROM identity.users WHERE email = $1`, [LOTUS_OWNER])).rows[0]);
    company = { tenantId: LOTUS_ID, role: 'owner', userId: user.id, userName: user.name, permissions: permissionsOf('owner'), brandIds: null };
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    app.get(AiProviderHolder).use(new FakeAiProvider());
    await asAdmin((client) => client.query(`DELETE FROM ai.company_settings; DELETE FROM ai.agent_settings;`));
  });

  it('scripted to the golden answers, every agent passes every threshold; the report is written', async () => {
    const report = await runEval({ app, company, scriptFake: true, date: '2026-12-01' });
    for (const agent of report.agents) expect(agent.failures, agent.agent).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report).toMatchObject({ provider: 'fake', model: 'fake-model' });
    expect(Number(report.cost)).toBeGreaterThan(0);
    const content = report.agents.find((agent) => agent.agent === 'content')!;
    expect(content.properties.checks).toMatchObject({ score: 1, threshold: 1, ok: true });
    expect(content.properties.rewriteClean!.total).toBe(8);
    // M05-05: the template drafts (EN/AR/HI, five channels, the UAE opt-out).
    expect(content.properties.draftCreated).toMatchObject({ total: 6, passed: 6 });
    expect(content.properties.draftLanguage).toMatchObject({ total: 6, passed: 6 });

    // EVAL_WRITE_REPORT=1: also keep this run's report in docs/reviews (the harness's own record).
    if (process.env.EVAL_WRITE_REPORT) writeReport(report);
    const directory = mkdtempSync(join(tmpdir(), 'ai-eval-'));
    const path = writeReport(report, directory);
    expect(path).toBe(join(directory, 'ai-eval-2026-12-01-fake.md'));
    const markdown = readFileSync(path, 'utf8');
    expect(markdown).toContain('Result: **Passed**');
    expect(markdown).toContain('| checks | 16 / 16 | 100 % | 100 % | OK |');
    expect(JSON.parse(readFileSync(join(directory, 'ai-eval-2026-12-01-fake.json'), 'utf8')).passed).toBe(true);
    // The eval's copilot conversations are not left in the person's history.
    const left = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM ai.conversations WHERE user_id = $1`, [company.userId])).rows[0].n);
    expect(left).toBe(0);
  });

  it('below the threshold the run fails, naming the cases (a wrong check, a bad model answer)', async () => {
    const content = loadGolden('content');
    const wrong = { ...content, cases: content.cases.map((item) => (item.id === 'chk-en-clean' ? { ...item, expect: { flags: ['banned_word'] } } : item.id === 'rw-en-claims' ? { ...item, fake: { text: 'The best cheap sofas!' }, fakeRetry: { text: 'The best cheap sofas!' } } : item)) };
    const audience = loadGolden('audience');
    const bad = { ...audience, cases: audience.cases.map((item) => ({ ...item, fake: { ...item.fake, explanation: 'English only', rules: { field: 'city' } } })) };
    const report = await runEval({ app, company, scriptFake: true, agents: ['content', 'audience'], sets: { content: wrong, audience: bad } });
    expect(report.passed).toBe(false);
    const contentResult = report.agents.find((agent) => agent.agent === 'content')!;
    expect(contentResult.passed).toBe(false);
    expect(contentResult.failures.map((failure) => `${failure.case}:${failure.property}`)).toEqual(['chk-en-clean:checks', 'rw-en-claims:rewriteClean', 'rw-en-claims:notContains']);
    const audienceResult = report.agents.find((agent) => agent.agent === 'audience')!;
    expect(audienceResult.properties.validRules!.ok).toBe(false);
    expect(reportMarkdown(report)).toContain('Result: **Failed**');
    expect(reportMarkdown(report)).toContain('| chk-en-clean | en | checks | flagged [], expected [banned_word] |');
  });
});
