// M03 system test fixes: spend on removed lines stays in every breakdown (MF-1), the budget push
// never loses a re-queued line (CW1), cost centre codes are unique (CW2), unknown plans are 404
// (CW3), a spend source switch keeps pacing alerts (CW4), locked versions are locked in the
// database (CW5) and discarding a decided change request is a conflict (CW7).
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { PACING_ALERT, PacingService } from '../strategy/pacing.service.js';
import { FinanceSpendService } from './finance-spend.service.js';
import { costCentreCode, sum } from './spend-rules.js';
import { buildCodeMap } from './spend.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
type Line = { slotId: string; campaignName: string; period: string; channel: string; amount: string };
type Row = { key: string; committed: string; actual: string };

describe('cost centre codes (CW2)', () => {
  it('a clash never overwrites silently: the first slot is kept and the clash reported', () => {
    const plan = '91a00000-0000-4000-8000-110000000000';
    const first = { planId: plan, slotId: '11111111-1111-4111-8111-000000000007', channel: 'ads' };
    const second = { planId: plan, slotId: '22222222-2222-4222-8222-000000000007', channel: 'email' };
    const clashes: string[] = [];
    const map = buildCodeMap([first, second], (code) => clashes.push(code));
    expect(map.get(costCentreCode(plan, first.slotId))).toBe(first);
    expect(clashes).toEqual([costCentreCode(plan, first.slotId)]);
  });
});

describe('M03 system test fixes over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  const plans: string[] = [];

  const connectFinance = async () => {
    await owner.put('/v1/integrations/finance').send({ mode: 'mock', baseUrl: 'http://localhost:4000', apiKey: 'fin-good-key-1234' }).expect(200);
    await owner.post('/v1/integrations/finance/test').expect(200);
  };
  const approvedPlan = async (lines: Omit<Line, 'slotId'>[], period = { periodType: 'year', startsOn: '2026-04-01', endsOn: '2027-03-31' }) => {
    const total = sum(lines.map((line) => line.amount));
    const plan = (await manager.post('/v1/plans').send({ name: `System test ${unique()}`, ...period, total, goals: [{ metric: 'leads', target: '10' }], lines }).expect(201)).body;
    plans.push(plan.id);
    const submitted = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    await owner.post(`/v1/inbox/${submitted.version.inboxRequestId}/approve`).send({}).expect(200);
    return (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body as { id: string; version: { id: string; lines: Line[] } };
  };
  const entry = async (planId: string, slotId: string, amount: string, status = 'actual', date = '2026-10-10') =>
    (await manager.post('/v1/spend/entries').send({ date, amount, vendor: `Vendor ${unique()}`, status, planId, slotId }).expect(201)).body.id as string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  });
  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = $1 AND status = 'awaiting_approval'`, [PACING_ALERT]);
      await client.query(`UPDATE planning.pacing_alerts SET status = 'resolved', resolved_at = now() WHERE status <> 'resolved'`);
      await client.query(`UPDATE planning.plans SET status = 'closed' WHERE id = ANY($1)`, [plans]);
      await client.query(`UPDATE spend.settings SET source = 'builtin', cursors = '{}', refreshed_at = NULL, refresh_status = 'never', refresh_reason = NULL WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'finance' AND kind = 'cost_centre_budget'`, [LOTUS_ID]);
      // Leave Lotus with Finance not connected (test files run one at a time): a leftover connection
      // breaks integrations.test's "Not connected" check whenever that file runs after this one.
      await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance')`, [LOTUS_ID]);
      await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID]);
    });
    app.get(PacingService).testToday = null;
    vi.restoreAllMocks();
    await app?.close();
  });

  it('MF-1: spend on a removed line stays in every breakdown to the paisa, is listed to re-tag, and the change warns', async () => {
    const plan = await approvedPlan([
      { period: 'Q3', campaignName: 'Keep', channel: 'ads', amount: '200000' },
      { period: 'Q4', campaignName: 'Drop', channel: 'email', amount: '150000' },
    ]);
    const [keep, drop] = plan.version.lines;
    // The report's scenario: four entries, 1,38,601.60 in all, on the line that is then removed.
    const dropped = [];
    for (const amount of ['34650.40', '34650.40', '34650.40', '34650.40']) dropped.push(await entry(plan.id, drop!.slotId, amount));
    await entry(plan.id, keep!.slotId, '1000.25', 'committed');

    await manager.post(`/v1/plans/${plan.id}/change-request`).send({ reason: 'Drop the email line' }).expect(200);
    const changed = (await manager.patch(`/v1/plans/${plan.id}`).send({ lines: [{ ...keep, amount: '350000' }] }).expect(200)).body;
    expect(changed.removedLinesWithSpend).toEqual([expect.objectContaining({ slotId: drop!.slotId, committed: '0', actual: '138601.6', spent: '138601.6' })]);
    const submitted = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    const requestView = (await owner.get(`/v1/inbox/${submitted.pending.inboxRequestId}`).expect(200)).body;
    expect(JSON.stringify(requestView)).toContain('plan_removes_spent_line');
    await owner.post(`/v1/inbox/${submitted.pending.inboxRequestId}/approve`).send({}).expect(200);

    const totals = (await viewer.get(`/v1/spend/plans/${plan.id}`).expect(200)).body;
    expect(totals).toMatchObject({ committed: '1000.25', actual: '138601.6' });
    expect(totals.removedLines).toMatchObject({ key: 'removed_lines', committed: '0', actual: '138601.6', count: 4 });
    const reconciles = (rows: Row[]) => {
      expect(sum(rows.map((row) => row.committed))).toBe(totals.committed);
      expect(sum(rows.map((row) => row.actual))).toBe(totals.actual);
    };
    reconciles([...totals.byLine, totals.removedLines]);
    reconciles(totals.byQuarter);
    reconciles(totals.byChannel);
    expect(totals.byQuarter.at(-1)).toMatchObject({ key: 'removed_lines', removed: true });

    const untagged = (await viewer.get('/v1/spend/untagged').expect(200)).body.items;
    const onRemoved = untagged.filter((item: { removedLine: boolean }) => item.removedLine).map((item: { id: string }) => item.id);
    expect(onRemoved).toEqual(expect.arrayContaining(dropped));

    // Re-tagging one moves it back onto a line in force; still exact.
    await manager.post('/v1/spend/tag').send({ origin: 'entry', id: dropped[0], planId: plan.id, slotId: keep!.slotId }).expect(200);
    const after = (await viewer.get(`/v1/spend/plans/${plan.id}`).expect(200)).body;
    expect(after.removedLines).toMatchObject({ actual: '103951.2', count: 3 });
    expect(after.byLine[0].actual).toBe('34650.4');
    expect(after.actual).toBe('138601.6');

    // Pacing reports it instead of dropping it.
    const pacing = (await viewer.get(`/v1/plans/${plan.id}/pacing`).expect(200)).body;
    expect(pacing.removedLines).toMatchObject({ committed: '0', actual: '103951.2' });
  });

  it('CW3: totals of an unknown or another company’s plan are 404', async () => {
    const plan = plans[0]!;
    await desert.get(`/v1/spend/plans/${plan}`).expect(404);
    await viewer.get('/v1/spend/plans/00000000-0000-4000-8000-000000000000').expect(404);
    await viewer.get('/v1/spend/plans/not-a-plan').expect(404);
  });

  it('CW7: discarding a change request that was already decided is a conflict', async () => {
    const code = (await manager.post(`/v1/plans/${plans[0]}/change-request/discard`).send({}).expect(409)).body.error.code;
    expect(code).toBe('plan_no_change_open');
  });

  it('CW5: a direct UPDATE as whinmkt_app of an approved version, its lines or goals is refused', async () => {
    const plan = (await manager.get(`/v1/plans/${plans[0]}`).expect(200)).body;
    const superseded = await asAdmin(async (client) => (await client.query(`SELECT id FROM planning.plan_versions WHERE plan_id = $1 AND status = 'superseded'`, [plan.id])).rows[0].id as string);
    const db = new pg.Client({ connectionString: process.env.DATABASE_APP_URL });
    await db.connect();
    const refused = async (sql: string, params: unknown[]) => {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      await expect(db.query(sql, params)).rejects.toThrow(/locked/);
      await db.query('ROLLBACK');
    };
    try {
      for (const version of [plan.version.id, superseded]) {
        await refused('UPDATE planning.plan_versions SET total_amount = 1 WHERE id = $1', [version]);
        await refused('UPDATE planning.budget_lines SET amount = 1 WHERE version_id = $1', [version]);
        await refused('UPDATE planning.goals SET target_value = 1 WHERE version_id = $1', [version]);
        await refused(`UPDATE planning.plan_versions SET status = 'draft' WHERE id = $1`, [version]);
      }
      // The only transition allowed: approved → superseded with nothing else changed.
      await refused(`UPDATE planning.plan_versions SET status = 'superseded', tax_note = 'x' WHERE id = $1`, [plan.version.id]);
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      expect((await db.query(`UPDATE planning.plan_versions SET status = 'superseded' WHERE id = $1`, [plan.version.id])).rowCount).toBe(1);
      await db.query('ROLLBACK');
    } finally {
      await db.end();
    }
  });

  it('CW2: a new slot whose cost centre code is taken gets another id', async () => {
    const draft = (await manager.post('/v1/plans').send({ name: `Codes ${unique()}`, periodType: 'year', startsOn: '2026-04-01', endsOn: '2027-03-31', total: '100', goals: [], lines: [{ period: 'Q3', campaignName: 'One', channel: 'ads', amount: '100' }] }).expect(201)).body;
    const taken = draft.version.lines[0].slotId as string;
    const clashing = `ffffffff-ffff-4fff-8fff-ffff${taken.replaceAll('-', '').slice(-8)}`;
    const slot = await asAdmin(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO planning.budget_lines (id, tenant_id, version_id, position, period, campaign_name, channel, amount) VALUES ($1, $2, $3, 9, 'Q3', 'Two', 'email', 0) RETURNING slot_id`,
        [clashing, LOTUS_ID, draft.version.id],
      );
      return rows[0].slot_id as string;
    });
    expect(slot).not.toBe(clashing);
    expect(costCentreCode(draft.id, slot)).not.toBe(costCentreCode(draft.id, taken));
  });

  it('CW1: a line queued again while it is being sent is sent again (never marked Synced on the old amount)', async () => {
    await connectFinance();
    const plan = await approvedPlan([{ period: 'Q3', campaignName: 'Push', channel: 'ads', amount: '5000' }]);
    const slotId = plan.version.lines[0]!.slotId;
    const integrations = app.get(IntegrationsService);
    const real = integrations.finance.bind(integrations);
    let requeued = false;
    vi.spyOn(integrations, 'finance').mockImplementation(async (tenantId: string) => {
      const link = await real(tenantId);
      const create = link.createCostCentreBudget.bind(link);
      link.createCostCentreBudget = async (input) => {
        const made = await create(input);
        if (!requeued) {
          requeued = true;
          // A change approved meanwhile queues the line again with a new amount.
          await asAdmin((client) => client.query(`UPDATE spend.finance_budgets SET amount = 7000.5, status = 'pending', updated_at = now() WHERE slot_id = $1`, [slotId]));
        }
        return made;
      };
      return link;
    });
    await app.get(FinanceSpendService).pushBudgets(LOTUS_ID);
    vi.mocked(integrations.finance).mockRestore();
    const row = await asAdmin(async (client) => (await client.query(`SELECT status, amount::text FROM spend.finance_budgets WHERE slot_id = $1`, [slotId])).rows[0]);
    expect(row).toMatchObject({ status: 'synced', amount: '7000.5000' });
    const sent = await asAdmin(async (client) => (await client.query(`SELECT data FROM integrations.mock_records WHERE tenant_id = $1 AND kind = 'cost_centre_budget' AND external_id = $2`, [LOTUS_ID, slotId])).rows);
    expect(sent).toHaveLength(1);
    expect(sent[0].data.amount.amount).toBe('7000.50');
  });

  it('CW4: switching the spend source and back keeps the acknowledged alert (no new notice)', async () => {
    const pacing = app.get(PacingService);
    pacing.testToday = '2026-10-30';
    const plan = await approvedPlan([{ period: 'Q3', campaignName: 'Switch', channel: 'ads', amount: '10000' }], { periodType: 'custom', startsOn: '2026-10-01', endsOn: '2026-12-31' });
    await entry(plan.id, plan.version.lines[0]!.slotId, '8500', 'committed', '2026-10-20');
    const alerts = () => asAdmin(async (client) => (await client.query(`SELECT id, level, status, resolved_reason, inbox_request_id FROM planning.pacing_alerts WHERE plan_id = $1`, [plan.id])).rows);
    await pacing.check(LOTUS_ID);
    const [raised] = await alerts();
    expect(raised).toMatchObject({ level: 'used_80', status: 'open' });
    await manager.post(`/v1/inbox/${raised.inbox_request_id}/approve`).send({}).expect(200);

    await owner.post('/v1/spend/source').send({ source: 'finance' }).expect(200);
    await pacing.check(LOTUS_ID);
    expect(await alerts()).toEqual([expect.objectContaining({ id: raised.id, status: 'resolved', resolved_reason: 'source_switch' })]);

    await owner.post('/v1/spend/source').send({ source: 'builtin' }).expect(200);
    await pacing.check(LOTUS_ID);
    expect(await alerts()).toEqual([expect.objectContaining({ id: raised.id, status: 'acknowledged', resolved_reason: null, inbox_request_id: raised.inbox_request_id })]);
    const notices = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM inbox.requests WHERE type = $1 AND record_id = $2`, [PACING_ALERT, plan.id])).rows[0]);
    expect(notices?.n ?? 1).toBe(1);
  });
});
