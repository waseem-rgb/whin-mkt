// M23-02: product descriptions from the catalogue and the connected store — the facts rule
// (unit), the product list with sources, a batch (one description per product, Written / Not
// written with reasons, one agent action, one per-person use per product), writing again adds a
// version, the facts rule on later saves, the CSV export (formula-safe), who may, isolation.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER } from '../../../test/sample-data.js';
import { ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { AI_LIMITS } from '../ai/ai-scope.js';
import { factChecks, numbersIn, productKey } from './product-facts.js';
import { parseBody } from './studio-kinds.js';

// Timeline events are append-only: a store product name of its own per run.
const MAT = `Bamboo mat ${Date.now().toString(36)}`;
const facts = { name: 'Linen cushion 45 cm', description: 'Sage green, pure linen.', category: 'Cushions', price: '1299.00', currency: 'INR', store: null };

describe('M23-02 product facts (unit)', () => {
  it('numbers in the copy must be in the facts; digits in any script; the price as written', () => {
    expect(numbersIn('Only ₹1,299.00 or ١٢٩٩ — ४५ cm')).toEqual(['1299', '1299', '45']);
    expect(factChecks(['A 45 cm cushion for ₹1,299'], facts)).toEqual([]);
    expect(factChecks(['Now 20% off, 3 colours'], facts).map((item) => `${item.code}:${item.term}`)).toEqual(['fact_not_given:20', 'fact_not_given:3']);
    // A store product has no price: any price is refused.
    expect(factChecks(['Just 999'], { ...facts, price: null, currency: null })).toHaveLength(1);
    expect(productKey('catalogue', ' Linen  Cushion ')).toBe(productKey('catalogue', 'linen cushion'));
    expect(productKey('store', 'Linen cushion', 'shopify')).not.toBe(productKey('store', 'Linen cushion', 'woocommerce'));
  });

  it('only the parts asked for are written and required', () => {
    const { body, problems } = parseBody('product_description', { short: 'Soft.', parts: ['short'] });
    expect(problems).toEqual([]);
    expect(body).toEqual({ seoTitle: '', short: 'Soft.', long: '', bullets: [], parts: ['short'] });
    expect(parseBody('product_description', { short: 'Soft.' }).problems.map((p) => p.path)).toEqual(['seoTitle', 'long', 'bullets']);
  });
});

// Desert Bloom's data: the Lotus catalogue and store connections belong to other test files that
// run at the same time.
const TENANT = DESERT_BLOOM_ID;

describe('M23-02 product descriptions through the API', () => {
  let w: StudioWorld;
  let home: string;
  const catalogue = () =>
    asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.catalogue_items WHERE tenant_id = $1`, [TENANT]);
      await client.query(
        `INSERT INTO ai.catalogue_items (tenant_id, brand_id, position, name, description, price, currency, category) VALUES
           ($1, $2, 1, 'Linen cushion 45 cm', 'Sage green, pure linen.', 1299, 'INR', 'Cushions'),
           ($1, $2, 2, 'Cotton throw', 'Soft cotton throw for the sofa.', NULL, NULL, 'Throws'),
           ($1, $2, 3, 'zz7-invent lamp', 'A table lamp.', 2499, 'INR', 'Lighting'),
           ($1, NULL, 1, '=HYPERLINK("http://x")', 'A tricky name.', NULL, NULL, '')`,
        [TENANT, home],
      );
    });
  const view = async (agent = w.desert, brandId = home) => ok(await agent.get(`/v1/studio/products?brandId=${brandId}`));
  const write = (keys: string[], extra: Record<string, unknown> = {}, agent = w.desert) => agent.post('/v1/studio/products/write').send({ brandId: home, language: 'en', parts: ['seoTitle', 'short', 'long', 'bullets'], products: keys, ...extra });
  const keyOf = async (name: string) => [...(await view()).catalogue, ...(await view()).store].find((item: { name: string }) => item.name === name).key as string;
  const actions = () => asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM ai.run_steps WHERE tenant_id = $1 AND agent = 'content' AND tool_kind = 'write' AND created_at > now() - interval '1 hour'`, [TENANT])).rows[0].n as number);

  beforeAll(async () => {
    w = await studioWorld();
    home = w.desertBrand;
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM studio.piece_versions WHERE piece_id IN (SELECT id FROM studio.pieces WHERE tenant_id = $1 AND kind = 'product_description')`, [TENANT]);
      await client.query(`DELETE FROM studio.pieces WHERE tenant_id = $1 AND kind = 'product_description'`, [TENANT]);
      // Connections may have sync runs: they are switched off, never deleted.
      await client.query(`UPDATE integrations.hub_connections SET status = 'not_connected' WHERE tenant_id = $1 AND provider IN ('shopify', 'woocommerce', 'magento')`, [TENANT]);
    });
  });
  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE integrations.hub_connections SET status = 'not_connected' WHERE tenant_id = $1 AND provider = 'shopify'`, [TENANT]);
      await client.query(`DELETE FROM ai.catalogue_items WHERE tenant_id = $1`, [TENANT]);
    });
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
    await catalogue();
  });

  it('lists the product list with prices; the store products appear only once a store is connected', async () => {
    const before = await view();
    expect(before.storeConnected).toBe(false);
    expect(before.store).toEqual([]);
    expect(before.catalogue.map((item: { name: string }) => item.name)).toEqual(['Linen cushion 45 cm', 'Cotton throw', 'zz7-invent lamp', '=HYPERLINK("http://x")']);
    expect(before.catalogue[0]).toMatchObject({ source: 'catalogue', price: '1299.00', currency: 'INR', category: 'Cushions' });

    await asAdmin(async (client) => {
      await client.query(`INSERT INTO integrations.hub_connections (tenant_id, provider, status) VALUES ($1, 'shopify', 'connected') ON CONFLICT (tenant_id, provider) DO UPDATE SET status = 'connected'`, [TENANT]);
      const contact = (await client.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND erased_at IS NULL LIMIT 1`, [TENANT])).rows[0].id;
      for (let i = 0; i < 2; i++)
        await client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, source, amount, currency, summary) VALUES ($1, $2, 'purchase', now(), 'shopify', 800, 'INR', $3)`, [TENANT, contact, JSON.stringify({ via: 'Shopify', item: MAT })]);
    });
    const after = await view();
    expect(after.storeConnected).toBe(true);
    expect(after.stores).toEqual([{ id: 'shopify', name: 'Shopify' }]);
    expect(after.store.find((item: { name: string }) => item.name === MAT)).toMatchObject({ source: 'store', store: 'Shopify', orders: 2, price: null });
  });

  it('a batch: one description per product, facts only (an invented price is not written), one action, one use per product', async () => {
    const keys = [await keyOf('Linen cushion 45 cm'), await keyOf(MAT), await keyOf('zz7-invent lamp')];
    const actionsBefore = await actions();
    const batch = ok(await write(keys, { parts: ['short', 'bullets'] }));
    expect(batch.written).toBe(2);
    expect(batch.notWritten).toBe(1);
    const [cushion, mat, lamp] = batch.items;
    expect(cushion).toMatchObject({ status: 'created', name: 'Linen cushion 45 cm', source: 'catalogue', version: 1 });
    expect(mat).toMatchObject({ status: 'created', source: 'store', store: 'Shopify' });
    expect(lamp.status).toBe('failed');
    expect(lamp.reasons).toEqual([{ code: 'fact_not_given', term: '999' }]);
    // ONE write action for the whole batch.
    expect((await actions()) - actionsBefore).toBe(1);

    const piece = ok(await w.desert.get(`/v1/studio/pieces/${cushion.pieceId}`));
    expect(piece).toMatchObject({ kind: 'product_description', status: 'draft', language: 'en' });
    expect(piece.body).toMatchObject({ seoTitle: '', long: '', parts: ['short', 'bullets'] });
    expect(piece.body.short).toContain('Linen cushion 45 cm');
    expect(piece.source.product).toEqual({ key: keys[0], source: 'catalogue', name: 'Linen cushion 45 cm', store: null });
    expect(piece.ai.review).toBe('proposed');

    // Writing again adds a version to the same piece.
    const again = ok(await write([keys[0]!], { parts: ['short', 'bullets'] }));
    expect(again.items[0]).toMatchObject({ status: 'created', pieceId: cushion.pieceId, version: 2 });
    expect(ok(await w.desert.get(`/v1/studio/pieces/${cushion.pieceId}`)).versions.map((v: { madeBy: string }) => v.madeBy)).toEqual(['ai', 'ai']);

    // The facts rule stays on a person's save.
    const saved = ok(await w.desert.put(`/v1/studio/pieces/${cushion.pieceId}`).send({ version: 2, body: { ...piece.body, short: 'Now 30% off this soft cushion.' } }));
    expect(saved.checks.violations).toEqual([expect.objectContaining({ code: 'fact_not_given', term: '30' })]);
    expect((await w.desert.post(`/v1/studio/pieces/${cushion.pieceId}/ready`).expect(409)).body.error.code).toBe('studio_piece_blocked');

    // The audit names the batch's pieces.
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'studio_piece' AND record_id = $1 ORDER BY occurred_at`, [cushion.pieceId])).rows.map((row) => row.action));
    expect(audit).toEqual(['create', 'update', 'update']);
  });

  it('adapt and Shorten keep the facts rule and the parts: an invented number is never written, a later one blocks Mark ready (review fix)', async () => {
    const throw_ = ok(await write([await keyOf('Cotton throw')], { parts: ['short', 'bullets'] })).items[0];
    expect(throw_.status).toBe('created');
    const original = ok(await w.desert.get(`/v1/studio/pieces/${throw_.pieceId}`));

    // Adapted: the facts and the product link are kept, the parts too.
    const adapted = ok(await w.desert.post(`/v1/studio/pieces/${throw_.pieceId}/adapt`).send({ language: 'hi' }));
    expect(adapted.status).toBe('created');
    const piece = ok(await w.desert.get(`/v1/studio/pieces/${adapted.pieceId}`));
    expect(piece.source.facts).toEqual(original.source.facts);
    expect(piece.source.product).toEqual(original.source.product);
    expect(piece.body.parts).toEqual(['short', 'bullets']);
    expect(piece.body.long).toBe('');
    // A person's later invented number still blocks Mark ready on the adapted piece.
    const saved = ok(await w.desert.put(`/v1/studio/pieces/${adapted.pieceId}`).send({ version: piece.version, body: { ...piece.body, short: `${piece.body.short} 30% छूट` } }));
    expect(saved.checks.violations).toEqual([expect.objectContaining({ code: 'fact_not_given', term: '30' })]);
    expect((await w.desert.post(`/v1/studio/pieces/${adapted.pieceId}/ready`).expect(409)).body.error.code).toBe('studio_piece_blocked');

    // The model inventing a number (fake: "zz7-invent" in the product name) is refused by adapt and Shorten.
    const renamed = ok(await w.desert.put(`/v1/studio/pieces/${throw_.pieceId}`).send({ version: original.version, name: 'zz7-invent throw', body: original.body }));
    const badAdapt = ok(await w.desert.post(`/v1/studio/pieces/${throw_.pieceId}/adapt`).send({ language: 'ar' }));
    expect(badAdapt.status).toBe('failed');
    expect(badAdapt.reasons).toContainEqual({ code: 'fact_not_given', term: '999' });
    const badShorten = ok(await w.desert.post(`/v1/studio/pieces/${throw_.pieceId}/fix`).send({ fix: 'shorten' }));
    expect(badShorten.status).toBe('failed');
    expect(badShorten.reasons).toContainEqual({ code: 'fact_not_given', term: '999' });
    expect(ok(await w.desert.get(`/v1/studio/pieces/${throw_.pieceId}`)).version).toBe(renamed.version);
  });

  it('the CSV: the chosen descriptions, formula-safe, audited', async () => {
    const key = await keyOf('=HYPERLINK("http://x")');
    const item = ok(await write([key], { parts: ['seoTitle', 'short'] })).items[0];
    expect(item.status).toBe('created');
    const res = await w.desert.get(`/v1/studio/products/export.csv?ids=${item.pieceId}`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('attachment');
    const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('product,source,language,seo_title,short,long,bullets');
    expect(lines[1]!.startsWith(`"'=HYPERLINK(""http://x"")","catalogue","en"`)).toBe(true);
    await w.desert.get('/v1/studio/products/export.csv?ids=nope').expect(400);
    await w.owner.get(`/v1/studio/products/export.csv?ids=${item.pieceId}`).expect(404);
  });

  it('checks the input, the batch size, the per-person limit, who may and the company', async () => {
    const key = await keyOf('Cotton throw');
    expect((await write([], {}).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'products' })]);
    expect((await write([key], { parts: [] }).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'parts' })]);
    expect((await write([key], { parts: ['price'] }).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'parts' })]);
    expect((await write(Array.from({ length: 21 }, (_, i) => `catalogue:${i}`)).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'products', code: 'field_too_long' })]);
    await write(['catalogue:unknown']).expect(400);
    // One per-person use per product: a batch bigger than what is left is refused before any AI call.
    await asAdmin((client) => client.query(`INSERT INTO identity.rate_limits (key, count, last_request) SELECT 'ai:studio.write:' || $1 || ':' || id, $2, $3 FROM identity.users WHERE email = $4 ON CONFLICT (key) DO UPDATE SET count = EXCLUDED.count, last_request = EXCLUDED.last_request`, [TENANT, AI_LIMITS['studio.write'] - 1, Date.now(), DESERT_OWNER]));
    const callsBefore = w.fake().requests.length;
    expect((await write([key, await keyOf('Linen cushion 45 cm')]).expect(429)).body.error.code).toBe('ai_rate_limited');
    expect(w.fake().requests.length).toBe(callsBefore);
    await w.reset();

    const lotusHome = w.brand('Lotus Home');
    await w.viewer.get(`/v1/studio/products?brandId=${lotusHome}`).expect(200);
    await w.viewer.post('/v1/studio/products/write').send({ brandId: lotusHome, language: 'en', parts: ['short'], products: ['catalogue:x'] }).expect(403);
    await w.agency.get(`/v1/studio/products?brandId=${w.brand('Lotus Kids')}`).expect(400);
    // Another company's brand is not found; its products never show.
    await w.owner.get(`/v1/studio/products?brandId=${home}`).expect(400);
    await w.desert.get(`/v1/studio/products?brandId=${lotusHome}`).expect(400);
  });
});
