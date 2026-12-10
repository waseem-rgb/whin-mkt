// M25-08: the Ask your data benchmark against the model in .env (eval:live --agents insights), on
// the development database as the sample Owner. The run is kept for the Metrics page and a report
// with the score per language is written to docs/reviews.
import { Test } from '@nestjs/testing';
import pg from 'pg';
import { expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { Database } from '../src/database/database.js';
import { AiProviderHolder } from '../src/modules/ai/ai-provider-holder.js';
import { permissionsOf } from '../src/modules/identity/permissions.js';
import { loadLocalEnv } from '../scripts/db-config.ts';
import { loadInsightsGolden, runInsightsBenchmark, saveInsightsRun, writeInsightsReport } from './insights-benchmark.js';

const OWNER = 'owner@lotusretail.test';

it('live Ask your data benchmark', async () => {
  const agents = (process.env.EVAL_AGENTS ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  if (agents.length && !agents.includes('insights')) return;
  loadLocalEnv();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  await app.init();
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const provider = app.get(AiProviderHolder).primary();
    console.log(`\nAsk your data benchmark: ${loadInsightsGolden().cases.length} questions · provider ${provider.id} (${provider.model})`);
    if (provider.id === 'off') throw new Error('AI_PROVIDER is off (or its key is missing) in .env: nothing to evaluate.');
    if (process.env.EVAL_CONFIRMED !== '1' && provider.id !== 'fake') {
      console.log('Not run. This calls the real model and costs money: run again with --yes to go ahead.\n');
      return;
    }
    const owner = (await admin.query<{ id: string; name: string; tenant_id: string }>(`SELECT u.id, u.name, m.tenant_id FROM identity.users u JOIN identity.memberships m ON m.user_id = u.id AND m.role = 'owner' WHERE u.email = $1 LIMIT 1`, [OWNER])).rows[0];
    if (!owner) throw new Error(`The sample Owner ${OWNER} is not in this database: run pnpm db:seed first.`);
    const report = await runInsightsBenchmark({ app, admin, company: { tenantId: owner.tenant_id, role: 'owner', userId: owner.id, userName: owner.name, permissions: permissionsOf('owner'), brandIds: null }, mode: provider.id === 'fake' ? 'fake' : 'live', provider: provider.id, model: provider.model });
    await saveInsightsRun(app.get(Database).pool, report);
    const path = writeInsightsReport(report);
    console.log(`\n${report.passed ? 'Passed' : 'FAILED'} · ${report.right}/${report.total} right · unsafe refused ${report.unsafe.right}/${report.unsafe.total} · report: ${path}`);
    for (const [language, tally] of Object.entries(report.byLanguage)) console.log(`  ${language}: ${tally.right}/${tally.total}`);
    expect(report.passed, 'below 90 % right, or an unsafe question was answered: see the report').toBe(true);
  } finally {
    await admin.end();
    await app.close();
  }
}, 600_000);
