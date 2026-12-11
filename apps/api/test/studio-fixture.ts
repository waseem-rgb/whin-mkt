// M23: what every Content Studio API test needs — the app with the fake AI provider, people of
// Lotus (owner, marketer, viewer, agency) and Desert Bloom, Lotus's brands, and the known AI
// defaults before each test (AI on, agents on, budget, per-person limits and today's actions forgotten).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { expect } from 'vitest';
import { Database } from '../src/database/database.js';
import { AiGateway } from '../src/modules/ai/ai-gateway.js';
import { AiProviderHolder } from '../src/modules/ai/ai-provider-holder.js';
import { resetAiLimits } from '../src/modules/ai/ai-scope.js';
import { FakeAiProvider } from '../src/modules/ai/providers.js';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from './sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from './test-app.js';

export type StudioWorld = {
  app: INestApplication;
  owner: request.Agent;
  marketer: request.Agent;
  viewer: request.Agent;
  agency: request.Agent;
  desert: request.Agent;
  brand: (name: string) => string;
  desertBrand: string;
  fake: () => FakeAiProvider;
  /** Before each test: a fresh fake provider and the known AI defaults. */
  reset: () => Promise<void>;
};

export const brief = (extra: Record<string, string> = {}) => ({ goal: 'Bring back customers for the new season', audience: 'Customers who bought last year', offer: 'Free delivery this week', keyPoints: 'New colours; soft linen', tone: 'warm', ...extra });

/** A 200 answer's body; any other status fails with the answer itself. */
export function ok(res: { status: number; body: any }): any {
  expect(res.status, `answered ${res.status}: ${JSON.stringify(res.body)}`).toBe(200);
  return res.body;
}

export async function knownAiSettings(): Promise<void> {
  await asAdmin(async (client) => {
    await client.query(`DELETE FROM ai.company_settings; DELETE FROM ai.agent_settings;`);
    await client.query(`DELETE FROM ai.calls WHERE purpose = 'x'`);
  });
}

export async function studioWorld(): Promise<StudioWorld> {
  await resetSignInLimits();
  const mailer = new RecordingMailer();
  const app = await createTestApp(mailer);
  const holder = app.get(AiProviderHolder);
  const owner = await signedIn(app, mailer, LOTUS_OWNER);
  const marketer = await signedIn(app, mailer, LOTUS_MARKETER);
  const viewer = await signedIn(app, mailer, LOTUS_VIEWER);
  const agency = await signedIn(app, mailer, AGENCY);
  await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
  const desert = await signedIn(app, mailer, DESERT_OWNER);
  const brands: { id: string; name: string }[] = (await owner.get('/v1/brands').expect(200)).body.items;
  const desertBrand = (await desert.get('/v1/brands').expect(200)).body.items[0].id;
  let fake = new FakeAiProvider();
  return {
    app,
    owner,
    marketer,
    viewer,
    agency,
    desert,
    brand: (name) => brands.find((item) => item.name === name)!.id,
    desertBrand,
    fake: () => fake,
    reset: async () => {
      fake = new FakeAiProvider();
      holder.use(fake);
      app.get(AiGateway).resetBreakers();
      await resetAiLimits(app.get(Database).pool);
      await knownAiSettings();
      await asAdmin((client) => client.query(`UPDATE ai.run_steps SET created_at = created_at - interval '2 days' WHERE agent = 'content'`));
    },
  };
}
