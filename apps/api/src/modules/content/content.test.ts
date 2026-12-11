// M05-01 brand kits and M05-02 the asset library: contrast maths on known pairs, append-only
// versions with diff and restore, footer rules from the country pack, upload checks (magic bytes,
// sizes, SVG refusal, video location), renditions with metadata removed, folders without cycles,
// search, "Used in" and delete refusal, the campaign Assets tab, the AI alt text chip (fake
// provider, agent off, rate limit), audit, Agency brand scope, Viewer read-only, company isolation.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import { AI_LIMITS, resetAiLimits } from '../ai/ai-scope.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { FakeAiProvider } from '../ai/providers.js';
import { cleanTags, detectType, PRESETS, svgProblem, videoHasLocation } from './asset-rules.js';
import { contrastChecks, contrastRatio, DEFAULT_KIT, kitDiff, normaliseHex, parseKit, relativeLuminance, shownRatio } from './brand-kit-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const DIWALI_BANNER = 'a55e0000-0000-4000-8000-100000000004';
const LOTUS_LOGO = 'a55e0000-0000-4000-8000-100000000001';

describe('Brand kit rules (M05-01)', () => {
  it('WCAG 2.1 contrast on known pairs', () => {
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 10);
    expect(relativeLuminance('#000000')).toBe(0);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 10);
    expect(contrastRatio('#ffffff', '#ffffff')).toBe(1);
    // The order of the two colours does not matter.
    expect(contrastRatio('#ffffff', '#767676')).toBeCloseTo(contrastRatio('#767676', '#ffffff'), 12);
    // #767676 is the lightest grey that passes AA on white; #777777 just fails.
    expect(shownRatio(contrastRatio('#767676', '#ffffff'))).toBe('4.54');
    expect(contrastRatio('#777777', '#ffffff')).toBeLessThan(4.5);
    expect(shownRatio(contrastRatio('#777777', '#ffffff'))).toBe('4.47');
    expect(shownRatio(contrastRatio('#ff0000', '#ffffff'))).toBe('3.99');
    expect(shownRatio(contrastRatio('#0000ff', '#ffffff'))).toBe('8.59');
    expect(shownRatio(contrastRatio('#008000', '#ffffff'))).toBe('5.13');
    // Shown values are cut, never rounded up past a threshold.
    expect(shownRatio(4.4999)).toBe('4.49');
  });

  it('levels: AAA, AA and fail with the right threshold per pair', () => {
    const checks = contrastChecks({ primary: '#ff0000', secondary: '#000000', accent: '#000000', text: '#777777', background: '#ffffff', buttonText: '#ffffff' });
    const by = Object.fromEntries(checks.map((check) => [check.pair, check]));
    // Body text: normal size, needs 4.5.
    expect(by.text_background).toMatchObject({ level: 'fail', aa: 4.5, aaa: 7 });
    // Primary on background: large text / interface, needs 3 (red on white 3.99 passes AA, not AAA 4.5).
    expect(by.primary_background).toMatchObject({ level: 'aa', aa: 3, aaa: 4.5 });
    expect(by.button_text_primary).toMatchObject({ level: 'fail', ratio: '3.99' });
    expect(contrastChecks(DEFAULT_KIT.colours).every((check) => check.level !== 'fail')).toBe(true);
  });

  it('colours: hex only (3 or 6 digits), footers: sender, address and the unsubscribe placeholder', () => {
    expect(normaliseHex('#ABC')).toBe('#aabbcc');
    expect(normaliseHex(' #1D4ED8 ')).toBe('#1d4ed8');
    expect(normaliseHex('red')).toBeNull();
    expect(normaliseHex('#12345')).toBeNull();
    const rules = { unsubscribeRequired: true, defaultLanguage: 'en' as const, packLanguages: ['en' as const, 'hi' as const] };
    const footer = { senderName: 'Lotus', address: 'MG Road, Bengaluru', registration: '', unsubscribeLine: 'Unsubscribe: {{unsubscribe_link}}', legal: '' };
    const ok = parseKit({ ...DEFAULT_KIT, footers: { en: footer } }, rules);
    expect(ok.problems).toEqual([]);
    expect(ok.warnings.map((warning) => warning.code).sort()).toEqual(['footer_language_missing', 'registration_missing']);
    const codes = (kit: unknown) => parseKit(kit, rules).problems.map((problem) => `${problem.field}:${problem.code}`);
    expect(codes({ ...DEFAULT_KIT, footers: {} })).toEqual(['footers.en.senderName:brand_kit_footer_default_language']);
    expect(codes({ ...DEFAULT_KIT, footers: { en: { ...footer, unsubscribeLine: 'Unsubscribe any time' } } })).toEqual(['footers.en.unsubscribeLine:brand_kit_unsubscribe_missing']);
    expect(codes({ ...DEFAULT_KIT, footers: { en: { ...footer, address: '' } } })).toEqual(['footers.en.address:field_required']);
    expect(codes({ ...DEFAULT_KIT, footers: { en: { ...footer, legal: '<b>Terms</b>' } } })).toEqual(['footers.en.legal:brand_kit_footer_text']);
    expect(codes({ ...DEFAULT_KIT, footers: { en: { ...footer, legal: 'Hello {{first_name}}' } } })).toEqual(['footers.en.legal:brand_kit_footer_text']);
    expect(codes({ ...DEFAULT_KIT, colours: { ...DEFAULT_KIT.colours, text: 'blue' }, footers: { en: footer } })).toEqual(['colours.text:brand_kit_colour_invalid']);
    expect(codes({ ...DEFAULT_KIT, fonts: { heading: 'comic-sans', body: 'arial' }, footers: { en: footer } })).toEqual(['fonts.heading:field_invalid']);
    // An Arabic footer with a Latin-only font: a warning (it falls back), never a refusal.
    const arabic = parseKit({ ...DEFAULT_KIT, fonts: { heading: 'georgia', body: 'cairo' }, footers: { en: footer, ar: footer } }, rules);
    expect(arabic.problems).toEqual([]);
    expect(arabic.warnings).toContainEqual({ code: 'font_script_missing', language: 'ar', field: 'fonts.heading', font: 'Georgia' });
  });

  it('the difference between two versions lists only what changed', () => {
    const after = { ...DEFAULT_KIT, colours: { ...DEFAULT_KIT.colours, primary: '#000000' } };
    expect(kitDiff(DEFAULT_KIT, after)).toEqual([{ path: 'colours.primary', before: '#1d4ed8', after: '#000000' }]);
    expect(kitDiff(null, DEFAULT_KIT).map((change) => change.path)).toContain('colours.primary');
  });
});

describe('Asset rules (M05-02)', () => {
  it('types come from the first bytes, never the name', () => {
    expect(detectType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(detectType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    expect(detectType(Buffer.from('GIF89a......'))).toBe('image/gif');
    expect(detectType(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(detectType(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(detectType(Buffer.from('\0\0\0\x18ftypmp42\0\0\0\0', 'latin1'))).toBe('video/mp4');
    expect(detectType(Buffer.from('\0\0\0\x14ftypqt  \0\0\0\0', 'latin1'))).toBeNull();
    expect(detectType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('image/svg+xml');
    expect(detectType(Buffer.from('<html><body>hi</body></html>'))).toBeNull();
    expect(detectType(Buffer.from('MZ\x90\0'))).toBeNull();
  });

  it('SVG: only drawings are accepted', () => {
    const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
    expect(svgProblem(svg('<circle r="4" fill="url(#g)"/><use href="#a"/>'))).toBeNull();
    expect(svgProblem(svg('<script>alert(1)</script>'))).toBe('script');
    expect(svgProblem(svg('<rect onload="alert(1)"/>'))).toBe('event_handler');
    expect(svgProblem(svg('<a href="javascript:alert(1)"><rect/></a>'))).toBe('javascript_link');
    expect(svgProblem(svg('<foreignObject><div/></foreignObject>'))).toBe('foreign_object');
    expect(svgProblem(`<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${svg('')}`)).toBe('doctype');
    expect(svgProblem(svg('<image href="https://tracker.example/p.png"/>'))).toBe('external_reference');
    expect(svgProblem(svg('<rect style="fill:url(https://x.example/a)"/>'))).toBe('external_reference');
    expect(svgProblem(svg('<style>@import url(x.css);</style>'))).toBe('stylesheet');
    expect(svgProblem(svg('<a><set attributeName="href" to="https://x.example"/></a>'))).toBe('animated_link');
    expect(svgProblem(svg('<image href="data:image/png;base64,iVBORw0KGgo="/>'))).toBeNull();
  });

  it('SVG: prefixes, other namespaces and CSS escapes do not get past the check (M05 system test)', () => {
    const ns = 'xmlns="http://www.w3.org/2000/svg"';
    // The reviewer's files.
    expect(svgProblem(`<svg ${ns} xmlns:svg="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg>`)).toBe('script');
    expect(svgProblem(`<svg ${ns} xmlns:h="http://www.w3.org/1999/xhtml"><h:script>alert(1)</h:script></svg>`)).not.toBeNull();
    expect(svgProblem(`<svg ${ns} xmlns:svg="http://www.w3.org/2000/svg"><svg:foreignObject><p>x</p></svg:foreignObject></svg>`)).toBe('foreign_object');
    expect(svgProblem(`<svg ${ns}><rect style="fill:u\\72l(https://evil.example/a)"/></svg>`)).toBe('css_escape');
    expect(svgProblem(`<svg ${ns}><rect style='fill:image-set("https://evil.example/a.png" 1x)'/></svg>`)).toBe('external_reference');
    // Close relatives.
    expect(svgProblem(`<svg ${ns}><style>rect{fill:-webkit-image-set("https://e.example/a" 1x)}</style></svg>`)).toBe('external_reference');
    expect(svgProblem(`<svg ${ns}><style><![CDATA[rect{fill:u\\72l(https://e.example/a)}]]></style></svg>`)).toBe('css_escape');
    expect(svgProblem(`<svg ${ns}><style>rect{fill:u&#92;72l(https://e.example/a)}</style></svg>`)).toBe('css_escape');
    expect(svgProblem(`<svg ${ns}><rect fill="u&#x5c;72l(https://e.example/a)"/></svg>`)).toBe('css_escape');
    expect(svgProblem(`<svg ${ns} xmlns:x="http://www.w3.org/1999/xhtml"><x:div/></svg>`)).toBe('foreign_namespace');
    expect(svgProblem(`<svg ${ns} xmlns:m="http://www.w3.org/1998/Math/MathML"><m:math/></svg>`)).toBe('foreign_namespace');
    expect(svgProblem(`<svg xmlns="http://www.w3.org/1999/xhtml"><rect/></svg>`)).toBe('foreign_namespace');
    expect(svgProblem(`<svg ${ns}><g xmlns="http://www.w3.org/1999/xhtml"><rect/></g></svg>`)).toBe('foreign_namespace');
    expect(svgProblem(`<svg ${ns}><unknown:rect/></svg>`)).toBe('foreign_namespace');
    expect(svgProblem(`<svg ${ns} xmlns:q="http://www.w3.org/2000/svg"><q:handler>x</q:handler></svg>`)).toBe('script');
    expect(svgProblem(`<svg ${ns} xmlns:l="http://www.w3.org/1999/xlink"><a l:href="&#x6a;avascript:alert(1)"><rect/></a></svg>`)).not.toBeNull();
    expect(svgProblem(`<svg ${ns}><rect fill="&bogus;"/></svg>`)).toBe('malformed');
    expect(svgProblem(`<svg ${ns}><g><rect/></svg>`)).toBe('malformed');
    expect(svgProblem(`<?xml-stylesheet href="#x"?><svg ${ns}/>`)).toBe('stylesheet');
    expect(svgProblem(`<svg ${ns}><?php echo 1 ?></svg>`)).toBe('malformed');
    expect(svgProblem(`<svg ${ns}/><svg ${ns}/>`)).toBe('malformed');
    // Ordinary drawings (also from drawing tools) still pass.
    expect(svgProblem(`<?xml version="1.0" encoding="UTF-8"?>\n<!-- logo -->\n<svg ${ns} xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" viewBox="0 0 10 10" xml:space="preserve"><sodipodi:namedview inkscape:zoom="1"/><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><style><![CDATA[.a{fill:url(#g);font-family:"Noto Sans",sans-serif}]]></style><svg:rect class="a" width="10" height="10" fill="url(#g)"/><use xlink:href="#g"/><text x="1" y="5">A &amp; B</text></svg>`)).toBeNull();
  });

  it('videos with a recorded place, tags', () => {
    expect(videoHasLocation(Buffer.concat([Buffer.from('ftypmp42'), Buffer.from([0xa9, 0x78, 0x79, 0x7a]), Buffer.from('+12.97+077.59/')]))).toBe(true);
    expect(videoHasLocation(Buffer.from('ftypmp42 moov trak'))).toBe(false);
    expect(cleanTags([' Diwali ', 'diwali', 'Hero Banner'])).toEqual(['diwali', 'hero-banner']);
    expect(cleanTags(['<x>'])).toBeNull();
    expect(cleanTags('x')).toBeNull();
  });
});

describe('Brand kits and the asset library over the API (M05-01, M05-02)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let holder: AiProviderHolder;
  let fake: FakeAiProvider;
  let brands: { id: string; name: string }[];
  const brand = (name: string) => brands.find((item) => item.name === name)!.id;

  const png = (width = 40, height = 30, colour = '#336699') => sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer();
  const upload = (agent: request.Agent, data: Buffer, fileName: string, extra: Record<string, unknown> = {}) => agent.post('/v1/assets').send({ fileName, content: data.toString('base64'), ...extra });
  const footer = { senderName: 'Lotus Home', address: 'MG Road, Bengaluru', registration: 'CIN 1', unsubscribeLine: 'Unsubscribe: {{unsubscribe_link}}', legal: '' };
  const kit = (extra: Record<string, unknown> = {}) => ({ ...DEFAULT_KIT, footers: { en: footer }, ...extra });
  const auditOf = (recordId: string) => asAdmin(async (client) => (await client.query(`SELECT action, actor_name, record_type, after FROM audit.entries WHERE record_id = $1 ORDER BY occurred_at`, [recordId])).rows);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    holder = app.get(AiProviderHolder);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brands = (await owner.get('/v1/brands').expect(200)).body.items;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    fake = new FakeAiProvider();
    holder.use(fake);
    app.get(AiGateway).resetBreakers();
    await resetAiLimits(app.get(Database).pool);
    await asAdmin((client) => client.query(`DELETE FROM ai.company_settings; DELETE FROM ai.agent_settings;`));
  });

  // ------------------------------------------------------------ brand kits

  it('the seeded kits: Lotus Home v2 with logos, Lotus Kids with a contrast pair kept with a reason', async () => {
    const list = (await viewer.get('/v1/brand-kits').expect(200)).body;
    expect(list.canEdit).toBe(false);
    const kids = list.items.find((item: { brandName: string }) => item.brandName === 'Lotus Kids');
    expect(kids).toMatchObject({ version: 1, contrastFailing: 1, contrastKept: 1 });
    const home = (await viewer.get(`/v1/brand-kits/${brand('Lotus Home')}`).expect(200)).body;
    expect(home).toMatchObject({ version: 2, canEdit: false, voiceHref: '/settings/brand-voice', footerRules: { unsubscribeRequired: true, defaultLanguage: 'en' } });
    expect(home.logos.light).toMatchObject({ id: LOTUS_LOGO, name: 'Lotus Home logo (light)' });
    const kidsKit = (await viewer.get(`/v1/brand-kits/${brand('Lotus Kids')}`).expect(200)).body;
    expect(kidsKit.contrast.find((check: { pair: string }) => check.pair === 'primary_background')).toMatchObject({ level: 'fail', ratio: '2.80', keptReason: expect.stringContaining('brand book') });
  });

  it('every save is a new version; a failing AA pair needs "keep anyway" with a reason (audited)', async () => {
    const id = brand('Lotus Home');
    const before = (await marketer.get(`/v1/brand-kits/${id}`).expect(200)).body;
    const colours = { ...before.kit.colours, text: '#999999' };
    const refused = await marketer.put(`/v1/brand-kits/${id}`).send({ kit: { ...before.kit, colours } }).expect(422);
    expect(refused.body.error.code).toBe('brand_kit_contrast_failing');
    expect(refused.body.error.details.pairs).toEqual([{ pair: 'text_background', ratio: expect.any(String), required: 4.5 }]);
    expect((await marketer.put(`/v1/brand-kits/${id}`).send({ kit: { ...before.kit, colours }, contrastKeep: [{ pair: 'text_background', reason: 'no' }] }).expect(400)).body.error.fields[0]).toMatchObject({ field: 'contrastKeep.0.reason', code: 'brand_kit_reason_required' });
    const saved = (await marketer.put(`/v1/brand-kits/${id}`).send({ kit: { ...before.kit, colours }, contrastKeep: [{ pair: 'text_background', reason: 'Grey text only on the Diwali landing page test' }], note: 'Try grey' }).expect(200)).body;
    expect(saved.version).toBe(before.version + 1);
    expect(saved.contrast.find((check: { pair: string }) => check.pair === 'text_background').keptReason).toBe('Grey text only on the Diwali landing page test');
    const entries = await auditOf(id);
    const last = entries.at(-1)!;
    expect(last).toMatchObject({ action: 'update', actor_name: 'Arjun Mehta', record_type: 'brand_kit' });
    expect(last.after).toMatchObject({ 'colours.text': '#999999', version: saved.version, contrastKept: expect.stringContaining('text_background') });

    // History: newest first, each with its changes; versions can never be changed in the database.
    const history = (await viewer.get(`/v1/brand-kits/${id}/versions`).expect(200)).body.items;
    expect(history[0]).toMatchObject({ version: saved.version, note: 'Try grey', savedBy: 'Arjun Mehta' });
    expect(history[0].changes).toEqual([{ path: 'colours.text', before: before.kit.colours.text, after: '#999999' }]);
    await expect(asAdmin((client) => client.query(`UPDATE content.brand_kit_versions SET note = 'x' WHERE brand_id = $1`, [id]))).rejects.toThrow(/append-only/);
    await expect(asAdmin((client) => client.query(`DELETE FROM content.brand_kit_versions WHERE brand_id = $1`, [id]))).rejects.toThrow(/append-only/);

    // Restore = a new version with the old content.
    const restored = (await manager.post(`/v1/brand-kits/${id}/versions/${before.version}/restore`).expect(200)).body;
    expect(restored.version).toBe(saved.version + 1);
    expect(restored.kit).toEqual(before.kit);
    const again = (await viewer.get(`/v1/brand-kits/${id}/versions`).expect(200)).body.items;
    expect(again[0]).toMatchObject({ version: restored.version, restoredFrom: before.version });
    expect((await auditOf(id)).at(-1)).toMatchObject({ action: 'restore' });
    await viewer.get(`/v1/brand-kits/${id}/versions/999`).expect(404);
  });

  it('M05 system test: an Agency member keeps a company-wide logo the company set; restore never drops a logo', async () => {
    const home = brand('Lotus Home');
    const keepAll = (body: { contrast: { level: string; pair: string }[] }) => body.contrast.filter((c) => c.level === 'fail').map((c) => ({ pair: c.pair, reason: 'Kept for the test' }));
    const original = (await owner.get(`/v1/brand-kits/${home}`).expect(200)).body;
    const wide = (await upload(owner, await png(), `wide-${unique()}.png`).expect(201)).body;
    const withWide = (await owner.put(`/v1/brand-kits/${home}`).send({ kit: { ...original.kit, logos: { ...original.kit.logos, dark: wide.id } }, contrastKeep: keepAll(original) }).expect(200)).body;
    // The Agency member does not see the company-wide logo, but the kit keeps it.
    const seen = (await agency.get(`/v1/brand-kits/${home}`).expect(200)).body;
    expect(seen.logos.dark).toBeNull();
    expect(seen.kit.logos.dark).toBe(wide.id);
    const saved = (await agency.put(`/v1/brand-kits/${home}`).send({ kit: { ...seen.kit, colours: { ...seen.kit.colours } }, contrastKeep: keepAll(seen), note: 'Agency change' }).expect(200)).body;
    expect(saved.kit.logos.dark).toBe(wide.id);
    // Choosing it newly (another slot) is still refused for the Agency.
    const refused = await agency.put(`/v1/brand-kits/${home}`).send({ kit: { ...seen.kit, logos: { ...seen.kit.logos, icon: wide.id } }, contrastKeep: keepAll(seen) }).expect(400);
    expect(refused.body.error.fields).toContainEqual(expect.objectContaining({ field: 'logos.icon', code: 'brand_kit_logo_invalid' }));
    // The Agency's restore keeps the logo.
    const restored = (await agency.post(`/v1/brand-kits/${home}/versions/${withWide.version}/restore`).expect(200)).body;
    expect(restored.kit.logos.dark).toBe(wide.id);
    // A logo archived since: the restore is refused with a clear message, nothing saved.
    await owner.post(`/v1/assets/${wide.id}/archive`).expect(200);
    const gone = await owner.post(`/v1/brand-kits/${home}/versions/${withWide.version}/restore`).expect(409);
    expect(gone.body.error).toMatchObject({ code: 'brand_kit_restore_logo_gone', details: { slots: ['dark'] } });
    expect((await owner.get(`/v1/brand-kits/${home}`).expect(200)).body.version).toBe(restored.version);
    // Put the kit back as it was.
    await owner.post(`/v1/assets/${wide.id}/restore`).expect(200);
    await owner.put(`/v1/brand-kits/${home}`).send({ kit: original.kit, contrastKeep: keepAll(original) }).expect(200);
  });

  it('footer rules from the country pack, logos from the library, fonts from the list', async () => {
    const id = brand('Lotus Kids');
    // Lotus Kids' main language is Hindi: its footer is required.
    const missing = await marketer.put(`/v1/brand-kits/${id}`).send({ kit: kit() }).expect(400);
    expect(missing.body.error.fields).toContainEqual(expect.objectContaining({ field: 'footers.hi.senderName', code: 'brand_kit_footer_default_language' }));
    const noLink = await marketer.put(`/v1/brand-kits/${id}`).send({ kit: kit({ footers: { hi: { ...footer, unsubscribeLine: 'Reply STOP' } } }) }).expect(400);
    expect(noLink.body.error.fields).toContainEqual(expect.objectContaining({ field: 'footers.hi.unsubscribeLine', code: 'brand_kit_unsubscribe_missing' }));
    // Another brand's logo, a PDF, or an unknown id: refused.
    const otherLogo = await marketer.put(`/v1/brand-kits/${id}`).send({ kit: kit({ logos: { light: LOTUS_LOGO, dark: null, icon: null }, footers: { hi: footer } }) }).expect(400);
    expect(otherLogo.body.error.fields).toContainEqual(expect.objectContaining({ field: 'logos.light', code: 'brand_kit_logo_invalid' }));
    await marketer.put(`/v1/brand-kits/${id}`).send({ kit: kit({ fonts: { heading: 'papyrus', body: 'arial' }, footers: { hi: footer } }) }).expect(400);
    await marketer.put(`/v1/brand-kits/${id}`).send({ kit: kit(), surprise: true }).expect(400);
  });

  it('forRendering gives the kit in one language with the voice linked, and the footer falls back', async () => {
    const id = brand('Lotus Home');
    const en = (await viewer.get(`/v1/brand-kits/${id}/render?language=en`).expect(200)).body;
    expect(en).toMatchObject({ brandName: 'Lotus Home', language: 'en', direction: 'ltr', footer: { language: 'en', fallback: false }, voice: { href: '/settings/brand-voice' } });
    expect(en.logos.light).toMatchObject({ assetId: LOTUS_LOGO, alt: 'Lotus Home logo', url: `/v1/assets/${LOTUS_LOGO}/file?variant=email&inline=1` });
    expect(en.fonts.heading).toMatchObject({ key: expect.any(String), stack: expect.any(String) });
    const ar = (await viewer.get(`/v1/brand-kits/${id}/render?language=ar`).expect(200)).body;
    expect(ar).toMatchObject({ direction: 'rtl', footer: { language: 'en', fallback: true } });
    const hi = (await viewer.get(`/v1/brand-kits/${id}/render?language=hi`).expect(200)).body;
    expect(hi.footer).toMatchObject({ language: 'hi', fallback: false });
    expect(hi.logos.light.alt).toBe('लोटस होम का लोगो');
  });

  it('roles and scope: Viewer reads only, Agency edits only its brands, other companies see nothing', async () => {
    const home = brand('Lotus Home');
    const kids = brand('Lotus Kids');
    const current = (await viewer.get(`/v1/brand-kits/${home}`).expect(200)).body;
    await viewer.put(`/v1/brand-kits/${home}`).send({ kit: current.kit }).expect(403);
    await viewer.post(`/v1/brand-kits/${home}/versions/1/restore`).expect(403);
    const agencyList = (await agency.get('/v1/brand-kits').expect(200)).body.items.map((item: { brandName: string }) => item.brandName);
    expect(agencyList).toEqual(['Lotus Home']);
    await agency.get(`/v1/brand-kits/${kids}`).expect(404);
    await agency.put(`/v1/brand-kits/${kids}`).send({ kit: kit() }).expect(404);
    const saved = (await agency.put(`/v1/brand-kits/${home}`).send({ kit: current.kit, contrastKeep: current.contrast.filter((c: { level: string }) => c.level === 'fail').map((c: { pair: string }) => ({ pair: c.pair, reason: 'Kept by agency' })) }).expect(200)).body;
    expect(saved.version).toBe(current.version + 1);
    await desert.get(`/v1/brand-kits/${home}`).expect(404);
    await desert.get(`/v1/brand-kits/${home}/render`).expect(404);
    // Another company sees only its own brands (other suites may add a Desert Bloom brand while this runs).
    const desertKits = (await desert.get('/v1/brand-kits').expect(200)).body.items.map((item: { brandName: string }) => item.brandName);
    expect(desertKits).toContain('Desert Bloom');
    expect(desertKits.filter((name: string) => /Lotus/.test(name))).toEqual([]);
  });

  it('the contrast endpoint uses the same maths', async () => {
    const result = (await viewer.post('/v1/brand-kits/contrast').send({ colours: { ...DEFAULT_KIT.colours, text: '#777777' } }).expect(200)).body;
    expect(result.checks.find((check: { pair: string }) => check.pair === 'text_background')).toMatchObject({ ratio: '4.47', level: 'fail' });
    await viewer.post('/v1/brand-kits/contrast').send({ colours: { ...DEFAULT_KIT.colours, text: 'nope' } }).expect(400);
  });

  // ------------------------------------------------------------ assets

  it('upload: checked by first bytes and size; renditions per channel; EXIF and GPS removed from every file', async () => {
    const jpeg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#aa3355' } })
      .jpeg()
      .withExif({ IFD0: { Copyright: 'SECRET-MARK-123', Artist: 'Photographer' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '12/1 58/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '77/1 35/1 0/1' } })
      .toBuffer();
    expect(jpeg.includes('SECRET-MARK-123')).toBe(true);
    const asset = (await upload(marketer, jpeg, 'photo.jpg', { tags: ['Diwali', 'Shop Front'], brandId: brand('Lotus Home') }).expect(201)).body;
    expect(asset).toMatchObject({ kind: 'image', contentType: 'image/jpeg', width: 1200, height: 800, tags: ['diwali', 'shop-front'], brandName: 'Lotus Home', usageCount: 0, canDelete: true });
    expect(asset.renditions.map((file: { variant: string }) => file.variant)).toEqual(['original', 'thumb', 'email', 'whatsapp', 'social_square', 'social_story', 'og']);
    const sizes = Object.fromEntries(asset.renditions.map((file: { variant: string; width: number; height: number }) => [file.variant, [file.width, file.height]]));
    expect(sizes.email).toEqual([600, 400]);
    expect(sizes.whatsapp).toEqual([PRESETS.whatsapp.width, PRESETS.whatsapp.height]);
    expect(sizes.social_story).toEqual([1080, 1920]);
    expect(sizes.og).toEqual([1200, 630]);
    for (const variant of ['original', 'email', 'og']) {
      const file = await viewer.get(`/v1/assets/${asset.id}/file?variant=${variant}`).buffer(true).parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.headers['content-disposition']).toMatch(/^attachment; filename="photo/);
      const body = file.body as Buffer;
      expect(body.includes('SECRET-MARK-123')).toBe(false);
      expect((await sharp(body).metadata()).exif).toBeUndefined();
    }
    const inline = await viewer.get(`/v1/assets/${asset.id}/file?variant=thumb&inline=1`).expect(200);
    expect(inline.headers['content-disposition']).toMatch(/^inline;/);
    expect(inline.headers['content-security-policy']).toContain('sandbox');
    await viewer.get(`/v1/assets/${asset.id}/file?variant=../../etc/passwd`).expect(404);
    expect((await auditOf(asset.id))[0]).toMatchObject({ action: 'create', record_type: 'asset', actor_name: 'Arjun Mehta' });

    // Refusals.
    expect((await upload(marketer, Buffer.from('MZ\x90\0 not an image'), 'evil.png').expect(400)).body.error.code).toBe('asset_type_refused');
    expect((await upload(marketer, Buffer.from('<html><script>x</script></html>'), 'page.svg').expect(400)).body.error.code).toBe('asset_type_refused');
    const unsafe = await upload(marketer, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'logo.svg').expect(400);
    expect(unsafe.body.error).toMatchObject({ code: 'asset_svg_unsafe', details: { reason: 'script' } });
    expect((await upload(marketer, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://x.example/a.png"/></svg>'), 'logo.svg').expect(400)).body.error.code).toBe('asset_svg_unsafe');
    // M05 system test: a namespace prefix or a CSS escape no longer gets past the check.
    for (const bad of [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xhtml"><h:script>alert(1)</h:script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5" style="fill:u\\72l(https://evil.example/a)"/></svg>',
    ])
      expect((await upload(marketer, Buffer.from(bad), 'logo.svg').expect(400)).body.error.code).toBe('asset_svg_unsafe');
    const big = Buffer.concat([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">'), Buffer.alloc(1024 * 1024 + 10, 0x20), Buffer.from('</svg>')]);
    expect((await upload(marketer, big, 'big.svg').expect(400)).body.error.code).toBe('asset_too_large');
    const bigPdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10 * 1024 * 1024 + 1, 0x20)]);
    expect((await upload(marketer, bigPdf, 'big.pdf').expect(400)).body.error.code).toBe('asset_too_large');
    const video = Buffer.concat([Buffer.from('\0\0\0\x18ftypmp42\0\0\0\0mp42isom', 'latin1'), Buffer.from([0xa9, 0x78, 0x79, 0x7a]), Buffer.from('+12.9+077.5/')]);
    expect((await upload(marketer, video, 'clip.mp4').expect(400)).body.error.code).toBe('asset_video_location');
    expect((await upload(marketer, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), 'broken.png').expect(400)).body.error.code).toBe('asset_image_unreadable');
    // M05 system test: a decompression bomb (9000×9000, a small file) is "too large", not "unreadable".
    const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#ffffff' } }).png({ compressionLevel: 9 }).toBuffer();
    expect((await upload(marketer, bomb, 'bomb.png').expect(400)).body.error.code).toBe('asset_too_large');
    // A body over the upload limit: 413 with the "too large" text in the caller's language.
    const huge = await marketer.post('/v1/assets').set('Accept-Language', 'ar').send({ fileName: 'huge.png', content: 'A'.repeat(22 * 1024 * 1024) }).expect(413);
    expect(huge.body.error).toMatchObject({ code: 'asset_too_large', message: expect.stringContaining('كبير جدًا') });
    expect((await marketer.post('/v1/asset-folders').send({ name: 'x'.repeat(1024 * 1024 + 10) }).expect(413)).body.error.code).toBe('payload_too_large');
    // A safe SVG is kept (drawn to PNG for the renditions) and always downloads.
    const safe = (await upload(marketer, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><metadata>author secret</metadata><rect width="20" height="10" fill="#123456"/></svg>'), 'mark.svg').expect(201)).body;
    expect(safe.renditions.find((file: { variant: string }) => file.variant === 'thumb').contentType).toBe('image/png');
    const svgFile = await viewer.get(`/v1/assets/${safe.id}/file?inline=1`).expect(200);
    expect(svgFile.headers['content-disposition']).toMatch(/^attachment;/);
    expect(svgFile.headers['content-type']).toContain('image/svg+xml');
    expect(String(svgFile.body)).not.toContain('author secret');
    // A clean small video and a PDF are kept as they are.
    const clip = (await upload(marketer, Buffer.from('\0\0\0\x18ftypmp42\0\0\0\0mp42isom moov', 'latin1'), 'clip.mp4').expect(201)).body;
    expect(clip).toMatchObject({ kind: 'video', thumbUrl: null });
  });

  it('roles: Viewer reads only; Agency sees only its brands (never company-wide assets); other companies see nothing', async () => {
    const data = await png();
    await upload(viewer, data, 'v.png').expect(403);
    const companyWide = (await upload(owner, data, `all-${unique()}.png`).expect(201)).body;
    const kids = (await upload(owner, data, `kids-${unique()}.png`, { brandId: brand('Lotus Kids') }).expect(201)).body;
    // The agency must file under one of its brands.
    expect((await upload(agency, data, 'a.png').expect(400)).body.error.fields[0]).toMatchObject({ field: 'brandId', code: 'field_required' });
    await upload(agency, data, 'a.png', { brandId: brand('Lotus Kids') }).expect(400);
    const mine = (await upload(agency, data, `agency-${unique()}.png`, { brandId: brand('Lotus Home') }).expect(201)).body;
    const listed = (await agency.get('/v1/assets?status=all').expect(200)).body.items.map((item: { id: string }) => item.id);
    expect(listed).toContain(mine.id);
    expect(listed).not.toContain(companyWide.id);
    expect(listed).not.toContain(kids.id);
    await agency.get(`/v1/assets/${companyWide.id}`).expect(404);
    await agency.get(`/v1/assets/${kids.id}/file`).expect(404);
    await agency.patch(`/v1/assets/${kids.id}`).send({ name: 'x' }).expect(404);
    await viewer.patch(`/v1/assets/${mine.id}`).send({ name: 'x' }).expect(403);
    await viewer.delete(`/v1/assets/${mine.id}`).expect(403);
    await desert.get(`/v1/assets/${companyWide.id}`).expect(404);
    await desert.get(`/v1/assets/${companyWide.id}/file?variant=thumb`).expect(404);
    expect((await desert.get('/v1/assets').expect(200)).body.items.every((item: { brandName: string | null }) => item.brandName === 'Desert Bloom')).toBe(true);
    // The database itself keeps companies apart.
    const leaked = await asAdmin(async (client) => {
      await client.query('BEGIN');
      await client.query(`SET LOCAL ROLE whinmkt_app`);
      await client.query(`SELECT set_config('app.tenant_id', 'a1e00000-0000-4000-8000-000000000001', true)`);
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM content.asset_files WHERE asset_id = $1`, [companyWide.id]);
      await client.query('ROLLBACK');
      return rows[0].n;
    });
    expect(leaked).toBe(0);
  });

  it('tags, search by name, tag, type, brand and folder; folders nest, move and rename without cycles', async () => {
    const tag = `t${unique()}`;
    const root = (await owner.post('/v1/asset-folders').send({ name: `Root ${tag}` }).expect(201)).body;
    const child = (await owner.post('/v1/asset-folders').send({ name: 'Child', parentId: root.id }).expect(201)).body;
    const grandchild = (await marketer.post('/v1/asset-folders').send({ name: 'Grandchild', parentId: child.id }).expect(201)).body;
    expect((await owner.post('/v1/asset-folders').send({ name: 'child', parentId: root.id }).expect(409)).body.error.code).toBe('folder_name_taken');
    expect((await owner.patch(`/v1/asset-folders/${root.id}`).send({ parentId: grandchild.id }).expect(409)).body.error.code).toBe('folder_cycle');
    expect((await owner.patch(`/v1/asset-folders/${root.id}`).send({ parentId: root.id }).expect(409)).body.error.code).toBe('folder_cycle');
    await expect(asAdmin((client) => client.query(`UPDATE content.folders SET parent_id = $2 WHERE id = $1`, [root.id, grandchild.id]))).rejects.toThrow(/sub-folders/);
    await owner.patch(`/v1/asset-folders/${grandchild.id}`).send({ name: 'Moved', parentId: root.id }).expect(200);
    await viewer.post('/v1/asset-folders').send({ name: 'x' }).expect(403);
    // The agency may add a folder, but not rename, move or delete the shared tree.
    const agencyFolder = (await agency.post('/v1/asset-folders').send({ name: `Agency ${tag}` }).expect(201)).body;
    await agency.patch(`/v1/asset-folders/${root.id}`).send({ name: 'x' }).expect(403);
    await agency.delete(`/v1/asset-folders/${agencyFolder.id}`).expect(403);

    const a = (await upload(marketer, await png(), `Sunset ${tag}.png`, { tags: [tag, 'beach'], folderId: child.id, brandId: brand('Lotus Home') }).expect(201)).body;
    const b = (await upload(marketer, await png(10, 10, '#ffffff'), `Other ${tag}.png`, { folderId: root.id }).expect(201)).body;
    const ids = async (query: string) => (await viewer.get(`/v1/assets?${query}`).expect(200)).body.items.map((item: { id: string }) => item.id).sort();
    expect(await ids(`q=sunset ${tag}`)).toEqual([a.id]);
    expect(await ids(`tag=${tag}`)).toEqual([a.id]);
    expect(await ids(`q=${tag}`)).toEqual([a.id, b.id].sort());
    expect(await ids(`folder=${root.id}`)).toEqual([a.id, b.id].sort());
    expect(await ids(`folder=${child.id}`)).toEqual([a.id]);
    expect(await ids(`q=${tag}&brand=company`)).toEqual([b.id]);
    expect(await ids(`q=${tag}&brand=${brand('Lotus Home')}`)).toEqual([a.id]);
    expect(await ids(`q=${tag}&type=document`)).toEqual([]);
    await viewer.get('/v1/assets?type=spreadsheet').expect(400);
    // % and _ are searched as letters.
    expect(await ids('q=%25%25%25')).toEqual([]);

    expect((await owner.delete(`/v1/asset-folders/${child.id}`).expect(409)).body.error.code).toBe('folder_not_empty');
    await marketer.patch(`/v1/assets/${a.id}`).send({ folderId: null, tags: ['beach'] }).expect(200);
    await owner.delete(`/v1/asset-folders/${child.id}`).expect(200);
    const folders = (await viewer.get('/v1/asset-folders').expect(200)).body;
    expect(folders.canManage).toBe(false);
    expect(folders.items.map((folder: { id: string }) => folder.id)).not.toContain(child.id);
    expect((await auditOf(child.id)).map((entry) => entry.action)).toEqual(['create', 'delete']);
  });

  it('"Used in": brand kit logos and campaigns; a used asset cannot be deleted (archive instead)', async () => {
    const banner = (await viewer.get(`/v1/assets/${DIWALI_BANNER}`).expect(200)).body;
    expect(banner.usage).toContainEqual({ type: 'campaign', id: DIWALI, slot: 'asset', label: 'Diwali offer', href: `/campaigns/${DIWALI}?tab=assets` });
    // M06-02: the seeded block-built email shows the banner too (other test files may add more).
    expect(banner.usage).toContainEqual(expect.objectContaining({ type: 'template', id: '7e3a0000-0000-4000-8000-100000000005', slot: 'email_image', href: '/content/templates/7e3a0000-0000-4000-8000-100000000005' }));
    // M12-02: the seeded social posts show it too.
    expect(banner.usage.filter((use: { type: string }) => use.type !== 'template' && use.type !== 'social_post')).toHaveLength(1);
    expect(banner.canDelete).toBe(false);
    expect((await owner.delete(`/v1/assets/${DIWALI_BANNER}`).expect(409)).body.error.code).toBe('asset_in_use');
    const logo = (await viewer.get(`/v1/assets/${LOTUS_LOGO}`).expect(200)).body;
    expect(logo.usage).toContainEqual(expect.objectContaining({ type: 'brand_kit', slot: 'logo_light', label: 'Lotus Home', href: `/content/brand-kit/${brand('Lotus Home')}` }));
    expect((await owner.patch(`/v1/assets/${LOTUS_LOGO}`).send({ brandId: null }).expect(409)).body.error.code).toBe('asset_in_use_brand');

    // Campaign Assets tab: attach, list, the asset shows the campaign, remove, then delete works.
    const fresh = (await upload(marketer, await png(), `campaign-${unique()}.png`, { brandId: brand('Lotus Home') }).expect(201)).body;
    await viewer.post(`/v1/campaigns/${DIWALI}/assets`).send({ assetId: fresh.id }).expect(403);
    await marketer.post(`/v1/campaigns/${DIWALI}/assets`).send({ assetId: fresh.id }).expect(200);
    const tab = (await viewer.get(`/v1/campaigns/${DIWALI}/assets`).expect(200)).body;
    expect(tab.canEdit).toBe(false);
    expect(tab.items.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([DIWALI_BANNER, fresh.id]));
    expect((await owner.delete(`/v1/assets/${fresh.id}`).expect(409)).body.error.code).toBe('asset_in_use');
    const archived = (await owner.post(`/v1/assets/${fresh.id}/archive`).expect(200)).body;
    expect(archived.status).toBe('archived');
    expect((await marketer.post(`/v1/campaigns/${DIWALI}/assets`).send({ assetId: fresh.id }).expect(409)).body.error.code).toBe('asset_archived');
    await owner.post(`/v1/assets/${fresh.id}/restore`).expect(200);
    await marketer.delete(`/v1/campaigns/${DIWALI}/assets/${fresh.id}`).expect(200);
    await owner.delete(`/v1/assets/${fresh.id}`).expect(200);
    await viewer.get(`/v1/assets/${fresh.id}`).expect(404);
    expect((await auditOf(fresh.id)).map((entry) => `${entry.record_type}:${entry.action}`)).toEqual(['asset:create', 'asset_usage:create', 'asset:archive', 'asset:restore', 'asset_usage:delete', 'asset:delete']);

    // Another brand's asset cannot go on a Lotus Home campaign; the Agency cannot see Lotus Kids assets.
    const kids = (await upload(owner, await png(), `kids-${unique()}.png`, { brandId: brand('Lotus Kids') }).expect(201)).body;
    expect((await owner.post(`/v1/campaigns/${DIWALI}/assets`).send({ assetId: kids.id }).expect(409)).body.error.code).toBe('asset_brand_mismatch');
    await agency.post(`/v1/campaigns/${DIWALI}/assets`).send({ assetId: kids.id }).expect(404);
    await desert.get(`/v1/campaigns/${DIWALI}/assets`).expect(404);
  });

  it('AI alt text in EN/AR/HI as a chip: suggest, change, accept, undo, dismiss; agent off; rate limit', async () => {
    const asset = (await upload(marketer, await png(300, 200, '#1d4ed8'), `Blue sofa ${unique()}.png`, { tags: ['sofa'], brandId: brand('Lotus Home') }).expect(201)).body;
    await viewer.post(`/v1/assets/${asset.id}/alt-text/suggest`).expect(403);
    const suggestion = (await marketer.post(`/v1/assets/${asset.id}/alt-text/suggest`).expect(200)).body;
    expect(suggestion).toMatchObject({ agent: 'content', targetType: 'asset_alt_text', status: 'proposed', confidence: '0.72' });
    expect(suggestion.proposed).toEqual({ en: `Marketing image: ${asset.name}`, ar: `صورة تسويقية: ${asset.name}`, hi: `मार्केटिंग इमेज: ${asset.name}` });
    expect(suggestion.reasons.map((reason: { code: string }) => reason.code)).toEqual(['name', 'tags', 'colours']);
    // Only safe facts went to the gateway (no picture bytes), framed as data.
    const sent = fake.requests.at(-1)!;
    expect(sent.purpose).toBe('suggest.asset_alt_text');
    const prompt = sent.messages.map((message) => message.content).join('\n');
    expect(prompt).toContain('dominantColours');
    expect(prompt).not.toContain(asset.id);
    expect(prompt.length).toBeLessThan(3000);
    // Asking again gives the same open suggestion (no second model call).
    const calls = fake.requests.length;
    expect((await marketer.post(`/v1/assets/${asset.id}/alt-text/suggest`).expect(200)).body.id).toBe(suggestion.id);
    expect(fake.requests.length).toBe(calls);

    const changed = (await marketer.post(`/v1/ai/suggestions/${suggestion.id}/change`).send({ value: { en: 'A blue sofa', ar: 'أريكة زرقاء', hi: 'नीला सोफ़ा' } }).expect(200)).body;
    expect(changed.status).toBe('changed');
    expect((await viewer.get(`/v1/assets/${asset.id}`).expect(200)).body.altText).toEqual({ en: 'A blue sofa', ar: 'أريكة زرقاء', hi: 'नीला सोफ़ा' });
    await marketer.post(`/v1/ai/suggestions/${suggestion.id}/undo`).expect(200);
    expect((await viewer.get(`/v1/assets/${asset.id}`).expect(200)).body.altText).toEqual({});

    const second = (await marketer.post(`/v1/assets/${asset.id}/alt-text/suggest`).expect(200)).body;
    await marketer.post(`/v1/ai/suggestions/${second.id}/dismiss`).expect(200);
    const third = (await marketer.post(`/v1/assets/${asset.id}/alt-text/suggest`).expect(200)).body;
    await marketer.post(`/v1/ai/suggestions/${third.id}/accept`).expect(200);
    expect((await viewer.get(`/v1/assets/${asset.id}`).expect(200)).body.altText.ar).toBe(`صورة تسويقية: ${asset.name}`);
    const actions = (await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'ai_suggestion' AND record_id = ANY($1::text[]) ORDER BY occurred_at`, [[suggestion.id, second.id, third.id]])).rows)).map((row) => row.action);
    expect(actions).toEqual(['change', 'undo', 'dismiss', 'accept']);

    // Agency: only its brands' assets.
    const kids = (await upload(owner, await png(), `kids-${unique()}.png`, { brandId: brand('Lotus Kids') }).expect(201)).body;
    await agency.post(`/v1/assets/${kids.id}/alt-text/suggest`).expect(404);
    // Not for documents.
    const pdf = (await upload(marketer, Buffer.from('%PDF-1.4\n%%EOF\n'), 'doc.pdf').expect(201)).body;
    expect((await marketer.post(`/v1/assets/${pdf.id}/alt-text/suggest`).expect(409)).body.error.code).toBe('asset_alt_text_images_only');

    // The Content agent switched off.
    await owner.patch('/v1/ai/agents/content').send({ enabled: false }).expect(200);
    expect((await marketer.post(`/v1/assets/${kids.id}/alt-text/suggest`).expect(409)).body.error.code).toBe('agent_off');
    await owner.patch('/v1/ai/agents/content').send({ enabled: true }).expect(200);

    // The per-person limit.
    const limit = AI_LIMITS['assets.alt_text'];
    AI_LIMITS['assets.alt_text'] = 0;
    try {
      expect((await marketer.post(`/v1/assets/${kids.id}/alt-text/suggest`).expect(429)).body.error.code).toBe('ai_rate_limited');
    } finally {
      AI_LIMITS['assets.alt_text'] = limit;
    }
  });
});
