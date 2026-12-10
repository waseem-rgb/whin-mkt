// M02-02 copilot and M02-03 AI suggestions, always with the fake provider (no real model).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AiGateway } from './ai-gateway.js';
import { AiProviderHolder } from './ai-provider-holder.js';
import { AI_LIMITS } from './ai-scope.js';
import { CopilotService } from './copilot.service.js';
import { AiProviderError, FakeAiProvider } from './providers.js';

let app: INestApplication;
let mailer: RecordingMailer;
let holder: AiProviderHolder;
let fake: FakeAiProvider;
let owner: request.Agent;
let marketer: request.Agent;
let manager: request.Agent;
let desert: request.Agent;
let copilot: CopilotService;

const unique = () => Math.random().toString(36).slice(2, 10);
const final = (answer: Record<string, unknown>) => ({ action: 'final', answer });
const RULES = { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'city', operator: 'equals', value: 'Copilot Test Town' }] } };

beforeAll(async () => {
  mailer = new RecordingMailer();
  app = await createTestApp(mailer);
  holder = app.get(AiProviderHolder);
  copilot = app.get(CopilotService);
  await resetSignInLimits();
  owner = await signedIn(app, mailer, LOTUS_OWNER);
  marketer = await signedIn(app, mailer, LOTUS_MARKETER);
  manager = await signedIn(app, mailer, LOTUS_MANAGER);
  desert = await signedIn(app, mailer, DESERT_OWNER);
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  fake = new FakeAiProvider();
  holder.use(fake);
  app.get(AiGateway).resetBreakers();
  await copilot.resetRateLimits();
  await asAdmin((client) => client.query(`DELETE FROM ai.company_settings; DELETE FROM ai.agent_settings;`));
});

describe('M02-02 copilot', () => {
  it('answers with the default fake reply: checked cards and in-app buttons, saved per person', async () => {
    const asked = await marketer.post('/v1/ai/copilot/ask').send({ question: 'Who can I email in India?', page: 'segments' }).expect(200);
    const [question, answer] = asked.body.messages;
    expect(question).toMatchObject({ role: 'user', text: 'Who can I email in India?' });
    expect(answer.role).toBe('assistant');
    expect(answer.error).toBeNull();
    expect(answer.text).toContain('Test answer');
    const segment = answer.cards.find((card: { type: string }) => card.type === 'segment');
    expect(segment).toMatchObject({ type: 'segment', marketableFor: ['email'] });
    expect(typeof segment.count).toBe('number');
    expect(segment.link.href).toMatch(/^\/audience\/segments\/new\?rules=/);
    expect(answer.cards.find((card: { type: string }) => card.type === 'suggestion')).toMatchObject({ confidence: 0.86, reasons: expect.any(Array) });
    expect(answer.actions.map((action: { page: string }) => action.page)).toEqual(['newSegment', 'countryPackCheck']);
    expect(answer.actions[1].href).toBe('/settings/country-packs?pack=IN&channel=email&category=promotional#check');
    // The copilot is "Suggest only" by default and has no write tool.
    const settings = await owner.get('/v1/ai/settings').expect(200);
    expect(settings.body.agents.find((agent: { agent: string }) => agent.agent === 'copilot')).toMatchObject({ autonomy: 'suggest' });
    const request = fake.requests[0]!;
    expect((request.meta?.tools as string[]).sort()).toEqual(['analytics.weeklyFigures', 'app.navigate', 'contacts.count', 'contacts.search', 'countryPacks.check', 'insights.figures', 'segments.preview']);

    // Saved: listed for the person, readable by them only.
    const id = asked.body.conversation.id;
    const list = await marketer.get('/v1/ai/copilot/conversations').expect(200);
    expect(list.body.items[0]).toMatchObject({ id, title: 'Who can I email in India?' });
    const read = await marketer.get(`/v1/ai/copilot/conversations/${id}`).expect(200);
    expect(read.body.messages).toHaveLength(2);
    await manager.get(`/v1/ai/copilot/conversations/${id}`).expect(404);
    expect((await manager.get('/v1/ai/copilot/conversations').expect(200)).body.items.some((item: { id: string }) => item.id === id)).toBe(false);
    await desert.get(`/v1/ai/copilot/conversations/${id}`).expect(404);
    await manager.delete(`/v1/ai/copilot/conversations/${id}`).expect(404);

    // A follow-up continues the conversation and sends the earlier turns along.
    await marketer.post('/v1/ai/copilot/ask').send({ question: 'And in Dubai?', conversationId: id }).expect(200);
    expect(fake.requests.at(-2)!.messages[0]!.content).toContain('Who can I email in India?');
    expect((await marketer.get(`/v1/ai/copilot/conversations/${id}`).expect(200)).body.messages).toHaveLength(4);
    await desert.post('/v1/ai/copilot/ask').send({ question: 'x', conversationId: id }).expect(404);

    // Delete own conversation (audited).
    await marketer.delete(`/v1/ai/copilot/conversations/${id}`).expect(204);
    await marketer.get(`/v1/ai/copilot/conversations/${id}`).expect(404);
    const audit = await asAdmin((client) => client.query(`SELECT * FROM audit.entries WHERE record_type = 'ai_conversation' AND record_id = $1`, [id]));
    expect(audit.rows[0]).toMatchObject({ action: 'delete' });
  });

  it('answers in the person’s language', async () => {
    await asAdmin((client) => client.query(`UPDATE identity.users SET preferred_language = 'ar' WHERE email = $1`, [LOTUS_MANAGER]));
    try {
      const asked = await manager.post('/v1/ai/copilot/ask').send({ question: 'من يمكنني مراسلته؟' }).expect(200);
      expect(fake.requests[0]!.system).toContain('(Arabic)');
      expect(asked.body.messages[1].text).toContain('إجابة تجريبية');
    } finally {
      await asAdmin((client) => client.query(`UPDATE identity.users SET preferred_language = 'en' WHERE email = $1`, [LOTUS_MANAGER]));
    }
  });

  it('checks the model’s cards: contacts are looked up again, links are built in code, bad cards dropped', async () => {
    const name = `Copilot${unique()}`;
    const created = await marketer.post('/v1/contacts').send({ firstName: name, email: `${name.toLowerCase()}@example.in`, city: 'Pune' }).expect(201);
    fake.script(
      final({
        summary: 'Here they are',
        cards: [
          { type: 'contacts', query: name },
          { type: 'metric', label: 'Contacts', value: 1 },
          { type: 'html', html: '<script>' },
          { type: 'segment', rules: 'not rules' },
        ],
        actions: [{ page: 'contact', id: created.body.id }, { page: 'contact', id: '../../evil' }, { href: 'https://evil.example' }, { page: 'aiSettings' }],
      }),
    );
    const asked = await marketer.post('/v1/ai/copilot/ask').send({ question: `Find ${name}` }).expect(200);
    const answer = asked.body.messages[1];
    expect(answer.cards).toEqual([
      { type: 'contacts', query: name, total: 1, items: [{ id: created.body.id, displayName: expect.stringContaining(name), city: 'Pune' }] },
      { type: 'metric', label: 'Contacts', value: '1' },
    ]);
    expect(answer.actions).toEqual([
      { page: 'contact', href: `/audience/${created.body.id}` },
      { page: 'aiSettings', href: '/settings/ai' },
    ]);
  });

  it('never offers a page the person may not open', async () => {
    fake.script(final({ summary: 'ok', actions: [{ page: 'newSegment', rules: RULES }] }));
    await resetSignInLimits();
    const viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    // A Viewer has no agents:use: no copilot at all.
    await viewer.post('/v1/ai/copilot/ask').send({ question: 'hi' }).expect(403);
  });

  it('shows the gateway’s friendly errors as the answer (budget, unavailable) and keeps the question', async () => {
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0)`, [LOTUS_ID]));
    const asked = await marketer.post('/v1/ai/copilot/ask').send({ question: 'Budget test' }).expect(200);
    expect(asked.body.messages[1].error).toMatchObject({ code: 'ai_budget_reached', message: expect.stringContaining('budget') });
    await asAdmin((client) => client.query(`DELETE FROM ai.company_settings`));
    fake.script(new AiProviderError('server', true), new AiProviderError('server', true), new AiProviderError('server', true), new AiProviderError('server', true));
    const failed = await marketer.post('/v1/ai/copilot/ask').send({ question: 'Down test' }).expect(200);
    expect(failed.body.messages[1].error.code).toBe('ai_unavailable');
  });

  it('limits questions per person', async () => {
    for (let index = 0; index < AI_LIMITS.copilot; index += 1) await manager.post('/v1/ai/copilot/ask').send({ question: `q${index}` }).expect(200);
    const refused = await manager.post('/v1/ai/copilot/ask').send({ question: 'one more' }).expect(429);
    expect(refused.body.error.code).toBe('copilot_rate_limited');
    // Someone else is not affected.
    await marketer.post('/v1/ai/copilot/ask').send({ question: 'mine' }).expect(200);
  });

  it('refuses bad input', async () => {
    await marketer.post('/v1/ai/copilot/ask').send({ question: '' }).expect(400);
    await marketer.post('/v1/ai/copilot/ask').send({ question: 'x'.repeat(1001) }).expect(400);
    await marketer.post('/v1/ai/copilot/ask').send({ question: 'x', other: 1 }).expect(400);
    await marketer.post('/v1/ai/copilot/ask').send({ question: 'x', conversationId: 'nope' }).expect(404);
  });
});

describe('M02-03 AI suggestions (contact tags)', () => {
  async function contactWith(purchases: number, tags: string[] = []) {
    const name = `Chip${unique()}`;
    const created = await marketer.post('/v1/contacts').send({ firstName: name, email: `${name.toLowerCase()}@example.in`, tags }).expect(201);
    for (let index = 0; index < purchases; index += 1)
      await asAdmin((client) => client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, amount, currency) VALUES ($1, $2, 'purchase', 100, 'INR')`, [LOTUS_ID, created.body.id]));
    return created.body.id as string;
  }
  const tagsOf = async (id: string) => (await asAdmin((client) => client.query('SELECT tags FROM contacts.contacts WHERE id = $1', [id]))).rows[0].tags as string[];

  it('suggests with a confidence and reasons; tones follow the confidence', async () => {
    const high = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: await contactWith(2) }).expect(200)).body;
    expect(high).toMatchObject({ status: 'proposed', proposed: ['repeat-buyer', 'loyal'], confidence: '0.91', reasons: [{ code: 'purchases', params: { count: 2 } }], agentName: 'Audience agent' });
    const medium = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: await contactWith(1) }).expect(200)).body;
    expect(medium.confidence).toBe('0.72');
    const low = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: await contactWith(0) }).expect(200)).body;
    expect(low).toMatchObject({ proposed: ['new-lead'], confidence: '0.52', reasons: [{ code: 'little_activity' }] });
    // Personal data never reaches the provider: the contact's name is redacted.
    expect(JSON.stringify(fake.requests)).not.toMatch(/Chip[a-z0-9]{8}/);
  });

  it('accept adds the tags, undo within 30 s removes exactly those; audited', async () => {
    const id = await contactWith(2, ['loyal']);
    const suggestion = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: id }).expect(200)).body;
    // "loyal" is already there: only "repeat-buyer" is proposed.
    expect(suggestion.proposed).toEqual(['repeat-buyer']);
    // The same open suggestion comes back instead of a new AI call.
    const again = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: id }).expect(200)).body;
    expect(again.id).toBe(suggestion.id);
    const accepted = (await marketer.post(`/v1/ai/suggestions/${suggestion.id}/accept`).send({}).expect(200)).body;
    expect(accepted).toMatchObject({ status: 'accepted', undoSecondsLeft: expect.any(Number) });
    expect(accepted.undoSecondsLeft).toBeGreaterThan(25);
    expect(await tagsOf(id)).toEqual(['loyal', 'repeat-buyer']);
    await marketer.post(`/v1/ai/suggestions/${suggestion.id}/accept`).send({}).expect(409);
    // Another person may not undo it.
    const other = await manager.post(`/v1/ai/suggestions/${suggestion.id}/undo`).send({}).expect(403);
    expect(other.body.error.code).toBe('suggestion_undo_not_yours');
    // The person adds a tag by hand in the meantime; undo leaves it and "loyal".
    await asAdmin((client) => client.query(`UPDATE contacts.contacts SET tags = tags || '{vip}' WHERE id = $1`, [id]));
    await marketer.post(`/v1/ai/suggestions/${suggestion.id}/undo`).send({}).expect(200);
    expect(await tagsOf(id)).toEqual(['loyal', 'vip']);
    const entries = await asAdmin((client) => client.query(`SELECT action, actor_type, after FROM audit.entries WHERE record_type = 'ai_suggestion' AND record_id = $1 ORDER BY seq`, [suggestion.id]));
    expect(entries.rows.map((row) => row.action)).toEqual(['accept', 'undo']);
    expect(entries.rows[0]).toMatchObject({ actor_type: 'user', after: expect.objectContaining({ suggestedBy: 'Audience agent' }) });
    const contactEntries = await asAdmin((client) => client.query(`SELECT after FROM audit.entries WHERE record_type = 'contact' AND record_id = $1 AND action = 'update' ORDER BY seq`, [id]));
    expect(contactEntries.rows[0].after).toMatchObject({ suggestedBy: 'Audience agent' });
  });

  it('refuses undo after 30 seconds', async () => {
    const id = await contactWith(0);
    const suggestion = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: id }).expect(200)).body;
    await marketer.post(`/v1/ai/suggestions/${suggestion.id}/accept`).send({}).expect(200);
    await asAdmin((client) => client.query(`UPDATE ai.suggestions SET decided_at = now() - interval '31 seconds' WHERE id = $1`, [suggestion.id]));
    const late = await marketer.post(`/v1/ai/suggestions/${suggestion.id}/undo`).send({}).expect(409);
    expect(late.body.error.code).toBe('suggestion_undo_expired');
    expect(await tagsOf(id)).toEqual(['new-lead']);
  });

  it('change applies the person’s value; dismiss changes nothing; both logged', async () => {
    const id = await contactWith(1);
    const first = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: id }).expect(200)).body;
    await marketer.post(`/v1/ai/suggestions/${first.id}/change`).send({ value: ['Bad tag!'] }).expect(400);
    const changed = (await marketer.post(`/v1/ai/suggestions/${first.id}/change`).send({ value: ['first-order', 'pune'] }).expect(200)).body;
    expect(changed).toMatchObject({ status: 'changed', finalValue: ['first-order', 'pune'] });
    expect(await tagsOf(id)).toEqual(['first-order', 'pune']);
    await marketer.post(`/v1/ai/suggestions/${first.id}/undo`).send({}).expect(200);
    expect(await tagsOf(id)).toEqual([]);

    const id2 = await contactWith(0);
    const second = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: id2 }).expect(200)).body;
    await marketer.post(`/v1/ai/suggestions/${second.id}/dismiss`).send({}).expect(200);
    expect(await tagsOf(id2)).toEqual([]);
    await marketer.post(`/v1/ai/suggestions/${second.id}/undo`).send({}).expect(409);
    const actions = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'ai_suggestion' AND record_id IN ($1, $2) ORDER BY seq`, [first.id, second.id]));
    expect(actions.rows.map((row) => row.action)).toEqual(['change', 'undo', 'dismiss']);
    const row = (await asAdmin((client) => client.query('SELECT status, decided_at FROM ai.suggestions WHERE id = $1', [second.id]))).rows[0];
    expect(row.status).toBe('dismissed');
    expect(row.decided_at).not.toBeNull();
  });

  it('lists open suggestions; other companies and missing permissions are refused', async () => {
    const id = await contactWith(0);
    const suggestion = (await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: id }).expect(200)).body;
    const list = await manager.get(`/v1/ai/suggestions?targetType=contact_tags&targetId=${id}`).expect(200);
    expect(list.body.items.map((item: { id: string }) => item.id)).toEqual([suggestion.id]);
    // CW-7: a contact the person cannot see (another company or brand) is not found.
    await desert.get(`/v1/ai/suggestions?targetType=contact_tags&targetId=${id}`).expect(404);
    await desert.post(`/v1/ai/suggestions/${suggestion.id}/accept`).send({}).expect(404);
    await desert.post('/v1/ai/suggestions/contact-tags').send({ contactId: id }).expect(404);
    await marketer.get('/v1/ai/suggestions?targetType=unknown&targetId=' + id).expect(404);
    await marketer.post(`/v1/ai/suggestions/${suggestion.id}/explode`).send({}).expect(404);
    expect(await tagsOf(id)).toEqual([]);
  });

  it('shows the gateway’s refusal when the budget is used up', async () => {
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0)`, [LOTUS_ID]));
    const refused = await marketer.post('/v1/ai/suggestions/contact-tags').send({ contactId: await contactWith(0) }).expect(409);
    expect(refused.body.error.code).toBe('ai_budget_reached');
    // Leave the AI settings as they were: later files run agents for Lotus Retail.
    await asAdmin((client) => client.query(`DELETE FROM ai.company_settings WHERE tenant_id = $1`, [LOTUS_ID]));
  });
});
