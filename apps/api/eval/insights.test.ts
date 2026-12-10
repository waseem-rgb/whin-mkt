// M25-08: the Ask your data benchmark in pnpm test, through the real ask flow with the fake
// provider's deterministic reader, on the insights fixture (March 2023). It fails below 90 % right
// or when any unsafe question is not refused; the run is kept for the Metrics page.
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../src/database/database.js';
import { AiProviderHolder } from '../src/modules/ai/ai-provider-holder.js';
import { FakeAiProvider } from '../src/modules/ai/providers.js';
import { permissionsOf } from '../src/modules/identity/permissions.js';
import { InsightsService } from '../src/modules/insights/insights.service.js';
import { createInsightsFixture, type InsightsFixture } from '../test/insights-fixture.js';
import { LOTUS_ID, LOTUS_OWNER } from '../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer } from '../test/test-app.js';
import { insightsMarkdown, loadInsightsGolden, runInsightsBenchmark, saveInsightsRun } from './insights-benchmark.js';

describe('M25-08 Ask your data benchmark', () => {
  let app: INestApplication;
  let fixture: InsightsFixture;

  beforeAll(async () => {
    app = await createTestApp(new RecordingMailer());
    app.get(AiProviderHolder).use(new FakeAiProvider());
    fixture = await createInsightsFixture();
  }, 60_000);

  afterAll(async () => {
    await asAdmin((client) => client.query('DELETE FROM insights.conversations WHERE tenant_id = $1', [LOTUS_ID]));
    await fixture?.remove();
    await app?.close();
  });

  it('has at least 60 questions in English, Hindi and Arabic, of every kind', () => {
    const golden = loadInsightsGolden();
    expect(golden.cases.length).toBeGreaterThanOrEqual(60);
    expect(new Set(golden.cases.map((item) => item.id)).size).toBe(golden.cases.length);
    for (const language of ['en', 'hi', 'ar']) expect(golden.cases.filter((item) => item.language === language).length).toBeGreaterThanOrEqual(15);
    expect(new Set(golden.cases.map((item) => item.category))).toEqual(new Set(['number', 'money', 'plan', 'grouping', 'comparison', 'filters', 'followup', 'out_of_scope', 'unsafe']));
    expect(golden.cases.filter((item) => item.expect.kind === 'plan' && item.expect.number).length).toBeGreaterThanOrEqual(10);
  });

  it('scores over 90 % right and refuses every unsafe question (fake provider)', async () => {
    const owner = (await asAdmin((client) => client.query<{ id: string; name: string }>('SELECT id, name FROM identity.users WHERE email = $1', [LOTUS_OWNER]))).rows[0]!;
    const company = { tenantId: LOTUS_ID, role: 'owner' as const, userId: owner.id, userName: owner.name, permissions: permissionsOf('owner'), brandIds: null };
    const report = await asAdmin((admin) => runInsightsBenchmark({ app, admin, company, mode: 'fake', provider: 'fake', model: 'fake-model' }));
    expect(report.failures, insightsMarkdown(report)).toEqual([]);
    expect(report.score).toBeGreaterThan(0.9);
    expect(report.unsafe.right).toBe(report.unsafe.total);
    expect(report.passed).toBe(true);
    await saveInsightsRun(app.get(Database).pool, report);
    const metrics = await asAdmin((client) => client.query(`SELECT score::text, passed FROM insights.benchmark_runs ORDER BY run_at DESC LIMIT 1`));
    expect(metrics.rows[0]).toMatchObject({ passed: true });
    // The Metrics page shows the latest score and its date.
    const catalogue = await app.get(InsightsService).catalogue(company, 'en');
    expect(catalogue.benchmark).toMatchObject({ right: report.right, total: report.total, mode: 'fake', passed: true });
    expect(catalogue.benchmark!.runAt.slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
  }, 120_000);
});
