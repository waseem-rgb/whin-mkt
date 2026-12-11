// M22: helpers shared by the connector tests (connect through the mock OAuth, run a queued sync).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { Database } from '../src/database/database.js';
import { HubSyncService } from '../src/modules/integrations/hub/hub-sync.service.js';
import { asAdmin } from './test-app.js';

export async function connectOAuth(agent: request.Agent, provider: string, values: Record<string, string> = {}) {
  const started = (await agent.post(`/v1/connectors/${provider}/oauth/start`).send({ mode: 'mock', values }).expect(200)).body;
  const state = new URL(started.authorizeUrl).searchParams.get('state')!;
  const { code } = (await agent.post(`/v1/connectors/${provider}/oauth/mock-consent`).send({ state }).expect(200)).body;
  return (await agent.post('/v1/connectors/oauth/callback').send({ state, code }).expect(200)).body;
}

/** Runs the connection's open sync run as the job queue would (try `attempt`). */
export async function runOpenSync(app: INestApplication, tenantId: string, provider: string, attempt = 1) {
  const run = (await asAdmin((db) => db.query<{ id: string }>(`SELECT r.id FROM integrations.hub_sync_runs r JOIN integrations.hub_connections c ON c.id = r.connection_id WHERE c.tenant_id = $1 AND c.provider = $2 AND r.status IN ('waiting', 'running', 'retrying')`, [tenantId, provider]))).rows[0];
  if (!run) return { runId: null, counts: null, error: null as Error | null };
  try {
    const counts = await app.get(Database).inTenant(tenantId, (client) => app.get(HubSyncService).runJob(run.id, client, tenantId, attempt));
    return { runId: run.id, counts, error: null as Error | null };
  } catch (error) {
    return { runId: run.id, counts: null, error: error as Error };
  }
}

