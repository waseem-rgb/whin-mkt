// M26 review fix (issue 5, WD-390): the decision log does not grow for ever. The personal.retention
// loop deletes decisions that can never be measured (anonymous visitors, people erased before their
// window closed, previews and speed tests) after 8 days and every decision after 400 days, and clears
// the live pictures' expired limit counters; the Results uplift reads the last 90 days only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { DecisionsService, KEEP_DAYS, SAMPLE_DAYS } from './decisions.service.js';
import { UPLIFT_DAYS } from './results.service.js';

describe('M26 decision retention', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let home: string;
  let contactId: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
    contactId = (await owner.post('/v1/contacts').send({ firstName: 'Keep', email: `keep.${randomUUID().slice(0, 8)}@example.in`, brandIds: [home] }).expect(201)).body.id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('keeps unmeasurable decisions 8 days and every decision 400 days; clears old live counters', async () => {
    expect([SAMPLE_DAYS, KEEP_DAYS]).toEqual([8, 400]);
    const subject = randomUUID();
    const add = (label: string, contact: string | null, days: number, channel: string, evaluated: boolean) =>
      asAdmin((admin) =>
        admin.query(
          `INSERT INTO personal.decisions (tenant_id, brand_id, kind, subject_id, contact_id, arm, choice, channel, latency_ms, decided_at, evaluated_at)
           VALUES ($1, $2, 'block', $3, $4, 'personal', $5, $6, 1, now() - make_interval(days => $7), CASE WHEN $8 THEN now() END)`,
          [LOTUS_ID, home, subject, contact, label, channel, days, evaluated],
        ),
      );
    await add('anonymous-old', null, 9, 'sdk', false);
    await add('anonymous-new', null, 2, 'sdk', false);
    await add('erased-measured', null, 30, 'email', true);
    await add('person-measured', contactId, 30, 'email', true);
    await add('person-open', contactId, 3, 'sdk', false);
    await add('preview-old', contactId, 9, 'preview', false);
    await add('person-ancient', contactId, 401, 'email', true);
    await asAdmin((admin) =>
      admin.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ('v1:live-open:retention-old', 1, $1), ('v1:live-open:retention-new', 1, $2) ON CONFLICT (key) DO UPDATE SET last_request = EXCLUDED.last_request`, [Date.now() - 3_600_000, Date.now()]),
    );
    await app.get(DecisionsService).pruneEverywhere();
    const left = (await asAdmin((admin) => admin.query(`SELECT choice FROM personal.decisions WHERE subject_id = $1 ORDER BY choice`, [subject]))).rows.map((row) => row.choice);
    expect(left).toEqual(['anonymous-new', 'erased-measured', 'person-measured', 'person-open']);
    const counters = (await asAdmin((admin) => admin.query(`SELECT key FROM identity.rate_limits WHERE key LIKE 'v1:live-open:retention-%' ORDER BY key`))).rows.map((row) => row.key);
    expect(counters).toEqual(['v1:live-open:retention-new']);
  });

  it('the uplift reads the last 90 days only', async () => {
    const recent = randomUUID();
    const old = randomUUID();
    await asAdmin(async (admin) => {
      for (const [subject, days] of [[recent, 20], [old, UPLIFT_DAYS + 5]] as const) {
        await admin.query(
          `INSERT INTO personal.decisions (tenant_id, brand_id, kind, subject_id, contact_id, arm, choice, channel, latency_ms, decided_at, evaluated_at)
           VALUES ($1, $2, 'block', $3, $4, 'personal', 'x', 'email', 1, now() - make_interval(days => $5), now())`,
          [LOTUS_ID, home, subject, contactId, days],
        );
      }
    });
    const results = (await owner.get('/v1/personal/results').expect(200)).body;
    expect(results.upliftDays).toBe(90);
    const subjects = results.uplift.map((row: { subjectId: string }) => row.subjectId);
    expect(subjects).toContain(recent);
    expect(subjects).not.toContain(old);
  });
});
