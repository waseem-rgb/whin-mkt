// M25-07: anomaly alerts. Unit: the robust rule. Through the API: a June 2022 history of leads
// (3 a day) and a day with 20 is flagged once, with its range and direction, raising one Inbox
// notice; money needs budget:view; Agency sees none; settings and dismissals are audited.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AnomaliesService } from './anomalies.service.js';
import { check, median } from './anomaly-rules.js';

describe('M25-07 the anomaly rule', () => {
  it('median and spread: one odd day in the history does not move the range; sensitivity widens or narrows it', () => {
    expect(median([1, 3, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    const history = [...Array(27).fill(10), 100];
    expect(check(history, 11, 'normal', 1)).toBeNull();
    expect(check(history, 30, 'normal', 1)).toMatchObject({ direction: 'up', median: 10, low: 7, high: 13 });
    expect(check(history, 2, 'normal', 1)).toMatchObject({ direction: 'down' });
    expect(check(history, 13.5, 'low', 1)).toBeNull();
    expect(check(history, 13.5, 'high', 1)).toMatchObject({ direction: 'up' });
    // Too little history: nothing.
    expect(check([10, 10, 10], 100, 'normal', 1)).toBeNull();
  });
});

describe('M25-07 anomaly alerts through the API (June 2022)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let agency: request.Agent;
  const leads: string[] = [];
  let brand: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await asAdmin(async (client) => {
      brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1`, [LOTUS_ID])).rows[0]!.id;
      // 3 leads a day from 1 to 28 June 2022, then 20 on 29 June.
      for (let day = 1; day <= 29; day += 1) {
        const count = day === 29 ? 20 : 3;
        for (let n = 0; n < count; n += 1) {
          const id = randomUUID();
          leads.push(id);
          await client.query(
            `INSERT INTO pipeline.records (id, tenant_id, kind, brand_id, title, status, stage, source, created_at, updated_at) VALUES ($1, $2, 'lead', $3, 'Anomaly test lead', 'new', 'new', 'form', $4, $4)`,
            [id, LOTUS_ID, brand, `2022-06-${String(day).padStart(2, '0')}T06:30:00Z`],
          );
        }
      }
    });
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query('DELETE FROM insights.anomalies WHERE day BETWEEN $1 AND $2', ['2022-06-01', '2022-07-31']);
      await client.query('DELETE FROM insights.anomaly_settings WHERE tenant_id = $1', [LOTUS_ID]);
      await client.query('DELETE FROM pipeline.records WHERE id = ANY($1::uuid[])', [leads]);
    });
    await app?.close();
  });

  it('flags the unusual day once, with the range and direction, and raises one Inbox notice', async () => {
    const service = app.get(AnomaliesService);
    expect(await service.detect(LOTUS_ID, '2022-06-28')).toEqual([]);
    const ids = await service.detect(LOTUS_ID, '2022-06-29');
    expect(ids).toHaveLength(1);
    expect(await service.detect(LOTUS_ID, '2022-06-29')).toEqual([]);
    expect(await service.detect(DESERT_BLOOM_ID, '2022-06-29')).toEqual([]);

    const list = (await owner.get('/v1/insights/anomalies').expect(200)).body;
    expect(list).toMatchObject({ settings: { enabled: true, sensitivity: 'normal' }, canEdit: true, visible: true });
    // Old days are outside the last 30 days: read the row directly.
    const row = await asAdmin((client) => client.query(`SELECT metric, value::text, median::text, direction, inbox_request_id FROM insights.anomalies WHERE id = $1`, [ids[0]]));
    expect(row.rows[0]).toMatchObject({ metric: 'leads', value: '20.00', median: '3.00', direction: 'up' });
    const notice = await asAdmin((client) => client.query(`SELECT type FROM inbox.requests WHERE id = $1`, [row.rows[0].inbox_request_id]));
    expect(notice.rows[0].type).toBe('insights.anomaly');
    // Fix round 1: a notice for each person allowed to see the alert (the marketer too, not the Agency).
    const notices = await asAdmin((client) => client.query<{ id: string; email: string }>(`SELECT r.id, u.email FROM inbox.requests r JOIN identity.users u ON u.id = r.recipient_id WHERE r.record_type = 'anomaly' AND r.record_id = $1`, [ids[0]]));
    const emails = notices.rows.map((each) => each.email);
    expect(emails).toEqual(expect.arrayContaining([LOTUS_OWNER, LOTUS_MARKETER]));
    expect(emails).not.toContain(AGENCY);
    const marketerNotice = notices.rows.find((each) => each.email === LOTUS_MARKETER)!.id;
    expect(((await marketer.get('/v1/inbox').expect(200)).body.items as { id: string }[]).map((item) => item.id)).toContain(marketerNotice);
    expect((await marketer.post(`/v1/inbox/${marketerNotice}/approve`).send({}).expect(200)).body).toMatchObject({ status: 'approved' });
    expect(((await agency.get('/v1/inbox?view=all').expect(200)).body.items as { id: string }[]).map((item) => item.id)).not.toContain(marketerNotice);
  });

  it('alerts list, dismiss (audited), money and Agency rules, settings (company:edit, audited)', async () => {
    const service = app.get(AnomaliesService);
    // Bring one alert into the last 30 days to see it listed.
    const id = (await asAdmin((client) => client.query<{ id: string }>(`INSERT INTO insights.anomalies (tenant_id, metric, currency, day, value, median, low, high, score, direction) VALUES ($1, 'spend', 'INR', current_date - 2, 9000, 1000, 0, 2500, 8, 'up') RETURNING id`, [LOTUS_ID]))).rows[0]!.id;
    const listed = (await owner.get('/v1/insights/anomalies').expect(200)).body.items.find((item: { id: string }) => item.id === id);
    expect(listed).toMatchObject({ metric: 'spend', money: true, valueText: 'INR 9,000.00', expectedText: 'INR 0.00 – INR 2,500.00', direction: 'up', status: 'open', plan: { metric: 'spend', compare: true } });
    expect(listed.text).toContain('higher than usual');
    const agencyList = (await agency.get('/v1/insights/anomalies').expect(200)).body;
    expect(agencyList).toMatchObject({ visible: false, items: [] });
    await agency.post(`/v1/insights/anomalies/${id}/dismiss`).expect(404);

    const dismissed = (await marketer.post(`/v1/insights/anomalies/${id}/dismiss`).expect(200)).body;
    expect(dismissed).toMatchObject({ status: 'dismissed' });
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'anomaly' AND record_id = $1`, [id]));
    expect(audit.rows).toEqual([{ action: 'dismiss' }]);

    await marketer.put('/v1/insights/anomalies/settings').send({ sensitivity: 'high' }).expect(403);
    await owner.put('/v1/insights/anomalies/settings').send({ sensitivity: 'loud' }).expect(400);
    expect((await owner.put('/v1/insights/anomalies/settings').send({ enabled: false, sensitivity: 'high' }).expect(200)).body).toEqual({ enabled: false, sensitivity: 'high' });
    const settingsAudit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'anomaly_settings' ORDER BY seq DESC LIMIT 1`, [LOTUS_ID]));
    expect(settingsAudit.rows).toEqual([{ action: 'update' }]);
    // Switched off: the scheduler skips the company.
    expect((await service.tick(new Date('2026-12-11T12:00:00Z'))).checked).not.toContain(LOTUS_ID);
    await owner.put('/v1/insights/anomalies/settings').send({ enabled: true, sensitivity: 'normal' }).expect(200);
    // Fix round 1: two processes ticking at once check a company's day once.
    const at = new Date('2026-12-21T12:00:00Z');
    const [a, b] = await Promise.all([service.tick(at), service.tick(at)]);
    expect([...a.checked, ...b.checked].filter((tenant) => tenant === LOTUS_ID)).toHaveLength(1);
    expect((await service.tick(at)).checked).not.toContain(LOTUS_ID);
  });
});
