// M23-06: channel variants from one master message — one Draft template per channel through the
// M05-05 template draft (opt-out lines, stop button and unsubscribe added in code), the master's
// facts compared with each variant, a channel that could not be drafted says why, the set lists
// every channel with its live template status; nothing approved or sent; audited; who may and
// isolation.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { brief, ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { AI_LIMITS } from '../ai/ai-scope.js';
import { factsOf, factWarnings } from './studio-variants.service.js';

describe('M23-06 channel variants', () => {
  it('facts: numbers, prices, percentages and codes; dropped or changed ones are warnings', () => {
    expect(factsOf('Get 20% off, now ₹1,499 with code SAVE20 until 31 Dec.')).toEqual(['20', '1499', '31', 'SAVE20']);
    expect(factWarnings(['20', '1499', 'SAVE20'], 'Now 25% off at ₹1,499. Code save20.')).toEqual([{ code: 'fact_dropped', fact: '20' }]);
    expect(factWarnings(['20'], 'Code SAVE20 only')).toEqual([{ code: 'fact_dropped', fact: '20' }]);
  });
});

describe('M23-06 channel variants through the API', () => {
  let w: StudioWorld;
  let home: string;
  const master = 'zz7facts Our new linen range is here: 35% off with code ZQXK35 this week only.';
  const make = (extra: Record<string, unknown> = {}, agent = w.marketer) => agent.post('/v1/studio/variants').send({ brandId: home, master, language: 'en', channels: ['email', 'whatsapp', 'sms', 'push', 'social', 'landing_page'], ...extra });

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
  });
  afterAll(async () => {
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
  });

  it('one Draft template per channel with the compliance text added; facts kept or warned; audited', async () => {
    const set = ok(await make({ name: 'Linen week' }));
    expect(set).toMatchObject({ name: 'Linen week', language: 'en', facts: ['35', 'ZQXK35'], truncated: false });
    expect(set.items.map((item: { channel: string; status: string }) => [item.channel, item.status]), JSON.stringify(set.items)).toEqual([
      ['email', 'created'],
      ['whatsapp', 'created'],
      ['sms', 'created'],
      ['push', 'created'],
      ['social', 'created'],
      ['landing_page', 'created'],
    ]);
    for (const item of set.items) expect(item.template).toMatchObject({ status: 'draft', version: 1 });
    const by = (channel: string) => set.items.find((item: { channel: string }) => item.channel === channel);
    // The fake keeps the facts in long channels and drops them in short ones.
    expect(by('email').warnings).toEqual([]);
    expect(by('sms').warnings).toEqual([{ code: 'fact_dropped', fact: '35' }, { code: 'fact_dropped', fact: 'ZQXK35' }]);
    const wa = ok(await w.marketer.get(`/v1/templates/${by('whatsapp').templateId}`));
    expect(JSON.stringify(wa.latest.body.buttons)).toContain('Stop offers');
    // Nothing approved or submitted.
    const statuses = await asAdmin(async (client) => (await client.query(`SELECT DISTINCT v.status FROM content.item_versions v WHERE v.item_id = ANY($1)`, [set.items.map((item: { templateId: string }) => item.templateId)])).rows);
    expect(statuses).toEqual([{ status: 'draft' }]);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, after->'created' AS created FROM audit.entries WHERE record_type = 'studio_variant_set' AND record_id = $1`, [set.id])).rows);
    expect(audit).toEqual([{ action: 'create', created: ['email', 'whatsapp', 'sms', 'push', 'social', 'landing_page'] }]);
    const list = ok(await w.marketer.get('/v1/studio/variants'));
    expect(list.items[0]).toMatchObject({ id: set.id, channels: expect.arrayContaining([{ channel: 'sms', status: 'created', warnings: 2 }]) });
  });

  it('from a studio piece in its language; a channel that cannot be drafted says why', async () => {
    const piece = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language: 'en', brief: brief() }));
    const set = ok(await w.marketer.post('/v1/studio/variants').send({ pieceId: piece.pieceId, channels: ['sms', 'push'] }));
    expect(set).toMatchObject({ pieceId: piece.pieceId, language: 'en' });
    expect(set.master.length).toBeGreaterThan(0);
    expect(set.items.every((item: { status: string }) => item.status === 'created')).toBe(true);
    // The person's draft limit runs out after the first channel: the second says why.
    const limit = AI_LIMITS['content.draft'];
    await w.reset();
    AI_LIMITS['content.draft'] = 1;
    try {
      const partial = ok(await make({ channels: ['sms', 'push'] }));
      expect(partial.items[0]).toMatchObject({ channel: 'sms', status: 'created' });
      expect(partial.items[1]).toMatchObject({ channel: 'push', status: 'failed', reasons: [{ code: 'ai_rate_limited', message: expect.any(String) }] });
      expect(partial.channels.map((item: { status: string }) => item.status)).toEqual(['created', 'failed']);
    } finally {
      AI_LIMITS['content.draft'] = limit;
    }
  });

  it('refusals: input, agent off, who may, isolation', async () => {
    await make({ master: '' }).expect(400);
    await make({ master: 'x'.repeat(601) }).expect(400);
    await make({ channels: ['fax'] }).expect(400);
    await make({ channels: [] }).expect(400);
    await make({ language: 'fr' }).expect(400);
    await make({}, w.viewer).expect(403);
    await make({ brandId: w.brand('Lotus Kids') }, w.agency).expect(400);
    await w.owner.patch('/v1/ai/agents/content').send({ enabled: false }).expect(200);
    expect((await make({ channels: ['sms'] }).expect(409)).body.error.code).toBe('agent_off');
    await w.reset();
    const mine = ok(await make({ channels: ['push'] }));
    await w.desert.get(`/v1/studio/variants/${mine.id}`).expect(404);
    expect(ok(await w.desert.get('/v1/studio/variants')).items.some((item: { id: string }) => item.id === mine.id)).toBe(false);
    ok(await w.viewer.get(`/v1/studio/variants/${mine.id}`));
  });
});
