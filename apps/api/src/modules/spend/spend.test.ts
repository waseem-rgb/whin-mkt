// M03-04, M03-03: built-in spend (entries, receipts, import), totals per line/quarter/channel,
// the spend source switch (never double counted, audited), the WHIN-Finance mirror (idempotent,
// matched by tag, untagged + tagging, refresh timer and on demand, exact to the paisa), budget sync
// to Finance (on approval and change request, idempotent across link off/on, errors + retry),
// plan ROI from the source, permissions and company isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { FinanceSpendService } from './finance-spend.service.js';
import { costCentreCode, readAmount, readDate, receiptType, sum } from './spend-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const PDF = Buffer.from('%PDF-1.4\n% test receipt\n%%EOF\n', 'latin1');
const SEEDED_PLAN = '91a00000-0000-4000-8000-110000000000';
const seededLine = (n: number) => `91a00000-0000-4000-8000-41${String(n).padStart(10, '0')}`;

describe('Spend rules (M03-04)', () => {
  it('amounts are exact: grouping ignored, extra non-zero decimals refused, never rounded', () => {
    expect(readAmount('1,18,000.00', 'INR')).toBe('118000');
    expect(readAmount('36250.50', 'AED')).toBe('36250.5');
    expect(readAmount('10.005', 'INR')).toBeNull();
    expect(readAmount('10.0000', 'INR')).toBe('10');
    expect(readAmount('-5', 'INR')).toBeNull();
    expect(readAmount('1e5', 'INR')).toBeNull();
    expect(sum(['0.1', '0.2', '1199999.7'])).toBe('1200000');
  });

  it('dates, receipt types and the cost centre code', () => {
    expect(readDate('2026-10-05')).toBe('2026-10-05');
    expect(readDate('5/10/2026')).toBe('2026-10-05');
    expect(readDate('2026-02-30')).toBeNull();
    expect(receiptType(PDF)).toBe('application/pdf');
    expect(receiptType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(receiptType(Buffer.from('GIF89a'))).toBeNull();
    expect(costCentreCode(SEEDED_PLAN, seededLine(2))).toBe('mkt-00000000-00000002');
  });
});

describe('Budget & spend over the API (M03-04, M03-03)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desertOwner: request.Agent;
  let finance: FinanceSpendService;

  const connectFinance = async (key = 'fin-good-key-1234') => {
    await owner.put('/v1/integrations/finance').send({ mode: 'mock', baseUrl: 'http://localhost:4000', apiKey: key }).expect(200);
    await owner.post('/v1/integrations/finance/test').expect(200);
  };
  /** "Switching the link off": any change to the settings makes it Not connected until tested again. */
  const disconnectFinance = async () => {
    await owner.put('/v1/integrations/finance').send({ mode: 'mock', baseUrl: 'http://localhost:4000', apiKey: `fin-other-key-${unique()}` }).expect(200);
  };
  const approvedPlan = async (lines: { period: string; campaignName: string; channel: string; amount: string }[]) => {
    const total = sum(lines.map((line) => line.amount));
    const plan = (await manager.post('/v1/plans').send({ name: `Spend plan ${unique()}`, periodType: 'year', startsOn: '2026-04-01', endsOn: '2027-03-31', total, goals: [{ metric: 'roi', target: '100' }], lines }).expect(201)).body;
    const submitted = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    await owner.post(`/v1/inbox/${submitted.version.inboxRequestId}/approve`).send({}).expect(200);
    return (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body;
  };
  const mockSum = (kinds: string[]) =>
    asAdmin(async (client) => {
      const { rows } = await client.query(
        `SELECT data->'total'->>'amount' AS amount FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'finance' AND kind = ANY($2) AND data->>'status' NOT IN ('void', 'cancelled', 'draft')`,
        [LOTUS_ID, kinds],
      );
      return sum(rows.map((row) => row.amount));
    });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    finance = app.get(FinanceSpendService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
  });
  afterAll(async () => {
    // Leave Lotus as the seed made it: built-in spend, Finance not connected, the sample mock data.
    await asAdmin(async (client) => {
      await client.query(`UPDATE spend.settings SET source = 'builtin', cursors = '{}', refreshed_at = NULL, refresh_status = 'never', refresh_reason = NULL WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'finance' AND (external_id LIKE 'test-%' OR kind = 'cost_centre_budget')`, [LOTUS_ID]);
      // Webhook events received during the run point at the connection: remove them first, or the
      // delete fails and the leftover connection breaks integrations.test when it runs later.
      await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance')`, [LOTUS_ID]);
      await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID]);
    });
    await app?.close();
  });

  it('built-in entries: create with checks, change, remove; every change audited', async () => {
    const bad = await manager.post('/v1/spend/entries').send({ date: '2026-13-01', amount: '10.123', vendor: '', channel: 'tv', status: 'paid', planId: SEEDED_PLAN, slotId: '91a00000-0000-4000-8000-419999999999' }).expect(400);
    const fields = bad.body.error.fields.map((f: { field: string; code: string }) => `${f.field}:${f.code}`);
    expect(fields).toEqual(expect.arrayContaining(['date:field_invalid', 'amount:spend_amount_invalid', 'vendor:field_required', 'channel:invalid_choice', 'status:invalid_choice', 'slotId:invalid_choice']));
    const entry = (await manager
      .post('/v1/spend/entries')
      .send({ date: '2026-10-15', amount: '25,000.75', vendor: 'Test vendor', description: 'Banner ads', channel: 'ads', status: 'actual', planId: SEEDED_PLAN, slotId: seededLine(2), originalCurrency: 'USD', originalAmount: '300.01', rateNote: '1 USD = 83.34 INR' })
      .expect(201)).body;
    expect(entry).toMatchObject({ amount: '25000.75', currency: 'INR', status: 'actual', counted: true, original: { currency: 'USD', amount: '300.01' }, line: { campaignName: 'Diwali offer', channel: 'ads', code: 'mkt-00000000-00000002' } });
    const changed = (await manager.patch(`/v1/spend/entries/${entry.id}`).send({ amount: '25000.70', status: 'committed', planId: null, slotId: null }).expect(200)).body;
    expect(changed).toMatchObject({ amount: '25000.7', status: 'committed', planId: null, line: null });
    await manager.post(`/v1/spend/entries/${entry.id}/remove`).expect(200);
    expect((await viewer.get('/v1/spend/entries').expect(200)).body.items.some((item: { id: string }) => item.id === entry.id)).toBe(false);
    const audit = (await owner.get(`/v1/audit?recordType=spend_entry&recordId=${entry.id}`).expect(200)).body;
    expect(audit.items.map((item: { action: string }) => item.action)).toEqual(expect.arrayContaining(['create', 'update', 'delete']));
  });

  it('receipts: PDF/JPG/PNG up to 5 MB, attached and downloaded', async () => {
    expect((await manager.post('/v1/spend/receipts').send({ fileName: 'x.gif', content: Buffer.from('GIF89a....').toString('base64') }).expect(400)).body.error.code).toBe('spend_receipt_type');
    const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
    expect((await manager.post('/v1/spend/receipts').send({ fileName: 'big.pdf', content: big.toString('base64') }).expect(400)).body.error.code).toBe('spend_receipt_too_large');
    const receipt = (await manager.post('/v1/spend/receipts').send({ fileName: 'bill.pdf', content: PDF.toString('base64') }).expect(201)).body;
    expect(receipt).toMatchObject({ contentType: 'application/pdf', size: PDF.length });
    const entry = (await manager.post('/v1/spend/entries').send({ date: '2026-10-16', amount: '100', vendor: 'Receipt test', receiptId: receipt.id }).expect(201)).body;
    expect(entry.receipt).toMatchObject({ id: receipt.id, fileName: 'bill.pdf' });
    const file = await viewer.get(`/v1/spend/receipts/${receipt.id}`).buffer(true).expect(200);
    expect(Buffer.from(file.body).equals(PDF)).toBe(true);
    await desertOwner.get(`/v1/spend/receipts/${receipt.id}`).expect(404);
    await manager.post(`/v1/spend/entries/${entry.id}/remove`).expect(200);
  });

  it('import is all-or-nothing, with row errors; amounts are exact', async () => {
    const csv = (rows: string[]) => Buffer.from(['Date,Amount,Vendor,Description,Channel,Status,Budget line', ...rows].join('\n')).toString('base64');
    const badRows = ['2026-10-01,"1,000.50",Imported A,Flyers,email,actual,mkt-00000000-00000000', '2026-10-02,99.999,Imported B,,ads,committed,', '2026-10-03,500,Imported C,,ads,actual,mkt-ffffffff-ffffffff'];
    const draft = (await manager.post('/v1/spend/imports').send({ fileName: 'spend.csv', content: csv(badRows) }).expect(201)).body;
    expect(draft.suggested).toMatchObject({ Date: 'date', Amount: 'amount', Vendor: 'vendor', 'Budget line': 'budgetLine' });
    const preview = (await manager.post(`/v1/spend/imports/${draft.id}/preview`).send({}).expect(200)).body;
    expect(preview).toMatchObject({ rows: 3, valid: 1, errorCount: 2 });
    expect(preview.errors.map((e: { column: string; code: string }) => `${e.column}:${e.code}`)).toEqual(['Amount:spend_amount_invalid', 'Budget line:invalid_choice']);
    const before = (await viewer.get('/v1/spend/entries?q=Imported').expect(200)).body.items.length;
    expect((await manager.post(`/v1/spend/imports/${draft.id}/commit`).send({}).expect(400)).body.error.code).toBe('import_has_errors');
    expect((await viewer.get('/v1/spend/entries?q=Imported').expect(200)).body.items.length).toBe(before);
    const good = (await manager.post('/v1/spend/imports').send({ fileName: 'spend.csv', content: csv([badRows[0]!, '2026-10-02,99.99,Imported B,,ads,committed,']) }).expect(201)).body;
    expect((await manager.post(`/v1/spend/imports/${good.id}/commit`).send({}).expect(200)).body).toMatchObject({ created: 2, total: '1100.49', currency: 'INR' });
    const imported = (await viewer.get('/v1/spend/entries?q=Imported').expect(200)).body.items;
    expect(imported.find((item: { vendor: string }) => item.vendor === 'Imported A')).toMatchObject({ amount: '1000.5', imported: true, line: { campaignName: 'Diwali offer', channel: 'email' } });
    for (const item of imported) await manager.post(`/v1/spend/entries/${item.id}/remove`).expect(200);
  });

  it('totals per line, quarter and channel are exact (built-in source)', async () => {
    const plan = await approvedPlan([
      { period: 'Q3', campaignName: 'Totals A', channel: 'email', amount: '1000.10' },
      { period: 'Q4', campaignName: 'Totals B', channel: 'email', amount: '2000' },
    ]);
    const [a, b] = plan.version.lines;
    const add = (amount: string, status: string, slotId: string) => manager.post('/v1/spend/entries').send({ date: '2026-11-01', amount, vendor: 'Totals', status, planId: plan.id, slotId }).expect(201);
    await add('100.05', 'actual', a.slotId);
    await add('0.05', 'actual', a.slotId);
    await add('200', 'committed', a.slotId);
    await add('1999.99', 'actual', b.slotId);
    const totals = (await viewer.get(`/v1/spend/plans/${plan.id}`).expect(200)).body;
    expect(totals).toMatchObject({ source: 'builtin', budget: '3000.1', committed: '200', actual: '2100.09', remaining: '700.01' });
    expect(totals.byLine.map((line: { actual: string; committed: string; remaining: string }) => [line.actual, line.committed, line.remaining])).toEqual([
      ['100.1', '200', '700'],
      ['1999.99', '0', '0.01'],
    ]);
    expect(totals.byQuarter.map((q: { key: string; actual: string }) => `${q.key}:${q.actual}`)).toEqual(['Q3:100.1', 'Q4:1999.99']);
    expect(totals.byChannel).toEqual([expect.objectContaining({ key: 'email', budget: '3000.1', actual: '2100.09', committed: '200' })]);
    // The plan's ROI now uses spend from the source (no longer "no spend yet").
    const roi = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body.progress[0];
    expect(roi.source).not.toBe('no_spend_yet');
    expect(roi.value).not.toBeNull();
  });

  it('permissions and company isolation', async () => {
    await marketer.post('/v1/spend/entries').send({ date: '2026-10-01', amount: '1', vendor: 'x' }).expect(403);
    await viewer.post('/v1/spend/entries').send({ date: '2026-10-01', amount: '1', vendor: 'x' }).expect(403);
    await agency.get('/v1/spend/overview').expect(403);
    await agency.get('/v1/spend/entries').expect(403);
    await viewer.post('/v1/spend/source').send({ source: 'builtin' }).expect(403);
    await marketer.post('/v1/spend/refresh').expect(403);
    const lotusEntries = (await viewer.get('/v1/spend/entries').expect(200)).body.items;
    expect(lotusEntries.length).toBeGreaterThan(0);
    const desert = (await desertOwner.get('/v1/spend/entries').expect(200)).body;
    // M13-01: Desert Bloom's only spend is its sample Meta ad account's synced days (read only).
    expect(desert.items.filter((item: { synced: boolean }) => !item.synced)).toEqual([]);
    await desertOwner.patch(`/v1/spend/entries/${lotusEntries[0].id}`).send({ amount: '1' }).expect(404);
    await desertOwner.post('/v1/spend/tag').send({ origin: 'entry', id: lotusEntries[0].id, planId: null, slotId: null }).expect(404);
    expect((await desertOwner.get('/v1/spend/overview').expect(200)).body.plan.untagged).toEqual({ committed: '0', actual: '0' });
  });

  it('switching to WHIN-Finance needs a Connected link, pulls exact amounts, never double counts, and is audited', async () => {
    await disconnectFinance();
    expect((await owner.post('/v1/spend/source').send({ source: 'finance' }).expect(409)).body.error.code).toBe('spend_finance_not_connected');
    const builtin = (await viewer.get(`/v1/spend/plans/${SEEDED_PLAN}`).expect(200)).body;
    expect(builtin.source).toBe('builtin');
    // M13 (WD-183): the Diwali ads line also holds the synced ad spend of the campaigns mapped to Diwali.
    const synced = await asAdmin(
      async (client) => (await client.query<{ total: string }>(`SELECT coalesce(sum(amount), 0)::text AS total FROM spend.entries WHERE tenant_id = $1 AND slot_id = $2 AND ads_campaign_id IS NOT NULL AND NOT removed`, [LOTUS_ID, builtin.byLine[2].slotId])).rows[0]!.total,
    );
    const builtinActual = sum(['118000', synced]);
    expect(Number(synced)).toBeGreaterThan(0);
    expect(builtin.byLine[2]).toMatchObject({ actual: builtinActual, committed: '95000' });
    await connectFinance();
    const switched = (await owner.post('/v1/spend/source').send({ source: 'finance' }).expect(200)).body;
    expect(switched).toMatchObject({ source: 'finance', refreshStatus: 'ok' });
    expect(switched.refreshedAt).toBeTruthy();
    const fromFinance = (await viewer.get(`/v1/spend/plans/${SEEDED_PLAN}`).expect(200)).body;
    // Diwali ads line: bill-1 (118000) + card-1 (45000) actual; PO-1 250000 less its bill 118000 committed.
    expect(fromFinance.byLine[2]).toMatchObject({ actual: '163000', committed: '132000' });
    expect(fromFinance.byLine[0]).toMatchObject({ actual: '64900', committed: '0' });
    // Every actual figure, tagged or not, adds up to the mock's bills + card spend to the paisa.
    expect(sum([fromFinance.actual, fromFinance.untagged.actual])).toBe(await mockSum(['bill', 'card_spend']));
    // Built-in entries are kept and labelled, not counted.
    const entries = (await viewer.get('/v1/spend/entries').expect(200)).body;
    expect(entries).toMatchObject({ counted: false, source: 'finance' });
    expect(entries.items.length).toBeGreaterThan(0);
    // Back to built in: exactly the built-in figures again.
    await owner.post('/v1/spend/source').send({ source: 'builtin' }).expect(200);
    expect((await viewer.get(`/v1/spend/plans/${SEEDED_PLAN}`).expect(200)).body.byLine[2]).toMatchObject({ actual: builtinActual, committed: '95000' });
    const audit = (await owner.get('/v1/audit?recordType=spend_source').expect(200)).body.items;
    expect(audit.slice(0, 2).map((item: { after: { source: string } }) => item.after.source)).toEqual(['builtin', 'finance']);
    await owner.post('/v1/spend/source').send({ source: 'finance' }).expect(200);
  });

  it('the Finance mirror is idempotent; untagged items can be tagged, and a refresh keeps the tag', async () => {
    const count = () => asAdmin(async (client) => Number((await client.query('SELECT count(*) FROM spend.finance_items WHERE tenant_id = $1', [LOTUS_ID])).rows[0].count));
    const before = await count();
    await manager.post('/v1/spend/refresh').expect(200);
    await asAdmin((client) => client.query(`UPDATE spend.settings SET cursors = '{}' WHERE tenant_id = $1`, [LOTUS_ID]));
    await manager.post('/v1/spend/refresh').expect(200);
    expect(await count()).toBe(before);
    const untagged = (await viewer.get('/v1/spend/untagged').expect(200)).body;
    expect(untagged.source).toBe('finance');
    const card = untagged.items.find((item: { reference: string; costCentreCode: string | null }) => item.reference.startsWith('EXP-') && item.costCentreCode === 'MKT-01');
    expect(card).toBeTruthy();
    await viewer.post('/v1/spend/tag').send({ origin: 'finance', id: card.id, planId: SEEDED_PLAN, slotId: seededLine(5) }).expect(403);
    await manager.post('/v1/spend/tag').send({ origin: 'finance', id: card.id, planId: SEEDED_PLAN, slotId: seededLine(5) }).expect(200);
    await asAdmin((client) => client.query(`UPDATE spend.settings SET cursors = '{}' WHERE tenant_id = $1`, [LOTUS_ID]));
    await manager.post('/v1/spend/refresh').expect(200);
    const totals = (await viewer.get(`/v1/spend/plans/${SEEDED_PLAN}`).expect(200)).body;
    expect(totals.byLine[5].actual).toBe(card.amount);
    expect((await viewer.get('/v1/spend/untagged').expect(200)).body.items.some((item: { id: string }) => item.id === card.id)).toBe(false);
    expect((await owner.get('/v1/audit?recordType=finance_spend').expect(200)).body.items.some((item: { action: string }) => item.action === 'update')).toBe(true);
  });

  it('the 15-minute refresh and amounts that would lose a paisa', async () => {
    const add = (id: string, amount: string) =>
      asAdmin((client) =>
        client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'finance', 'card_spend', $2, $3) ON CONFLICT (tenant_id, system, kind, external_id) DO UPDATE SET data = EXCLUDED.data, seq = nextval('integrations.mock_records_seq_seq')`, [
          LOTUS_ID,
          id,
          JSON.stringify({ id, number: 'EXP-TEST', status: 'posted', date: '2026-11-20', total: { amount, currency: 'INR' }, costCentreCode: costCentreCode(SEEDED_PLAN, seededLine(4)), marketingReference: null, merchant: 'Test merchant', cardLast4: '4242', updatedAt: '2026-11-20T00:00:00Z' }),
        ]),
      );
    const before = (await viewer.get(`/v1/spend/plans/${SEEDED_PLAN}`).expect(200)).body.byLine[4].actual;
    await add('test-card-1', '1234.56');
    await finance.tick();
    expect((await viewer.get(`/v1/spend/plans/${SEEDED_PLAN}`).expect(200)).body.byLine[4].actual).toBe(sum([before, '1234.56']));
    await add('test-card-2', '10.005');
    const failed = (await manager.post('/v1/spend/refresh').expect(200)).body;
    expect(failed).toMatchObject({ refreshStatus: 'failed', refreshReason: 'amount_not_exact' });
    await add('test-card-2', '10.00');
    expect((await manager.post('/v1/spend/refresh').expect(200)).body.refreshStatus).toBe('ok');
    expect((await viewer.get(`/v1/spend/plans/${SEEDED_PLAN}`).expect(200)).body.byLine[4].actual).toBe(sum([before, '1234.56', '10']));
  });

  it('budget sync: an approved plan creates Finance budgets; off/on and a change request never duplicate; errors can be retried', async () => {
    const plan = await approvedPlan([
      { period: 'Q3', campaignName: 'Sync A', channel: 'ads', amount: '5000.50' },
      { period: 'Q4', campaignName: 'Sync B FAIL-TEST', channel: 'email', amount: '4999.50' },
    ]);
    await finance.pushBudgets(LOTUS_ID);
    let lines = (await viewer.get(`/v1/spend/plans/${plan.id}`).expect(200)).body.byLine;
    expect(lines[0].sync).toMatchObject({ status: 'synced' });
    expect(lines[1].sync).toMatchObject({ status: 'failed', reason: 'finance_refused' });
    const budgets = () =>
      asAdmin(async (client) => (await client.query(`SELECT external_id, data FROM integrations.mock_records WHERE tenant_id = $1 AND kind = 'cost_centre_budget' AND external_id = ANY($2)`, [LOTUS_ID, plan.version.lines.map((line: { slotId: string }) => line.slotId)])).rows);
    let sent = await budgets();
    expect(sent).toHaveLength(1);
    expect(sent[0].data).toMatchObject({ costCentreCode: costCentreCode(plan.id, plan.version.lines[0].slotId), amount: { amount: '5000.50', currency: 'INR' }, periodStart: '2026-10-01', periodEnd: '2026-12-31' });
    const financeId = sent[0].data.id;
    // Link off: Retry is refused and the lines simply stay in WHIN-MKT; link on again: no duplicates.
    await disconnectFinance();
    expect((await manager.post(`/v1/spend/plans/${plan.id}/finance-sync`).expect(409)).body.error.code).toBe('spend_finance_not_connected');
    await connectFinance();
    // A change request renames the failing line (same slot) and changes an amount; approval syncs both.
    await manager.post(`/v1/plans/${plan.id}/change-request`).send({ reason: 'Fix the name' }).expect(200);
    const pending = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body.pending;
    await manager
      .patch(`/v1/plans/${plan.id}`)
      .send({ lines: [{ ...pending.lines[0], amount: '6000.50' }, { ...pending.lines[1], campaignName: 'Sync B', amount: '3999.50' }] })
      .expect(200);
    const submitted = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    await owner.post(`/v1/inbox/${submitted.pending.inboxRequestId}/approve`).send({}).expect(200);
    await finance.pushBudgets(LOTUS_ID);
    lines = (await viewer.get(`/v1/spend/plans/${plan.id}`).expect(200)).body.byLine;
    expect(lines.map((line: { sync: { status: string } }) => line.sync.status)).toEqual(['synced', 'synced']);
    sent = await budgets();
    expect(sent).toHaveLength(2);
    expect(sent.find((row) => row.data.id === financeId).data.amount.amount).toBe('6000.50');
    // Retry by hand repeats nothing.
    const retried = (await manager.post(`/v1/spend/plans/${plan.id}/finance-sync`).expect(200)).body;
    expect(retried.byLine.map((line: { sync: { status: string } }) => line.sync.status)).toEqual(['synced', 'synced']);
    expect(await budgets()).toHaveLength(2);
    // The seeded Desert Bloom company sees none of it.
    await desertOwner.get(`/v1/spend/plans/${plan.id}`).expect(404);
  });
});
