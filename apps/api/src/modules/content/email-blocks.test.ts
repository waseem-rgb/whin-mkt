// M06-02: the email builder — the block document (checked, cleaned, the footer always last), the
// renderer (table layout, inline styles, escaping, no scripts or handlers, RTL with mirrored
// columns, dark mode, the footer with the unsubscribe link and address always present, the
// plain-text part) and saving as a template over the API (M05 rules: versions, approval reset,
// audit, permissions, Agency brand scope, company isolation, library images).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { DEFAULT_KIT } from './brand-kit-rules.js';
import { BLOCK_SCHEMA, type EmailDocument, formatPrice, parseDocument, parseEmailBody, readLink, type RenderContext, renderDocument, starterDocument } from './email-blocks.js';
import { bodyDiff, sampleValues } from './template-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const SEEDED_LOTUS = '7e3a0000-0000-4000-8000-100000000005';
const SEEDED_DESERT = '7e3a0000-0000-4000-8000-200000000002';
const LOTUS_BANNER = 'a55e0000-0000-4000-8000-100000000004';
const DESERT_BANNER = 'a55e0000-0000-4000-8000-200000000003';

const FOOTER = { senderName: 'Lotus Home', address: '4th Floor, Palm Court, MG Road, Bengaluru 560001', registration: '', unsubscribeLine: 'Unsubscribe: {{unsubscribe_link}}', legal: '' };

function context(extra: Partial<RenderContext> = {}): RenderContext {
  return {
    language: 'en',
    direction: 'ltr',
    subject: 'Hello {{first_name}}',
    preheader: 'Our new collection',
    brandName: 'Lotus Home',
    colours: DEFAULT_KIT.colours,
    fonts: { heading: 'Georgia, serif', body: 'Arial, sans-serif' },
    logo: null,
    darkLogo: null,
    footer: FOOTER,
    values: sampleValues('en', 'Lotus Home'),
    images: {},
    scheme: 'auto',
    ...extra,
  };
}

const doc = (blocks: unknown[]): EmailDocument => {
  const parsed = parseDocument({ schema: BLOCK_SCHEMA, version: 1, blocks });
  expect(parsed.problems).toEqual([]);
  return parsed.document;
};

const codes = (blocks: unknown[]) => parseDocument({ blocks }).problems.map((problem) => `${problem.field}:${problem.code}`);

describe('The block document (M06-02)', () => {
  it('reads every block type; unknown keys are dropped; ids are kept or made', () => {
    const document = doc([
      { id: 'h', type: 'text', style: 'heading', text: 'Hi', align: 'center', onclick: 'x' },
      { type: 'image', url: 'https://images.example/a.png', alt: 'A lamp', href: '{{store_link}}' },
      { type: 'button', label: 'Shop', url: 'https://shop.example/', colour: '#ABC', textColour: '#000000' },
      { type: 'columns', columns: [{ blocks: [{ type: 'text', text: 'Left' }] }, { blocks: [{ type: 'product', name: 'Lamp', imageUrl: 'https://images.example/l.png', alt: 'Lamp', price: '1999.50', currency: 'INR', url: '{{store_link}}', buttonLabel: 'View' }] }] },
      { type: 'divider' },
      { type: 'social', links: [{ network: 'instagram', url: 'https://instagram.example/lotus' }] },
      { type: 'footer', preferences: true },
    ]);
    expect(document.blocks.map((block) => block.type)).toEqual(['text', 'image', 'button', 'columns', 'divider', 'social', 'footer']);
    expect(document.blocks[0]).toEqual({ id: 'h', type: 'text', style: 'heading', text: 'Hi', align: 'center' });
    expect(document.blocks[2]).toMatchObject({ colour: '#aabbcc', textColour: '#000000' });
    expect(new Set(document.blocks.map((block) => block.id)).size).toBe(7);
  });

  it('the footer cannot be removed: added when missing, moved to the end, only one', () => {
    expect(doc([{ type: 'text', text: 'Hi' }]).blocks.map((block) => block.type)).toEqual(['text', 'footer']);
    expect(doc([{ type: 'footer' }, { type: 'text', text: 'Hi' }, { type: 'footer' }]).blocks.map((block) => block.type)).toEqual(['text', 'footer']);
  });

  it('refuses unknown blocks, columns in columns, the footer in a column, and 1 or 4 columns', () => {
    expect(codes([{ type: 'script' }])).toEqual(['body.blocks.0:email_blocks_invalid']);
    expect(codes([{ type: 'columns', columns: [{ blocks: [{ type: 'columns', columns: [] }] }, { blocks: [] }] }])).toEqual(['body.blocks.0.columns.0.blocks.0:email_block_nesting']);
    expect(codes([{ type: 'columns', columns: [{ blocks: [{ type: 'footer' }] }, { blocks: [] }] }])).toEqual(['body.blocks.0.columns.0.blocks.0:email_block_nesting']);
    expect(codes([{ type: 'columns', columns: [{ blocks: [] }] }])).toEqual(['body.blocks.0.columns:email_blocks_invalid']);
    expect(codes([{ type: 'columns', columns: [{ blocks: [] }, { blocks: [] }, { blocks: [] }, { blocks: [] }] }])).toEqual(['body.blocks.0.columns:email_blocks_invalid']);
    expect(parseDocument({ schema: BLOCK_SCHEMA, version: 2, blocks: [] }).problems).toEqual([{ field: 'body.blocks', code: 'email_blocks_version' }]);
    expect(codes(Array.from({ length: 45 }, () => ({ type: 'divider' })))).toContain('body.blocks:email_blocks_too_many');
  });

  it('links: https or one link variable only; alt text, prices and variables are checked', () => {
    expect(readLink('https://shop.example/a?b=1')).toBe('https://shop.example/a?b=1');
    expect(readLink(' {{ store_link }} ')).toBe('{{store_link}}');
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'http://shop.example', 'data:text/html,x', '//shop.example', '/relative', 'https://user:pw@shop.example', '{{first_name}}', 'https://shop.example/{{offer_code}}', 'https://a.example/"onmouseover="x']) {
      expect(readLink(bad), bad).toBeNull();
    }
    expect(codes([{ type: 'button', label: 'Go', url: 'javascript:alert(1)' }])).toEqual(['body.blocks.0.url:email_block_link_invalid']);
    expect(codes([{ type: 'image', url: 'https://images.example/a.png', alt: '' }])).toEqual(['body.blocks.0.alt:field_required']);
    expect(codes([{ type: 'image', url: '{{store_link}}', alt: 'x' }])).toEqual(['body.blocks.0.url:email_block_link_invalid']);
    expect(codes([{ type: 'text', text: 'See [here](javascript:alert(1))' }])).toEqual(['body.blocks.0.text:email_block_link_invalid']);
    expect(codes([{ type: 'text', text: 'Hi {{coupon}}' }])).toEqual(['body.blocks.0.text:template_variable_unknown']);
    expect(codes([{ type: 'product', name: 'Lamp', imageUrl: 'https://i.example/a.png', alt: 'Lamp', price: '19.999', currency: 'INR', url: '{{store_link}}', buttonLabel: 'View' }])).toEqual(['body.blocks.0.price:email_block_price_invalid']);
    expect(codes([{ type: 'product', name: 'Lamp', imageUrl: 'https://i.example/a.png', alt: 'Lamp', price: '1e5', currency: 'BTC', url: '{{store_link}}', buttonLabel: 'View' }])).toEqual(['body.blocks.0.price:email_block_price_invalid', 'body.blocks.0.currency:invalid_choice']);
    expect(codes([{ type: 'social', links: [{ network: 'myspace', url: 'http://x.example' }] }])).toEqual(['body.blocks.0.links.0.network:invalid_choice', 'body.blocks.0.links.0.url:email_block_link_invalid']);
  });

  it('an email body with blocks: the "body" text is made from the blocks (never taken from the request)', () => {
    const parsed = parseEmailBody({ subject: 'Hi', body: '<script>ignored</script>', blocks: { blocks: [{ type: 'text', text: 'Hello **{{first_name}}**, see [the shop]({{store_link}})' }, { type: 'button', label: 'Shop now', url: '{{store_link}}' }] } }, 'en');
    expect(parsed.problems).toEqual([]);
    expect(parsed.body.body).toBe('Hello {{first_name}}, see the shop\n\nShop now');
    expect(parsed.body.blocks?.blocks.at(-1)?.type).toBe('footer');
    expect(parseEmailBody({ subject: 'Hi', blocks: { blocks: [{ type: 'divider' }] } }, 'en').problems).toEqual([{ field: 'body.blocks', code: 'field_required' }]);
    // Without blocks it is the M05 plain-text email.
    expect(parseEmailBody({ subject: 'Hi', body: 'Hello' }, 'en')).toMatchObject({ document: null, body: { body: 'Hello' } });
  });

  it('a change to any block setting is a change (a new version)', () => {
    const a = { subject: 'Hi', body: 'x', blocks: doc([{ type: 'button', label: 'Go', url: '{{store_link}}' }]) };
    const b = { ...a, blocks: doc([{ type: 'button', label: 'Go', url: '{{store_link}}', colour: '#000000' }]) };
    expect(bodyDiff(a, b).map((change) => change.field)).toEqual(['blocks.0']);
    expect(bodyDiff(a, b)[0]!.after).toContain('colour=#000000');
  });
});

describe('The email renderer (M06-02)', () => {
  const everything = () =>
    doc([
      { type: 'text', style: 'heading', text: 'Hello {{first_name}}' },
      { type: 'text', text: '**Big** _sale_ on [lamps]({{store_link}})\n- one\n- two\n\n1. first\n2. second' },
      { type: 'image', url: 'https://images.example/a.png', alt: 'A lamp', href: 'https://shop.example/lamps' },
      { type: 'button', label: 'Shop now', url: '{{store_link}}' },
      { type: 'columns', columns: [{ blocks: [{ type: 'text', text: 'Left column' }] }, { blocks: [{ type: 'text', text: 'Right column' }] }] },
      { type: 'product', name: 'Lamp', imageUrl: 'https://images.example/l.png', alt: 'Lamp', price: '1999.5', currency: 'INR', url: '{{store_link}}', buttonLabel: 'View' },
      { type: 'divider' },
      { type: 'social', links: [{ network: 'instagram', url: 'https://instagram.example/lotus' }] },
    ]);

  it('structure: table layout, 600 px, inline styles, the markup as tags, one column on phones', () => {
    const { html } = renderDocument(everything(), context());
    expect(html.startsWith('<!doctype html><html lang="en" dir="ltr">')).toBe(true);
    expect(html).toContain('<table role="presentation" class="wm-container wm-card" width="600"');
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(html).toContain('@media only screen and (max-width:620px){.wm-container{width:100%!important;');
    expect(html).toContain('.wm-col{display:block!important;width:100%!important;');
    expect(html).toContain('<strong>Big</strong> <em>sale</em> on <a href="https://example.com/shop"');
    expect(html).toMatch(/<ul [^>]*><li [^>]*>one<\/li><li [^>]*>two<\/li><\/ul>/);
    expect(html).toMatch(/<ol [^>]*><li [^>]*>first<\/li>/);
    expect(html).toContain('<h2 ');
    expect(html).toContain('Hello Sam');
    expect(html).toContain('alt="A lamp"');
    expect(html).toContain('₹1,999.50');
    expect(html).toContain('>Instagram</a>');
    expect(html.match(/class="wm-col"/g)).toHaveLength(2);
    // The preheader is hidden text; the subject is the title.
    expect(html).toContain('<title>Hello Sam</title>');
    expect(html).toContain('Our new collection</div>');
    // No style sheets or fonts from outside.
    expect(html).not.toMatch(/<link|@import|@font-face|fonts\.googleapis/);
  });

  it('escapes everything typed: no script, no event handler, no javascript: link survives', () => {
    const evil = parseDocument({
      blocks: [
        { type: 'text', text: '<script>alert(1)</script> <img src=x onerror=alert(1)> "quoted" \'single\'' },
        { type: 'image', url: 'https://images.example/a.png', alt: '" onerror="alert(1)' },
        { type: 'button', label: '<b onmouseover=alert(1)>Go</b>', url: '{{store_link}}' },
        { type: 'text', text: '[click](javascript:alert(1)) and [ok](https://ok.example/)' },
      ],
    });
    const values = { ...sampleValues('en', 'Lotus'), first_name: '<script>alert("x")</script>' };
    const { html, text } = renderDocument(evil.document, context({ values, subject: 'Hi {{first_name}}' }));
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img src=x/i);
    expect(html).not.toMatch(/\son[a-z]+="/i);
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('alt="&quot; onerror=&quot;alert(1)"');
    expect(html).toContain('&lt;b onmouseover=alert(1)&gt;Go&lt;/b&gt;');
    expect(html).toContain('[click](javascript:alert(1))');
    expect(html).toContain('<a href="https://ok.example/"');
    expect(html).toContain('<title>Hi &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</title>');
    expect(text).toContain('<script>alert(1)</script>');
  });

  it('Arabic: right to left, right aligned, columns mirrored by direction', () => {
    const document = doc([
      { type: 'text', text: 'مرحبًا {{first_name}}' },
      { type: 'columns', columns: [{ blocks: [{ type: 'text', text: 'الأول' }] }, { blocks: [{ type: 'text', text: 'الثاني' }] }] },
    ]);
    const { html } = renderDocument(document, context({ language: 'ar', direction: 'rtl', values: sampleValues('ar', 'ديزرت بلوم'), footer: { ...FOOTER, unsubscribeLine: 'لإلغاء الاشتراك: {{unsubscribe_link}}' } }));
    expect(html.startsWith('<!doctype html><html lang="ar" dir="rtl">')).toBe(true);
    expect(html).toContain('text-align:right');
    expect(html).not.toContain('text-align:left');
    expect(html).toMatch(/<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl"><tr><td class="wm-col"/);
    expect(html).toContain('مرحبًا سارة');
    expect(html).toContain('>لإلغاء الاشتراك</a>');
    expect(formatPrice('149', 'AED', 'ar')).toMatch(/149\.00/);
  });

  it('dark mode: follows the device by default, forced dark or light for the preview', () => {
    const auto = renderDocument(everything(), context()).html;
    expect(auto).toContain('<meta name="color-scheme" content="light dark">');
    expect(auto).toContain('@media (prefers-color-scheme: dark){.wm-bg{background:#0f1115!important;}');
    expect(auto).toContain('[data-ogsc] .wm-text');
    const dark = renderDocument(everything(), context({ scheme: 'dark' })).html;
    expect(dark).not.toContain('prefers-color-scheme');
    expect(dark).toContain('.wm-bg{background:#0f1115!important;}');
    const light = renderDocument(everything(), context({ scheme: 'light' })).html;
    expect(light).toContain('content="light only"');
    expect(light).not.toContain('#0f1115');
    // A dark logo, when the kit has one, takes the light one's place in dark mode.
    const logos = renderDocument(everything(), context({ logo: { url: '/v1/assets/a/file', alt: 'Logo', width: 1, height: 1 }, darkLogo: { url: '/v1/assets/b/file', alt: 'Logo', width: 1, height: 1 } })).html;
    expect(logos).toContain('class="wm-logo-light"');
    expect(logos).toContain('class="wm-logo-dark" style="display:none;');
  });

  it('the footer is always there: address and unsubscribe link, even without a kit footer', () => {
    const document = doc([{ type: 'text', text: 'Hi' }]);
    const { html, text } = renderDocument(document, context());
    expect(html).toContain(FOOTER.address);
    expect(html).toContain('<a href="https://example.com/u/sample"');
    expect(text).toContain('Unsubscribe: https://example.com/u/sample');
    // The kit's line already says "Unsubscribe:": the plain text does not repeat it (system test CAN-WAIT 4).
    expect(text).not.toContain('Unsubscribe: Unsubscribe:');
    // A line without its own label gets one.
    const unlabelled = renderDocument(document, context({ footer: { ...FOOTER, unsubscribeLine: 'Not interested? {{unsubscribe_link}}' } })).text;
    expect(unlabelled).toContain('Not interested? Unsubscribe: https://example.com/u/sample');
    // No footer in the kit: the link is still added.
    const bare = renderDocument({ ...document, blocks: [{ id: 't', type: 'text', style: 'body', text: 'Hi', align: 'start' }] }, context({ footer: null }));
    expect(bare.html).toContain('>Unsubscribe</a>');
    // Preferences link when the footer block asks for it.
    const prefs = renderDocument(doc([{ type: 'text', text: 'Hi' }, { type: 'footer', preferences: true }]), context());
    expect(prefs.html).toContain('>Email preferences</a>');
  });

  it('saved HTML keeps the {{variables}} for the sender; previews fill the sample contact', () => {
    const kept = renderDocument(everything(), context({ values: null }));
    expect(kept.html).toContain('Hello {{first_name}}');
    expect(kept.html).toContain('href="{{store_link}}"');
    expect(kept.html).toContain('href="{{unsubscribe_link}}"');
    expect(kept.text).toContain('Unsubscribe: {{unsubscribe_link}}');
    const filled = renderDocument(everything(), context());
    expect(filled.html).not.toContain('{{');
  });

  it('the plain-text part: words, lists, links written out, footer', () => {
    const { text } = renderDocument(everything(), context());
    expect(text).toContain('Hello Sam');
    expect(text).toContain('Big sale on lamps (https://example.com/shop)');
    expect(text).toContain('- one\n- two');
    expect(text).toContain('Shop now: https://example.com/shop');
    expect(text).toContain('Lamp — ₹1,999.50');
    expect(text).toContain('Instagram: https://instagram.example/lotus');
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it('every starter document is valid in every language', () => {
    for (const language of ['en', 'ar', 'hi'] as const) expect(parseDocument(starterDocument(language)).problems).toEqual([]);
  });
});

describe('The email builder over the API (M06-02)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let marketer: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brands: { id: string; name: string }[];
  const brand = (name: string) => brands.find((item) => item.name === name)!.id;
  const blocks = (extra: unknown[] = []) => ({
    schema: BLOCK_SCHEMA,
    version: 1,
    blocks: [
      { id: 'h', type: 'text', style: 'heading', text: 'Hello {{first_name|there}}' },
      { id: 'i', type: 'image', assetId: LOTUS_BANNER, alt: 'Festive banner' },
      { id: 'c', type: 'button', label: 'Shop now', url: '{{store_link}}' },
      ...extra,
    ],
  });
  const create = (agent: request.Agent, extra: Record<string, unknown> = {}) =>
    agent.post('/v1/templates').send({ brandId: brand('Lotus Home'), name: `Blocks ${unique()}`, channel: 'email', language: 'en', category: 'promotional', body: { subject: 'Our new collection', preheader: 'Fresh picks', blocks: blocks() }, ...extra });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brands = (await marketer.get('/v1/brands').expect(200)).body.items;
  });

  afterAll(async () => {
    await app.close();
  });

  it('the seeded block emails: Lotus Home in English, Desert Bloom in Arabic (right to left)', async () => {
    const lotus = (await viewer.get(`/v1/templates/${SEEDED_LOTUS}`).expect(200)).body;
    expect(lotus.latest.body.blocks.schema).toBe(BLOCK_SCHEMA);
    expect(lotus.preview.problems).toEqual([]);
    expect(lotus.preview.blocked).toBe(false);
    expect(lotus.preview.html).toContain('dir="ltr"');
    expect(lotus.preview.html).toContain('/v1/assets/a55e0000-0000-4000-8000-100000000004/file?variant=email&amp;inline=1');
    expect(lotus.preview.text).toContain('Unsubscribe: https://example.com/u/sample');
    expect(lotus.can.edit).toBe(false);
    const bloom = (await desert.get(`/v1/templates/${SEEDED_DESERT}`).expect(200)).body;
    expect(bloom.language).toBe('ar');
    expect(bloom.preview.problems).toEqual([]);
    expect(bloom.preview.html).toContain('<html lang="ar" dir="rtl">');
    expect(bloom.preview.html).toContain('ديزرت بلوم للتجارة');
    await desert.get(`/v1/templates/${SEEDED_LOTUS}`).expect(404);
  });

  it('preview: forced dark or light, the plain-text part, nothing saved', async () => {
    const before = (await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM content.items WHERE tenant_id = $1`, [LOTUS_ID]))).rows[0].n;
    const body = { subject: 'Hi', blocks: blocks() };
    const dark = (await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'email', language: 'en', body, scheme: 'dark' }).expect(200)).body;
    expect(dark.html).toContain('.wm-bg{background:#0f1115!important;}');
    expect(dark.html).not.toContain('prefers-color-scheme');
    expect(dark.text).toContain('Shop now: https://example.com/shop');
    const light = (await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'email', language: 'en', body, scheme: 'light' }).expect(200)).body;
    expect(light.html).toContain('light only');
    await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'email', language: 'en', body, scheme: 'sepia' }).expect(400);
    // A bad block is a problem in the preview (refused on save).
    const bad = (await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'email', language: 'en', body: { subject: 'Hi', blocks: blocks([{ type: 'button', label: 'x', url: 'javascript:alert(1)' }]) } }).expect(200)).body;
    expect(bad.problems).toEqual([expect.objectContaining({ field: 'body.blocks.3.url', code: 'email_block_link_invalid' })]);
    expect((await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM content.items WHERE tenant_id = $1`, [LOTUS_ID]))).rows[0].n).toBe(before);
  });

  it('save as template: version 1 with the blocks and the stored HTML, audited, the image in "Used in"', async () => {
    const created = (await create(marketer).expect(201)).body;
    expect(created).toMatchObject({ channel: 'email', status: 'draft', version: 1 });
    expect(created.latest.body.body).toBe('Hello {{first_name|there}}\n\nShop now');
    expect(created.latest.body.blocks.blocks.map((block: { type: string }) => block.type)).toEqual(['text', 'image', 'button', 'footer']);
    const stored = (await asAdmin((client) => client.query(`SELECT html FROM content.item_versions WHERE item_id = $1 AND version = 1`, [created.id]))).rows[0].html as string;
    expect(stored).toContain('Hello {{first_name|there}}');
    expect(stored).toContain('href="{{unsubscribe_link}}"');
    expect(stored).not.toMatch(/<script/i);
    const audit = (await asAdmin((client) => client.query(`SELECT action, after FROM audit.entries WHERE record_id = $1 ORDER BY occurred_at, id`, [created.id]))).rows;
    expect(audit[0]).toMatchObject({ action: 'create', after: { channel: 'email', version: 1, status: 'draft', builtWithBlocks: true } });
    const asset = (await marketer.get(`/v1/assets/${LOTUS_BANNER}`).expect(200)).body;
    expect(asset.usage).toContainEqual(expect.objectContaining({ type: 'template', id: created.id, href: `/content/templates/${created.id}` }));
    // The stored HTML is append-only like the body.
    await expect(asAdmin((client) => client.query(`UPDATE content.item_versions SET html = 'x' WHERE item_id = $1`, [created.id]))).rejects.toThrow(/append-only/);
  });

  it('editing an approved block email saves a new Draft version (the approved one stays); same blocks: no new version', async () => {
    const created = (await create(marketer).expect(201)).body;
    await marketer.post(`/v1/templates/${created.id}/submit`).expect(200);
    const request = (await asAdmin((client) => client.query(`SELECT inbox_request_id FROM content.item_versions WHERE item_id = $1`, [created.id]))).rows[0].inbox_request_id;
    await manager.post(`/v1/inbox/${request}/approve`).send({}).expect(200);
    const same = (await marketer.put(`/v1/templates/${created.id}`).send({ body: created.latest.body }).expect(200)).body;
    expect(same.version).toBe(1);
    const changed = blocks();
    (changed.blocks[2] as Record<string, unknown>).colour = '#000000';
    const saved = (await marketer.put(`/v1/templates/${created.id}`).send({ body: { subject: 'Our new collection', preheader: 'Fresh picks', blocks: changed } }).expect(200)).body;
    expect(saved).toMatchObject({ version: 2, status: 'draft', approvedVersion: 1 });
    const audit = (await asAdmin((client) => client.query(`SELECT action, before, after FROM audit.entries WHERE record_id = $1 AND action = 'update' ORDER BY occurred_at DESC, id DESC LIMIT 1`, [created.id]))).rows[0];
    expect(audit.after['blocks.2']).toContain('colour=#000000');
    expect(audit.after).toMatchObject({ version: 2, status: 'draft' });
    // The category is locked once a version is approved (WD-35).
    await marketer.put(`/v1/templates/${created.id}`).send({ category: 'service' }).expect(409);
  });

  it('refuses bad blocks and unusable images on save; warns on low-contrast buttons', async () => {
    const bad = await create(marketer, { body: { subject: 'Hi', blocks: blocks([{ type: 'image', url: 'http://insecure.example/a.png', alt: 'x' }]) } }).expect(400);
    expect(bad.body.error.fields).toEqual([expect.objectContaining({ field: 'body.blocks.3.url', code: 'email_block_link_invalid' })]);
    // Another company's image (row-level security hides it) and another brand's image.
    const foreign = await create(marketer, { body: { subject: 'Hi', blocks: { blocks: [{ type: 'image', assetId: DESERT_BANNER, alt: 'x' }, { type: 'text', text: 'Hi' }] } } }).expect(400);
    expect(foreign.body.error.fields).toEqual([expect.objectContaining({ field: 'body.blocks.0.image', code: 'email_block_image_unusable' })]);
    await create(marketer, { brandId: brand('Lotus Kids') }).expect(400);
    const preview = (await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'email', language: 'en', body: { subject: 'Hi', blocks: blocks([{ type: 'button', label: 'Pale', url: '{{store_link}}', colour: '#ffffff', textColour: '#eeeeee' }]) } }).expect(200)).body;
    expect(preview.warnings).toContainEqual(expect.objectContaining({ code: 'email_button_contrast', field: 'body.blocks.3.colour' }));
  });

  it('permissions: Viewer reads only; Agency only its brands; another company sees nothing', async () => {
    await create(viewer).expect(403);
    // Agency: Lotus Home is theirs (the banner is Lotus Home's own), Lotus Kids is not.
    const own = (await create(agency).expect(201)).body;
    expect(own.brand.name).toBe('Lotus Home');
    await create(agency, { brandId: brand('Lotus Kids'), body: { subject: 'Hi', blocks: { blocks: [{ type: 'text', text: 'Hi' }] } } }).expect(400);
    await desert.get(`/v1/templates/${own.id}`).expect(404);
    await desert.put(`/v1/templates/${own.id}`).send({ body: { subject: 'x', blocks: blocks() } }).expect(404);
  });
});
