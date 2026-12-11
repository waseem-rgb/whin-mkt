// M23-08: the content memory — built from sent emails and broadcasts (template text, recipients,
// click rate) and Ready pieces; sends to fewer than 50 never count as best performers; the top
// quarter per channel; BM25 retrieval, same language first; the examples go to the model as data
// and the draft says "Inspired by"; leave out (audited); refreshed by the daily job; per company.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JobsService } from '../../background/jobs.service.js';
import { DESERT_BLOOM_ID, LOTUS_ID } from '../../../test/sample-data.js';
import { brief, ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { bestPerformers, bm25, pickExamples, tokens } from './studio-memory.js';
import { StudioMemoryService } from './studio-memory.service.js';

describe('M23-08 retrieval (pure)', () => {
  it('tokens leave out variables and links; BM25 ranks the shared rare words higher', () => {
    expect(tokens('Hello {{first_name}}, soft LINEN https://x.test/a now!')).toEqual(['hello', 'soft', 'linen', 'now']);
    const docs = [
      { id: 'a', tokens: tokens('soft linen cushions for the new season') },
      { id: 'b', tokens: tokens('monsoon umbrellas for the new season') },
      { id: 'c', tokens: tokens('नया मौसम लिनन') },
    ];
    const scores = bm25(tokens('linen cushions'), docs);
    expect(scores.get('a')!).toBeGreaterThan(0);
    expect(scores.get('b')).toBe(0);
  });

  it('best performers: 50+ recipients, top quarter per channel; examples same language first', () => {
    const item = (id: string, channel: string, recipients: number, clickRate: number | null, language = 'en', excluded = false) => ({ id, channel, recipients, clickRate, language, excluded, tokens: tokens(id === 'hi1' ? 'लिनन कुशन' : `linen cushions ${id}`) });
    const items = [item('e1', 'email', 100, 0.3), item('e2', 'email', 100, 0.2), item('e3', 'email', 100, 0.1), item('e4', 'email', 100, 0.05), item('e5', 'email', 100, 0.01), item('small', 'email', 49, 0.9), item('s1', 'sms', 60, 0.1), item('p1', 'ad_copy', 0, null), item('x', 'email', 100, 0.5, 'en', true)];
    expect(bestPerformers(items).map((row) => row.id)).toEqual(['e1', 'e2', 's1']);
    const hindi = item('hi1', 'whatsapp', 200, 0.4, 'hi');
    const best = bestPerformers([...items, hindi]);
    expect(pickExamples(best, [...items, hindi], 'linen cushions लिनन', 'hi').map((row) => row.id)[0]).toBe('hi1');
    expect(pickExamples(best, items, 'monsoon umbrellas', 'en')).toEqual([]);
  });
});

describe('M23-08 the content memory through the API', () => {
  let w: StudioWorld;
  let home: string;
  const tag = `zz7mem${Date.now().toString(36)}`;
  const sendIds: string[] = [];
  const itemIds: string[] = [];

  /** An email send copied from a sample one, with its own template text and N recipients of whom K clicked. */
  async function send(name: string, text: string, recipients: number, clicks: number, language = 'en') {
    await asAdmin(async (client) => {
      const item = (await client.query<{ id: string }>(`INSERT INTO content.items (tenant_id, brand_id, name, channel, language) VALUES ($1, $2, $3, 'email', $4) RETURNING id`, [LOTUS_ID, home, `${tag} ${name}`, language])).rows[0]!.id;
      itemIds.push(item);
      await client.query(`INSERT INTO content.item_versions (tenant_id, item_id, version, body, status) VALUES ($1, $2, 1, $3, 'approved')`, [LOTUS_ID, item, JSON.stringify({ subject: name, preheader: '', body: `${text}\n{{unsubscribe_link}}` })]);
      const id = (
        await client.query<{ id: string }>(
          `INSERT INTO email.sends (tenant_id, brand_id, name, template_id, template_version, language, category, domain_id, from_local, from_name, segment_id, subject, status, scheduled_at, started_at, finished_at)
           SELECT tenant_id, $2, $3, $4, 1, $5, 'promotional', domain_id, from_local, from_name, segment_id, $6, 'sent', now() - interval '2 days', now() - interval '2 days', now() - interval '2 days'
             FROM email.sends WHERE tenant_id = $1 AND status = 'sent' LIMIT 1 RETURNING id`,
          [LOTUS_ID, home, `${tag} ${name}`, item, language, name],
        )
      ).rows[0]!.id;
      sendIds.push(id);
      await client.query(
        `INSERT INTO email.send_messages (tenant_id, send_id, brand_id, email, status, due_at, sent_at, clicked_at)
         SELECT $1, $2, $3, $4 || n || '@example.test', 'sent', now(), now(), CASE WHEN n <= $6 THEN now() END FROM generate_series(1, $5) n`,
        [LOTUS_ID, id, home, `${tag}-${sendIds.length}-`, recipients, clicks],
      );
    });
  }
  const view = (agent = w.marketer) => agent.get('/v1/studio/memory');

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
    await send('Linen cushions', 'Soft linen cushions in warm colours for the new season.', 60, 30);
    await send('Linen throws', 'Soft linen throws for cosy evenings.', 60, 3);
    await send('Monsoon umbrellas', 'Bright umbrellas for the monsoon.', 60, 20);
    await send('Rain boots', 'Rain boots for wet days.', 60, 1);
    await send('Small list', 'Soft linen cushions for a few people.', 40, 30);
  });
  afterAll(async () => {
    await asAdmin(async (client) => {
      // Test clean-up only: the append-only guard on template versions is switched off for this admin connection.
      await client.query('SET session_replication_role = replica');
      await client.query('DELETE FROM email.send_messages WHERE send_id = ANY($1)', [sendIds]);
      await client.query('DELETE FROM studio.memory_items WHERE source_id = ANY($1)', [sendIds]);
      await client.query('DELETE FROM email.sends WHERE id = ANY($1)', [sendIds]);
      await client.query('DELETE FROM content.item_versions WHERE item_id = ANY($1)', [itemIds]);
      await client.query('DELETE FROM content.items WHERE id = ANY($1)', [itemIds]);
    });
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
  });

  it('Refresh now builds the memory: figures per send, small sends never best, the top quarter per channel', async () => {
    const memory = ok(await w.marketer.post('/v1/studio/memory/refresh'));
    expect(memory.refreshedBy).toBe('person');
    const mine = memory.items.filter((item: { name: string }) => item.name.startsWith(tag));
    expect(mine).toHaveLength(5);
    const by = (name: string) => mine.find((item: { name: string }) => item.name === `${tag} ${name}`);
    expect(by('Linen cushions')).toMatchObject({ channel: 'email', recipients: 60, clicks: 30, clickRate: 0.5, best: true, small: false });
    expect(by('Small list')).toMatchObject({ recipients: 40, small: true, best: false });
    expect(by('Monsoon umbrellas').best).toBe(false);
    // Template text only: nothing personal (the recipients' addresses are never in the memory).
    const stored = await asAdmin(async (client) => (await client.query<{ text: string }>('SELECT text FROM studio.memory_items WHERE source_id = ANY($1)', [sendIds])).rows.map((row) => row.text).join('\n'));
    expect(stored).not.toContain('@example.test');
  });

  it('writing uses up to 3 similar best performers as data and records "Inspired by"; leaving one out stops it (audited)', async () => {
    await w.marketer.post('/v1/studio/memory/refresh').expect(200);
    const made = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language: 'en', brief: brief({ keyPoints: 'soft linen cushions' }) }));
    const piece = ok(await w.marketer.get(`/v1/studio/pieces/${made.pieceId}`));
    expect(piece.ai.inspiredBy).toEqual([expect.objectContaining({ name: `${tag} Linen cushions`, channel: 'email', recipients: 60, clickRate: 0.5 })]);
    const request = w.fake().requests.at(-1)!;
    expect(JSON.stringify(request.messages)).toContain('best_performing_examples');
    const cushions = ok(await view()).items.find((item: { name: string }) => item.name === `${tag} Linen cushions`);
    await w.viewer.post(`/v1/studio/memory/${cushions.id}/exclude`).send({ excluded: true }).expect(403);
    const after = ok(await w.marketer.post(`/v1/studio/memory/${cushions.id}/exclude`).send({ excluded: true }));
    expect(after.items.find((item: { id: string }) => item.id === cushions.id)).toMatchObject({ excluded: true, best: false });
    const again = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language: 'en', brief: brief({ keyPoints: 'soft linen cushions' }) }));
    // The left-out item is never an example again (the next best may take its place).
    const names = (ok(await w.marketer.get(`/v1/studio/pieces/${again.pieceId}`)).ai.inspiredBy ?? []).map((item: { name: string }) => item.name);
    expect(names).not.toContain(`${tag} Linen cushions`);
    // A refresh keeps the exclusion.
    await w.marketer.post('/v1/studio/memory/refresh').expect(200);
    expect(ok(await view()).items.find((item: { id: string }) => item.id === cushions.id).excluded).toBe(true);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE record_type = 'studio_memory' AND record_id = $1`, [cushions.id])).rows);
    expect(audit).toEqual([{ after: { excluded: true } }]);
    await w.marketer.post(`/v1/studio/memory/${cushions.id}/exclude`).send({ excluded: false }).expect(200);
  });

  it('the daily job refreshes through the job queue; with no sends the memory says so and writing works without examples; per company', async () => {
    const memory = w.app.get(StudioMemoryService);
    await memory.enqueueDaily(new Date('2030-01-02T00:00:00Z'));
    await asAdmin((client) => client.query(`UPDATE platform.jobs SET run_at = now() - interval '1 second' WHERE type = 'studio.memory' AND status = 'waiting'`));
    await w.app.get(JobsService).runDue(undefined, undefined, ['studio.memory']);
    expect(ok(await view()).refreshedBy).toBe('job');
    const desert = ok(await w.desert.get('/v1/studio/memory'));
    expect(desert.items.some((item: { name: string }) => item.name.startsWith(tag))).toBe(false);
    await asAdmin((client) => client.query(`DELETE FROM studio.memory_items WHERE tenant_id = $1`, [DESERT_BLOOM_ID]));
    expect(ok(await w.desert.get('/v1/studio/memory')).best).toEqual([]);
    const made = ok(await w.desert.post('/v1/studio/pieces/write').send({ brandId: w.desertBrand, kind: 'ad_copy', language: 'en', brief: brief() }));
    expect(made.status).toBe('created');
    await w.viewer.post('/v1/studio/memory/refresh').expect(403);
    ok(await view(w.viewer));
  });
});
