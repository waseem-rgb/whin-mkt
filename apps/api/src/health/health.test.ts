import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../../test/test-app.js';
import { Database } from '../database/database.js';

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
    expect(response.body).toEqual({ status: 'ok', app: 'whin-mkt-api', checks: { database: 'ok' } });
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
});
