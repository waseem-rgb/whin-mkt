// M29-10 through the API: agent memory (brand facts, goals, learnings) — who may change it, no
// personal data, audit, erase all — the context builder (BM25 over the company's items, as data,
// recorded on the run) and the memory.remember tool an agent uses for learnings (policy, undo).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AgentLoopService } from './loop.service.js';
import { hasName, maskNames } from '../ai/redaction.js';
import { rankMemories } from './memory.service.js';

// One long made-up word (letters only), so it can never equal a contact's name or look like a phone number.
const tag = `memtest${Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')}`;

describe('M29-10 agent memory and context builder', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let loop: AgentLoopService;
  let learning = '';

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    loop = app.get(AgentLoopService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    learning = `Festive emails sent on Thursday mornings get the most clicks ${tag}`;
    loop.register({
      agent: 'analyst',
      max: 3,
      params: () => ({}),
      goal: () => 'Keep what we learned about festive emails',
      candidates: async () => [
        { key: 'learn', tool: 'memory.remember', input: { text: `Thursday sends had 12% more clicks ${tag}` }, title: 'Remember the Thursday result', reason: 'Clicks were higher on Thursdays.' },
        { key: 'leak', tool: 'memory.remember', input: { text: `Write to someone-${tag}@example.com` }, title: 'Remember an address', reason: 'Test.' },
      ],
      instructions: '',
    });
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1 AND agent = 'analyst'`, [LOTUS_ID]);
      await client.query(`INSERT INTO ai.agent_settings (tenant_id, agent, enabled, autonomy, daily_actions, daily_sends, daily_spend) VALUES ($1, 'analyst', true, 'limits', 50, 0, 0)`, [LOTUS_ID]);
    });
  });

  afterAll(async () => {
    loop.unregister('analyst');
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1 AND agent = 'analyst'`, [LOTUS_ID]);
      await client.query(`DELETE FROM agents.memories WHERE tenant_id = $1 AND text LIKE $2`, [LOTUS_ID, `%${tag}%`]);
    });
    await app.close();
  });

  it('ranks memory by relevance, then newest (pure)', () => {
    const items = [
      { id: 'a', text: 'Our brand colour is saffron', createdAt: '2026-12-01T00:00:00Z' },
      { id: 'b', text: 'WhatsApp offers work best before Diwali', createdAt: '2026-11-01T00:00:00Z' },
      { id: 'c', text: 'Keep subject lines short', createdAt: '2026-12-05T00:00:00Z' },
    ];
    expect(rankMemories(items, 'Diwali WhatsApp offer').map((item) => item.id)).toEqual(['b', 'c', 'a']);
    expect(rankMemories(items, '', 2).map((item) => item.id)).toEqual(['c', 'a']);
  });

  it('people add, edit and delete items (plan:edit, audited); personal data is refused', async () => {
    const brand = (await manager.post('/v1/agents/memory').send({ kind: 'brand', text: `We never discount more than 30% ${tag}` }).expect(201)).body;
    expect(brand).toMatchObject({ kind: 'brand', source: 'person', brandId: null, createdBy: expect.any(String) });
    await marketer.post('/v1/agents/memory').send({ kind: 'learning', text: 'x' }).expect(403);
    await viewer.get('/v1/agents/memory').expect(403);
    const listed = (await marketer.get('/v1/agents/memory').expect(200)).body;
    expect(listed).toMatchObject({ canEdit: false, canErase: false, max: 500 });
    expect(listed.items.some((item: { id: string }) => item.id === brand.id)).toBe(true);

    for (const text of [`Email owner-${tag}@lotusretail.test about it`, 'Call +91 98765 43210 for the list']) {
      expect((await manager.post('/v1/agents/memory').send({ kind: 'learning', text }).expect(400)).body.error.code).toBe('agent_memory_personal_data');
    }
    const contact = await asAdmin(async (client) => (await client.query<{ name: string }>(`SELECT first_name || ' ' || last_name AS name FROM contacts.contacts WHERE tenant_id = $1 AND first_name IS NOT NULL AND last_name IS NOT NULL AND erased_at IS NULL LIMIT 1`, [LOTUS_ID])).rows[0]);
    if (contact) expect((await manager.post('/v1/agents/memory').send({ kind: 'learning', text: `${contact.name} liked the Diwali offer` }).expect(400)).body.error.code).toBe('agent_memory_personal_data');
    await manager.post('/v1/agents/memory').send({ kind: 'secret', text: 'x' }).expect(400);
    await manager.post('/v1/agents/memory').send({ kind: 'goal', text: '' }).expect(400);

    const goal = (await manager.post('/v1/agents/memory').send({ kind: 'goal', text: `Grow repeat buyers this quarter ${tag}` }).expect(201)).body;
    const edited = (await manager.put(`/v1/agents/memory/${goal.id}`).send({ text: `Grow repeat buyers by 10% this quarter ${tag}` }).expect(200)).body;
    expect(edited).toMatchObject({ kind: 'goal', text: `Grow repeat buyers by 10% this quarter ${tag}`, updatedBy: expect.any(String) });
    expect((await manager.put(`/v1/agents/memory/${goal.id}`).send({ text: `Ask ${tag}@example.com` }).expect(400)).body.error.code).toBe('agent_memory_personal_data');
    await manager.delete(`/v1/agents/memory/${goal.id}`).expect(204);
    await manager.delete(`/v1/agents/memory/${goal.id}`).expect(404);
    const audit = await asAdmin(async (client) => (await client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'agent_memory' AND record_id = $2 ORDER BY occurred_at`, [LOTUS_ID, goal.id])).rows.map((row) => row.action));
    expect(audit).toEqual(['create', 'update', 'delete']);
  });

  it('the context builder gives the most relevant items as data; an agent keeps learnings through the tool (policy, undo); recorded on the run', async () => {
    const item = (await owner.post('/v1/agents/memory').send({ kind: 'learning', text: learning }).expect(201)).body;
    const preview = (await marketer.get('/v1/agents/memory/context').query({ q: 'festive Thursday emails clicks' }).expect(200)).body;
    expect(preview.used.memories[0]).toBe(item.id);
    expect(preview.blocks.find((block: { label: string }) => block.label === 'company_memory').text).toContain(learning);

    const run = (await owner.post('/v1/agents/analyst/runs').send({}).expect(200)).body;
    const tools = run.steps.filter((step: { kind: string }) => step.kind === 'tool');
    expect(tools.map((step: { outcome: string }) => step.outcome)).toEqual(['executed', 'refused']);
    expect(tools[0]).toMatchObject({ actionType: 'memory', policy: { decision: 'auto' }, undoable: true });
    expect(tools[1]).toMatchObject({ outcomeCode: 'tool_input_invalid', output: { code: 'agent_memory_personal_data' } });
    expect(run.context.memories).toContain(item.id);
    const kept = (await owner.get('/v1/agents/memory').query({ kind: 'learning' }).expect(200)).body.items.find((one: { text: string }) => one.text === `Thursday sends had 12% more clicks ${tag}`);
    expect(kept).toMatchObject({ source: 'agent', agent: 'analyst', createdBy: 'Analyst agent' });

    await owner.post(`/v1/agents/runs/${run.id}/steps/${tools[0].seq}/undo`).expect(200);
    const gone = (await owner.get('/v1/agents/memory').expect(200)).body.items.some((one: { id: string }) => one.id === kept.id);
    expect(gone).toBe(false);
  });

  it('M29 fix #7: a contact name counts only as a whole word (not inside another word), in every script', async () => {
    expect(hasName('Annual report', 'Ann')).toBe(false);
    expect(hasName('call Ann today', 'Ann')).toBe(true);
    expect(maskNames('Annual report', ['Ann'])).toBe('Annual report');
    expect(maskNames('call ANN today', ['Ann'])).toBe('call A*** today');
    expect(hasName('اتصل سارة اليوم', 'سار')).toBe(false);
    expect(hasName('اتصل سارة اليوم', 'سارة')).toBe(true);
    expect(hasName('रामायण पढ़ें', 'राम')).toBe(false);
    expect(hasName('राम को फ़ोन करें', 'राम')).toBe(true);
    const brandId = (await asAdmin(async (client) => (await client.query(`SELECT id FROM tenant.brands WHERE tenant_id = $1 LIMIT 1`, [LOTUS_ID])).rows[0])).id;
    const ann = await asAdmin(async (client) => (await client.query(`INSERT INTO contacts.contacts (tenant_id, display_name, first_name, brand_ids) VALUES ($1, 'Ann', 'Ann', ARRAY[$2]::uuid[]) RETURNING id`, [LOTUS_ID, brandId])).rows[0].id as string);
    try {
      await manager.post('/v1/agents/memory').send({ kind: 'learning', text: `Annual sale brings repeat buyers ${tag}` }).expect(201);
      expect((await manager.post('/v1/agents/memory').send({ kind: 'learning', text: `call Ann today ${tag}` }).expect(400)).body.error.code).toBe('agent_memory_personal_data');
    } finally {
      await asAdmin((client) => client.query(`DELETE FROM contacts.contacts WHERE id = $1`, [ann]));
    }
  });

  it('erases every item at once (agents:configure), audited', async () => {
    await manager.post('/v1/agents/memory').send({ kind: 'brand', text: `Erase me ${tag}` }).expect(201);
    await manager.post('/v1/agents/memory/erase').expect(403);
    const erased = (await owner.post('/v1/agents/memory/erase').expect(200)).body;
    expect(erased.erased).toBeGreaterThanOrEqual(1);
    expect((await owner.get('/v1/agents/memory').expect(200)).body.items.filter((one: { text: string }) => one.text.includes(tag))).toEqual([]);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'agent_memory' AND action = 'delete' AND record_id IS NULL ORDER BY occurred_at DESC LIMIT 1`, [LOTUS_ID])).rows[0]);
    expect(audit.after.erased).toBeGreaterThanOrEqual(1);
  });
});
