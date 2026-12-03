// M11-01 / M11-02 / M11-03: the pure rules — hit fields, bots, allowed domains, banner words, UTM
// naming rules with typo hints, safe short-link addresses, the form receipt and the QR code.
import { describe, expect, it } from 'vitest';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { formReceipt, readFormReceipt } from '../leads/form-receipt.js';
import { qrMatrix, qrSvg } from './qr-svg.js';
import {
  checkUtm,
  closest,
  DEFAULT_UTM_RULES,
  defaultBannerTexts,
  domainAllowed,
  isBot,
  keyedHash,
  LINK_CODE,
  linkTarget,
  looksPersonal,
  maskPath,
  newLinkCode,
  normaliseUtm,
  proofHash,
  readBannerTexts,
  readDomain,
  readHitUtm,
  readPath,
  readProps,
  safeDestination,
} from './tracking-rules.js';

const SECRET = 'x'.repeat(40);

describe('hits (M11-01)', () => {
  it('keeps only the path, never the query or #part', () => {
    expect(readPath('/diwali/gifts?email=a@b.example#top')).toBe('/diwali/gifts');
    expect(readPath('https://evil.example/')).toBe('/');
    expect(readPath('/' + 'a'.repeat(400))).toHaveLength(300);
  });

  it('path parts that look like an email or a long number are hidden (M11 system test CW1, WD-142)', () => {
    expect(readPath('/account/priya.sharma@mail.example/orders')).toBe('/account/[hidden]/orders');
    expect(readPath('/account/priya%40mail.example')).toBe('/account/[hidden]');
    expect(readPath('/u/919876543210/x')).toBe('/u/[hidden]/x');
    expect(readPath('/blog/2026-12-04-diwali')).toBe('/blog/2026-12-04-diwali');
    expect(maskPath('/p/lotus-home/diwali-gift-guide')).toBe('/p/lotus-home/diwali-gift-guide');
  });

  it('emails are found after %-decoding, NFKC folding and [at] disguises; phones by nine digits or more (M11 system test MF3)', () => {
    for (const text of ['x%40y.example', 'x%2540y.example', 'x\uFF20y.example', 'x[at]y.example', 'x (at) y.example', 'meera at mail dot example', '+91 98765 43210', '919876543210', '\uFF19\uFF11\uFF19\uFF18\uFF17\uFF16\uFF15\uFF14\uFF13\uFF12'])
      expect(looksPersonal(text), text).toBe(true);
    for (const text of ['LAMP-7', '2026-12-04', 'gold plan', 'what to look at', '%E0%A4%A']) expect(looksPersonal(text), text).toBe(false);
  });

  it('numbers with nine digits or more are dropped from event fields (M11 system test MF3)', () => {
    const { props, dropped } = readProps(JSON.stringify({ label: 919876543210, value: 919876543210, quantity: 3, position: 12345678, item_id: 'x%40y.example', item_name: 'x\uFF20y.example', category: 'x[at]y.example' }));
    expect(props).toEqual({ quantity: 3, position: 12345678 });
    expect(dropped).toBe(5);
  });

  it('UTM tags from the short query names, lower case and trimmed', () => {
    expect(readHitUtm({ us: ' Google ', um: 'CPC', uc: 'diwali-2026', zz: 'x' })).toEqual({ utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'diwali-2026' });
  });

  it('custom event fields: only the allow-list, no email or phone values, at most 10', () => {
    const { props, dropped } = readProps(JSON.stringify({ item_id: 'A1', value: 10, email: 'x@y.example', label: 'ring +91 98765 43210', plan: 'gold', currency: 'INR', bad: 1, quantity: Number.NaN }));
    expect(props).toEqual({ item_id: 'A1', value: 10, plan: 'gold', currency: 'INR' });
    expect(dropped).toBe(4);
    expect(readProps('not json')).toEqual({ props: {}, dropped: 1 });
    expect(readProps('x'.repeat(1001)).props).toEqual({});
  });

  it('bots and headless browsers; an empty user agent counts as a bot', () => {
    expect(isBot('Mozilla/5.0 (compatible; Googlebot/2.1)')).toBe(true);
    expect(isBot('Mozilla/5.0 HeadlessChrome/120')).toBe(true);
    expect(isBot(null)).toBe(true);
    expect(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1')).toBe(false);
  });

  it('the visitor id is kept only as a hash per company and site', () => {
    const a = keyedHash(SECRET, 'visitor', 't1', 's1', 'abcdefghijklmnop');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(keyedHash(SECRET, 'visitor', 't1', 's2', 'abcdefghijklmnop')).not.toBe(a);
  });

  it('allowed domains: exact names and *.sub-domains', () => {
    expect(readDomain(' WWW.Lotus-Home.example ')).toBe('www.lotus-home.example');
    expect(readDomain('*.lotus-home.example')).toBe('*.lotus-home.example');
    expect(readDomain('https://lotus-home.example/x')).toBeNull();
    expect(readDomain('localhost')).toBeNull();
    expect(domainAllowed('shop.lotus-home.example', ['*.lotus-home.example'])).toBe(true);
    expect(domainAllowed('lotus-home.example', ['*.lotus-home.example'])).toBe(false);
    expect(domainAllowed('evil-lotus-home.example', ['*.lotus-home.example'])).toBe(false);
    expect(domainAllowed('www.lotus-home.example', ['www.lotus-home.example'])).toBe(true);
  });
});

describe('consent banner (M11-02)', () => {
  const packs = new CountryPacksService();

  it('default words from the country pack in EN / AR / HI; India names the DPDP Act, the UAE the PDPL', () => {
    const india = packs.get('IN');
    expect(india.tracking?.bannerLanguages).toEqual(['en', 'hi']);
    expect(defaultBannerTexts(india, 'en').body).toContain('DPDP');
    expect(defaultBannerTexts(packs.get('AE'), 'ar').rejectAll).toBe('رفض الكل');
    expect(defaultBannerTexts(packs.get('AE'), 'en').body).toContain('Personal Data Protection Law');
  });

  it('every text is needed and has a length limit', () => {
    const problems: { field: string; code: 'field_required' | 'field_too_long' }[] = [];
    const texts = readBannerTexts({ ...defaultBannerTexts(packs.get('IN'), 'en'), title: '', body: 'x'.repeat(601) }, 'en', problems);
    expect(problems).toEqual([
      { field: 'texts.en.title', code: 'field_required' },
      { field: 'texts.en.body', code: 'field_too_long' },
    ]);
    expect(texts.acceptAll).toBe('Accept all');
  });

  it('the proof hash changes with any part of the choice', () => {
    const base = { siteId: 's', consentRef: 'r'.repeat(16), bannerVersion: 2, action: 'custom', analytics: true, marketing: false, language: 'en', at: new Date('2026-12-04T10:00:00Z') };
    expect(proofHash(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(proofHash({ ...base, marketing: true })).not.toBe(proofHash(base));
    expect(proofHash({ ...base, bannerVersion: 3 })).not.toBe(proofHash(base));
  });
});

describe('UTM rules and short links (M11-03)', () => {
  it('normalises typed values to the rules: lower case, words joined by the separator', () => {
    expect(normaliseUtm(' Diwali Sale 2026 ', '-')).toBe('diwali-sale-2026');
    expect(normaliseUtm('Diwali Sale', '_')).toBe('diwali_sale');
    expect(normaliseUtm('Café Week', '-')).toBe('cafe-week');
  });

  it('finds typos (closest allowed value), case, spaces, missing tags and mixed separators', () => {
    expect(closest('emial', DEFAULT_UTM_RULES.sources)).toBe('email');
    expect(closest('zzzzzz', DEFAULT_UTM_RULES.sources)).toBeNull();
    const issues = checkUtm({ utm_source: 'Facebok', utm_medium: 'paid social', utm_campaign: 'diwali_2026' }, DEFAULT_UTM_RULES);
    expect(issues).toEqual([
      { field: 'utm_source', kind: 'uppercase', value: 'Facebok', suggestion: 'facebok' },
      { field: 'utm_source', kind: 'not_allowed', value: 'Facebok', suggestion: 'facebook' },
      { field: 'utm_medium', kind: 'spaces', value: 'paid social', suggestion: 'paid-social' },
      { field: 'utm_medium', kind: 'not_allowed', value: 'paid social', suggestion: 'paid_social' },
      { field: 'utm_campaign', kind: 'separator', value: 'diwali_2026', suggestion: 'diwali-2026' },
    ]);
    expect(checkUtm({}, DEFAULT_UTM_RULES).map((issue) => issue.kind)).toEqual(['missing', 'missing', 'missing']);
    expect(checkUtm({ utm_source: 'email', utm_medium: 'email', utm_campaign: 'diwali-2026' }, DEFAULT_UTM_RULES)).toEqual([]);
  });

  it('a short link leads only to http(s) addresses with no user name or password', () => {
    expect(safeDestination('https://lotus-home.example/diwali')).toBe('https://lotus-home.example/diwali');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:alert(1)', '//evil.example', 'https://user:pw@lotus-home.example/', 'ftp://lotus-home.example', 'https://localhost/', ' javascript:alert(1)']) {
      expect(safeDestination(bad), bad).toBeNull();
    }
  });

  it('the target carries the UTM tags and the code; codes are 7 readable characters', () => {
    expect(linkTarget('https://lotus-home.example/diwali?utm_source=old#offers', { utm_source: 'qr', utm_medium: 'print', utm_campaign: 'diwali-2026' }, 'Ab3dEf9')).toBe(
      'https://lotus-home.example/diwali?utm_source=qr&utm_medium=print&utm_campaign=diwali-2026&wl=Ab3dEf9#offers',
    );
    const code = newLinkCode();
    expect(code).toMatch(LINK_CODE);
    expect(code).not.toMatch(/[0O1lI]/);
  });

  it('the QR code: a square with finder patterns and a quiet zone, as SVG with its title escaped', () => {
    const matrix = qrMatrix('http://localhost:3220/l/Ab3dEf9')!;
    expect(matrix.length).toBe(29); // version 3
    expect(matrix[0]!.slice(0, 7)).toEqual([true, true, true, true, true, true, true]);
    expect(matrix[6]!.slice(0, 7)).toEqual([true, true, true, true, true, true, true]);
    expect(qrMatrix('x'.repeat(300))).toBeNull();
    const svg = qrSvg('http://localhost:3220/l/Ab3dEf9', 'Diwali <poster>')!;
    expect(svg).toContain('viewBox="0 0 37 37"');
    expect(svg).toContain('Diwali &lt;poster&gt;');
  });
});

describe('form receipt (M11-01)', () => {
  const tenant = '11111111-1111-4111-8111-111111111111';
  const submission = '22222222-2222-4222-8222-222222222222';

  it('names one answer, is signed and lasts 30 minutes', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    const receipt = formReceipt(SECRET, tenant, submission, now);
    expect(readFormReceipt(SECRET, receipt, now)).toEqual({ tenantId: tenant, submissionId: submission });
    expect(readFormReceipt(SECRET, receipt, new Date(now.getTime() + 31 * 60_000))).toBeNull();
    expect(readFormReceipt('y'.repeat(40), receipt, now)).toBeNull();
    expect(readFormReceipt(SECRET, receipt.replace(submission, tenant), now)).toBeNull();
  });
});
