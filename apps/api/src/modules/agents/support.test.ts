// M29-06 (fake AI provider), on Desert Bloom: the Support-to-Marketing agent reads survey comments
// (and inbox replies) of the last 30 days as words and counts only — names, emails and phones masked
// and dropped before anything reaches the model — and proposes an FAQ draft and a campaign idea per
// theme and a segment of the people who wrote to us, by rule (consent filter on).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { supportCandidates } from './support-agent.service.js';
import { themesOf, wordsOf, WROTE_IN_NAME } from './support-themes.js';

const letters = () => Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
const term = `warranty${letters()}`;
const person = `Priyanka${letters()}`;
type Step = { kind: string; tool: string; outcome: string; output: Record<string, unknown>; input: Record<string, unknown> };

describe('M29-06 Support-to-Marketing agent', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let surveyId = '';
  let contactId = '';
  const made: { templates: string[]; campaigns: string[]; segments: string[] } = { templates: [], campaigns: [], segments: [] };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, DESERT_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    await asAdmin(async (client) => {
      const brand = (await client.query(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1`, [DESERT_BLOOM_ID])).rows[0].id;
      contactId = (await client.query(`INSERT INTO contacts.contacts (tenant_id, display_name, first_name, brand_ids, email) VALUES ($1, $2, $2, ARRAY[$3]::uuid[], $4) RETURNING id`, [DESERT_BLOOM_ID, person, brand, `${person.toLowerCase()}@example.com`])).rows[0].id;
      surveyId = (
        await client.query(
          `INSERT INTO surveys.surveys (tenant_id, brand_id, kind, name, title, questions, public_key) VALUES ($1, $2, 'custom', $3, '{"en":"Feedback"}', $4, $5) RETURNING id`,
          [DESERT_BLOOM_ID, brand, `Support ${term}`, JSON.stringify([{ key: 'c', type: 'text', label: { en: 'Anything else?' }, required: false }]), letters() + letters() + 'abcd'],
        )
      ).rows[0].id;
      for (let n = 0; n < 6; n++) {
        await client.query(`INSERT INTO surveys.responses (tenant_id, survey_id, contact_id, via, language, answers) VALUES ($1, $2, $3, 'link', 'en', $4)`, [
          DESERT_BLOOM_ID,
          surveyId,
          n < 3 ? contactId : null,
          JSON.stringify({ c: `${person} here (${person.toLowerCase()}@example.com, +971501234567): what about the ${term} on my order?` }),
        ]);
      }
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE tenant_id = $1 AND kind = 'segment' AND name = $2 AND status = 'active'`, [DESERT_BLOOM_ID, WROTE_IN_NAME]);
    });
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM surveys.responses WHERE survey_id = $1`, [surveyId]);
      await client.query(`UPDATE surveys.surveys SET status = 'archived' WHERE id = $1`, [surveyId]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived', archived_at = now() WHERE id = $1`, [contactId]);
      await client.query(`UPDATE campaigns.campaigns SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made.campaigns]);
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made.segments]);
    });
    await app.close();
  });

  it('themes are words and counts only, personal data gone (pure)', () => {
    const words = wordsOf('Asha Rao (asha@example.com, +91 98123 45678) asks: when is the Diwali sale?', ['Asha Rao']);
    expect([...words].sort()).toEqual(['diwali', 'sale']);
    expect(themesOf(['Diwali sale?', 'diwali SALE dates', 'refund please'], [])).toEqual([
      { term: 'diwali', count: 2 },
      { term: 'sale', count: 2 },
    ]);
    const candidates = supportCandidates({ days: 30, texts: 3, themes: [{ term: 'diwali', count: 2 }] }, { brandId: 'b', segmentExists: false, language: 'en' });
    expect(candidates.map((one) => one.tool)).toEqual(['support.themes', 'content.draftMessage', 'campaigns.draft', 'segments.create']);
    expect(candidates.find((one) => one.tool === 'segments.create')!.input).toMatchObject({ marketableFor: ['email'], rules: { root: { rules: [{ type: 'event', event: 'message_replied', lastDays: 30 }] } } });
    expect(supportCandidates({ days: 30, texts: 0, themes: [] }, { brandId: 'b', segmentExists: false, language: 'en' })).toEqual([]);
  });

  it('a run proposes drafts per theme and a segment by rule; nothing about a person reaches the model', async () => {
    await viewer.post('/v1/agents/support/runs').send({}).expect(403);
    let run: { id: string; plan: unknown; steps: Step[] } | null = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const response = await owner.post('/v1/agents/support/runs').send({});
      if (response.status === 409 && response.body.error?.code === 'agents_stopped') {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      expect(response.status).toBe(200);
      run = response.body;
      break;
    }
    const steps = run!.steps.filter((step) => step.kind === 'tool');
    const themes = steps.find((step) => step.tool === 'support.themes')!;
    expect(themes.outcome).toBe('executed');
    const found = (themes.output as { themes: { term: string; count: number }[] }).themes;
    expect(found).toContainEqual({ term, count: 6 });
    const shown = JSON.stringify([run!.plan, found]);
    expect(shown).not.toContain(person.toLowerCase());
    expect(shown).not.toContain('example.com');
    expect(shown).not.toContain('501234567');
    const stored = await asAdmin(async (client) => JSON.stringify((await client.query(`SELECT input, output FROM ai.run_steps WHERE run_id = $1`, [run!.id])).rows));
    expect(stored.toLowerCase()).not.toContain(person.toLowerCase());

    const faq = steps.find((step) => step.tool === 'content.draftMessage' && String(step.input.name).includes(term))!;
    expect(faq).toMatchObject({ outcome: 'executed' });
    made.templates.push(String(faq.output.id));
    const idea = steps.find((step) => step.tool === 'campaigns.draft' && String(step.input.name).includes(term))!;
    expect(idea).toMatchObject({ outcome: 'executed', output: { status: 'draft' } });
    made.campaigns.push(String(idea.output.id));
    const segment = steps.find((step) => step.tool === 'segments.create')!;
    expect(segment).toMatchObject({ outcome: 'executed' });
    made.segments.push(String(segment.output.id));
    const row = await asAdmin(async (client) => (await client.query(`SELECT name, rules, marketable_for, include_non_consented FROM segments.segments WHERE id = $1`, [segment.output.id])).rows[0]);
    expect(row).toMatchObject({ name: WROTE_IN_NAME, marketable_for: ['email'], include_non_consented: false });
    expect(steps.some((step) => step.tool.includes('send'))).toBe(false);
  });
});
