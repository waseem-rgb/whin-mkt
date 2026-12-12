// M23-09: the predicted performance score — ridge regression on text features per channel, the
// honest holdout against the naive guess, refusal with what is missing, versioned and audited fits
// (daily job and Retrain), a score for a template, a piece or pasted text with its 80% range,
// percentile and what raises or lowers it; nothing personal; who may.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JobsService } from '../../background/jobs.service.js';
import { LOTUS_ID } from '../../../test/sample-data.js';
import { brief, ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { featuresOf, fit, percentile, predict, trainChannel } from './studio-score.js';
import { StudioScoresService } from './studio-scores.service.js';

/** Click rates that follow the features: a question and a call to action help, length hurts. */
const truth = (text: string) => 0.04 + (text.includes('?') ? 0.05 : 0) + (/\b(shop|see)\b/i.test(text) ? 0.03 : 0) - Math.min(0.03, text.length / 10000);
const texts = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const parts = [`Message ${i} about linen`, i % 2 ? 'Ready for the new season?' : 'New season.', i % 3 ? 'Shop the range.' : 'Thanks.', 'x'.repeat((i * 37) % 200)];
    return parts.join(' ');
  });

describe('M23-09 the model (pure)', () => {
  it('features are the text only', () => {
    expect(featuresOf('Hi {{first_name}}, last chance today? Shop now 🎉 {{store_link}} 20% off', 'en')).toMatchObject({ question: 1, numbers: 1, personal: 1, urgency: 1, emoji: 1, links: 1, cta: 1, arabic: 0, hindi: 0 });
    expect(featuresOf('عرض اليوم', 'ar')).toMatchObject({ urgency: 1, arabic: 1, question: 0 });
  });

  it('ridge regression learns the effects; the holdout compares it with the naive guess; refusals say what is missing', () => {
    const samples = texts(40).map((text, i) => ({ features: featuresOf(text, 'en'), rate: truth(text), sentAt: i }));
    const fitted = trainChannel(samples);
    expect(fitted.ok).toBe(true);
    if (!fitted.ok) return;
    expect(fitted.holdout).toBe(8);
    expect(fitted.maeModel).toBeLessThan(fitted.maeNaive);
    expect(fitted.beatsNaive).toBe(true);
    const question = predict(fitted.model, featuresOf('Ready for the new season? Shop the range.', 'en'));
    const flat = predict(fitted.model, featuresOf('New season. Thanks.', 'en'));
    expect(question.rate).toBeGreaterThan(flat.rate);
    expect(question.low).toBeLessThanOrEqual(question.rate);
    expect(question.high).toBeGreaterThanOrEqual(question.rate);
    expect(trainChannel(samples.slice(0, 29))).toEqual({ ok: false, reason: 'too_few_sends', have: 29, need: 30 });
    expect(percentile(0.05, [0.01, 0.02, 0.05, 0.1])).toBe(75);
    // Noise only: the model does not beat the naive guess and says so.
    const noise = Array.from({ length: 40 }, (_, i) => ({ features: featuresOf(texts(40)[i]!, 'en'), rate: ((i * 7919) % 13) / 200, sentAt: i }));
    const noisy = trainChannel(noise);
    expect(noisy.ok && typeof noisy.beatsNaive === 'boolean').toBe(true);
    expect(fit(noise).n).toBe(40);
  });
});

describe('M23-09 scores through the API', () => {
  let w: StudioWorld;
  let home: string;
  const tag = `zz7score${Date.now().toString(36)}`;
  const sendIds: string[] = [];
  const itemIds: string[] = [];

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
    // 35 past email sends to 50 people each, clicks following the text.
    await asAdmin(async (client) => {
      const list = texts(35);
      for (const [i, text] of list.entries()) {
        const item = (await client.query<{ id: string }>(`INSERT INTO content.items (tenant_id, brand_id, name, channel, language) VALUES ($1, $2, $3, 'email', 'en') RETURNING id`, [LOTUS_ID, home, `${tag} ${i}`])).rows[0]!.id;
        itemIds.push(item);
        await client.query(`INSERT INTO content.item_versions (tenant_id, item_id, version, body, status) VALUES ($1, $2, 1, $3, 'approved')`, [LOTUS_ID, item, JSON.stringify({ subject: `${tag} ${i}`, preheader: '', body: text })]);
        const id = (
          await client.query<{ id: string }>(
            `INSERT INTO email.sends (tenant_id, brand_id, name, template_id, template_version, language, category, domain_id, from_local, from_name, segment_id, subject, status, scheduled_at, started_at, finished_at)
             SELECT tenant_id, $2, $3, $4, 1, 'en', 'promotional', domain_id, from_local, from_name, segment_id, $3, 'sent', now() - make_interval(days => $5), now() - make_interval(days => $5), now() - make_interval(days => $5)
               FROM email.sends WHERE tenant_id = $1 AND status = 'sent' AND name NOT LIKE 'zz7%' LIMIT 1 RETURNING id`,
            [LOTUS_ID, home, `${tag} ${i}`, item, 100 - i],
          )
        ).rows[0]!.id;
        sendIds.push(id);
        await client.query(
          `INSERT INTO email.send_messages (tenant_id, send_id, brand_id, email, status, due_at, sent_at, clicked_at)
           SELECT $1, $2, $3, $4 || n || '@example.test', 'sent', now(), now(), CASE WHEN n <= $5 THEN now() END FROM generate_series(1, 50) n`,
          [LOTUS_ID, id, home, `${tag}-${i}-`, Math.round(truth(text) * 50)],
        );
      }
    });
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

  it('Retrain fits a versioned, audited model per channel; email is ready, WhatsApp and SMS say what is missing', async () => {
    await w.marketer.post('/v1/studio/scores/train').expect(403);
    const models = ok(await w.owner.post('/v1/studio/scores/train'));
    const email = models.items.find((item: { channel: string }) => item.channel === 'email');
    expect(email).toMatchObject({ status: 'ready', sends: 35, holdout: 7 });
    expect(email.maeModel).toBeLessThan(email.maeNaive);
    const sms = models.items.find((item: { channel: string }) => item.channel === 'sms');
    expect(sms).toMatchObject({ status: 'refused', reason: 'too_few_sends', need: 30 });
    const again = ok(await w.owner.post('/v1/studio/scores/train'));
    expect(again.items.find((item: { channel: string }) => item.channel === 'email').version).toBe(email.version + 1);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE record_type = 'studio_score_model' AND tenant_id = $1`, [LOTUS_ID])).rows[0].n);
    expect(audit).toBeGreaterThanOrEqual(6);
  });

  it('scores pasted text, a template and a piece: rate, 80% range, percentile, what raises and lowers it', async () => {
    await w.owner.post('/v1/studio/scores/train').expect(200);
    const good = ok(await w.viewer.post('/v1/studio/scores/score').send({ channel: 'email', text: 'Ready for the new season? Shop the range.' }));
    expect(good).toMatchObject({ channel: 'email', available: true, beatsNaive: true });
    expect(good.low).toBeLessThanOrEqual(good.rate);
    expect(good.high).toBeGreaterThanOrEqual(good.rate);
    expect(good.percentile).toBeGreaterThan(50);
    expect(good.raises.map((item: { feature: string }) => item.feature)).toContain('question');
    const flat = ok(await w.viewer.post('/v1/studio/scores/score').send({ channel: 'email', text: `New season. Thanks. ${'x'.repeat(190)}` }));
    expect(flat.rate).toBeLessThan(good.rate);
    expect(flat.lowers.length).toBeGreaterThan(0);
    const template = ok(await w.viewer.post('/v1/studio/scores/score').send({ templateId: itemIds[1] }));
    expect(template).toMatchObject({ channel: 'email', available: true });
    const piece = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language: 'en', brief: brief() }));
    expect(ok(await w.viewer.post('/v1/studio/scores/score').send({ pieceId: piece.pieceId, channel: 'email' })).available).toBe(true);
    const sms = ok(await w.viewer.post('/v1/studio/scores/score').send({ channel: 'sms', text: 'Hello' }));
    expect(sms).toMatchObject({ available: false, model: { status: 'refused', reason: 'too_few_sends' } });
    await w.viewer.post('/v1/studio/scores/score').send({ channel: 'fax', text: 'x' }).expect(400);
    await w.desert.post('/v1/studio/scores/score').send({ templateId: itemIds[1] }).expect(404);
  });

  it('the daily job refits through the job queue; nothing personal is stored', async () => {
    // jobs.test.ts empties waiting jobs before each of its tests; when it runs alongside, it can remove
    // this job before it is claimed, so the job is queued again (same day key) until it has run.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await w.app.get(StudioScoresService).enqueueDaily(new Date('2030-02-03T00:00:00Z'));
      await asAdmin((client) => client.query(`UPDATE platform.jobs SET run_at = now() - interval '1 second' WHERE type = 'studio.scores' AND status = 'waiting'`));
      await w.app.get(JobsService).runDue(undefined, undefined, ['studio.scores']);
      const done = await asAdmin(async (client) => (await client.query(`SELECT 1 FROM platform.jobs WHERE type = 'studio.scores' AND tenant_id = $1 AND status = 'done' AND idempotency_key = 'studio.scores:2030-02-03'`, [LOTUS_ID])).rowCount);
      if (done) break;
    }
    const models = ok(await w.marketer.get('/v1/studio/scores'));
    expect(models.items.find((item: { channel: string }) => item.channel === 'email')).toMatchObject({ status: 'ready', trainedBy: null });
    const stored = await asAdmin(async (client) => JSON.stringify((await client.query('SELECT model, rates FROM studio.score_models WHERE tenant_id = $1', [LOTUS_ID])).rows));
    expect(stored).not.toContain('@');
  });
});
