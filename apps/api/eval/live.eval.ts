// M02-07: the live evaluation (eval/live.mjs starts it). Same golden sets and runner as pnpm test,
// but against the provider configured in .env and the development database (the sample company
// Lotus Retail, as its Owner). Prints the estimated cost first; calls the model only with --yes.
import { Test } from '@nestjs/testing';
import pg from 'pg';
import { expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AiProviderHolder } from '../src/modules/ai/ai-provider-holder.js';
import { permissionsOf } from '../src/modules/identity/permissions.js';
import { loadLocalEnv } from '../scripts/db-config.ts';
import { estimateCost, writeReport } from './report.js';
import { EVAL_AGENTS, type EvalAgent, loadGolden, runEval } from './runner.js';

const OWNER = 'owner@lotusretail.test';

it('live AI evaluation', async () => {
  loadLocalEnv();
  const agents = (process.env.EVAL_AGENTS ?? '').split(',').map((item) => item.trim()).filter(Boolean) as EvalAgent[];
  const chosen = agents.length ? agents.filter((agent) => (EVAL_AGENTS as readonly string[]).includes(agent)) : [...EVAL_AGENTS];
  // M25-08: --agents insights runs only the Ask your data benchmark (insights-live.eval.ts).
  if (!chosen.length) return;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  await app.init();
  try {
    const provider = app.get(AiProviderHolder).primary();
    const estimate = estimateCost(provider.id, provider.model, Object.fromEntries(chosen.map((agent) => [agent, loadGolden(agent)])));
    console.log(`\nAI evaluation: ${chosen.join(', ')} · provider ${provider.id} (${provider.model}) · ${estimate.cases} model cases · estimated cost about USD ${estimate.cost}`);
    if (provider.id === 'off') throw new Error('AI_PROVIDER is off (or its key is missing) in .env: nothing to evaluate.');
    if (provider.id === 'fake') console.log('Note: AI_PROVIDER is fake, so the scores say nothing about a real model.');
    if (process.env.EVAL_CONFIRMED !== '1') {
      console.log('Not run. This calls the real model and costs money: run again with --yes to go ahead.\n');
      return;
    }
    const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    const found = await admin.query<{ id: string; name: string; tenant_id: string }>(
      `SELECT u.id, u.name, m.tenant_id FROM identity.users u JOIN identity.memberships m ON m.user_id = u.id AND m.role = 'owner' WHERE u.email = $1 LIMIT 1`,
      [OWNER],
    );
    await admin.end();
    const owner = found.rows[0];
    if (!owner) throw new Error(`The sample Owner ${OWNER} is not in this database: run pnpm db:seed first.`);
    const report = await runEval({ app, company: { tenantId: owner.tenant_id, role: 'owner', userId: owner.id, userName: owner.name, permissions: permissionsOf('owner'), brandIds: null }, agents: chosen });
    const path = writeReport(report);
    console.log(`\n${report.passed ? 'Passed' : 'FAILED'} · cost USD ${report.cost} · report: ${path}`);
    for (const agent of report.agents) for (const [name, item] of Object.entries(agent.properties)) console.log(`  ${agent.agent}.${name}: ${item.passed}/${item.total} (threshold ${Math.round(item.threshold * 100)} %)${item.ok ? '' : '  BELOW'}`);
    expect(report.passed, 'an agent scored below its threshold: see the report').toBe(true);
  } finally {
    await app.close();
  }
});
