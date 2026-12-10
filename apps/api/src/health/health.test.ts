import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../database/database.js';
import { asAdmin, createTestApp } from '../../test/test-app.js';
import { registeredLoops } from '../background/loops.js';

describe('health check (M00-02)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('GET /health answers ok with the database checked', async () => {
    const response = await request(app.getHttpServer()).get('/health').expect(200);
    expect(response.body).toEqual({ status: 'ok', app: 'whin-mkt-api', checks: { database: 'ok', worker: expect.stringMatching(/^(ok|stale)$/) } });
    expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9._:-]{8,64}$/);
  });

  it('GET /health/live answers without touching the database', async () => {
    const response = await request(app.getHttpServer()).get('/health/live').expect(200);
    expect(response.body.status).toBe('live');
  });

  it('GET /health/ready is 503 and names the database when it does not answer', async () => {
    const database = app.get(Database);
    const original = database.isReachable.bind(database);
    database.isReachable = async () => false;
    try {
      const response = await request(app.getHttpServer()).get('/health/ready').expect(503);
      expect(response.body).toEqual({ status: 'not_ready', failing: ['database'] });
    } finally {
      database.isReachable = original;
    }
  });

  it('does not say which framework runs it', async () => {
    const response = await request(app.getHttpServer()).get('/health/live');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('GET /health/worker (M19-05) is ok while every loop runs, 503 "stale" when the job loop stops; counts only', async () => {
    const names = registeredLoops().map((loop) => loop.name);
    expect(names).toContain('jobs.run');
    const saved = (await asAdmin((db) => db.query('SELECT * FROM platform.loops WHERE name = ANY($1)', [names]))).rows;
    try {
      await asAdmin((db) =>
        db.query(
          `INSERT INTO platform.loops (name, every_ms, last_started_at, updated_at) SELECT n, 60000, now(), now() FROM unnest($1::text[]) n
             ON CONFLICT (name) DO UPDATE SET last_started_at = now(), updated_at = now()`,
          [names],
        ),
      );
      const ok = await request(app.getHttpServer()).get('/health/worker').expect(200);
      expect(ok.body).toEqual({ status: 'ok', loops: names.length, overdue: 0, jobsLastRunSecondsAgo: expect.any(Number) });
      expect((await request(app.getHttpServer()).get('/health').expect(200)).body.checks.worker).toBe('ok');

      await asAdmin((db) => db.query(`UPDATE platform.loops SET last_started_at = now() - interval '5 minutes' WHERE name = 'jobs.run'`));
      const stale = await request(app.getHttpServer()).get('/health/worker').expect(503);
      expect(stale.body).toMatchObject({ status: 'stale', loops: names.length });
      expect(stale.body.jobsLastRunSecondsAgo).toBeGreaterThanOrEqual(299);
      // The API keeps serving: /health stays 200 and only says the worker is stale.
      expect((await request(app.getHttpServer()).get('/health').expect(200)).body.checks.worker).toBe('stale');
    } finally {
      await asAdmin(async (db) => {
        await db.query('DELETE FROM platform.loops WHERE name = ANY($1)', [names]);
        if (saved.length) await db.query('INSERT INTO platform.loops SELECT * FROM jsonb_populate_recordset(null::platform.loops, $1)', [JSON.stringify(saved)]);
      });
    }
  });
});
