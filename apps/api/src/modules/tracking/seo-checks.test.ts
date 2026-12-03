// M11-05: the SEO rules and the crawl on their own (no database, no network): reading a page's
// HTML, the limits, duplicates across pages, the weight / speed estimate, broken links inside the
// site and to other sites, an unreachable site, and the page analytics helpers of M11-04.
import { describe, expect, it } from 'vitest';
import { campaignKey, sourceOf } from './page-analytics.service.js';
import { analyseHtml, estimateLoad, pageIssues, resolveLink, runSeoCheck, SEO_LIMITS, siteIssues } from './seo-checks.js';
import { MockLinkChecker, MockSiteCrawler } from './seo-mock-crawler.js';
import { cleanPageSeo } from './seo.service.js';

const page = (head: string, body: string) => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const good = { status: 200, weightBytes: 100_000, loadMs: 900, brokenLinks: [] };

describe('analyseHtml', () => {
  it('reads the title, description, headings, images and links; skips scripts, styles and comments', () => {
    const html = page(
      '<title> Brass &amp; copper  lamps </title><meta content="Hand made &quot;diyas&quot;" name="Description"><style>h1{}</style>',
      '<!-- <h1>old</h1> --><h1>Lamps</h1><script>document.write("<h1>x</h1>")</script><h2>More</h2><img src="a.jpg"><img src="b.jpg" alt=""><img src="c.jpg" alt="Diya"><a href="/a#top">A</a><a href="/a">A again</a><a href="mailto:x@y.example">mail</a><a href="javascript:alert(1)">x</a><a href="https://other.example/x">o</a>',
    );
    const a = analyseHtml(html, 'https://site.example/dir/');
    expect(a.title).toBe('Brass & copper lamps');
    expect(a.description).toBe('Hand made "diyas"');
    expect(a.h1).toBe('Lamps');
    expect(a.h1Count).toBe(1);
    expect(a.headings).toEqual([1, 2]);
    expect(a.images).toBe(3);
    // alt="" marks a decorative image on purpose: only the missing alt counts.
    expect(a.imagesWithoutAlt).toBe(1);
    expect(a.links).toEqual(['https://site.example/a', 'https://other.example/x']);
    expect(a.text).toContain('Lamps More');
  });

  it('empty title and description count as missing; links are http(s) only', () => {
    const a = analyseHtml(page('<title>  </title><meta name="description" content="">', ''), 'https://site.example/');
    expect(a.title).toBeNull();
    expect(a.description).toBeNull();
    expect(resolveLink('data:text/html,x', 'https://site.example/')).toBeNull();
    expect(resolveLink('//cdn.example/x?y=1#z', 'https://site.example/')).toBe('https://cdn.example/x?y=1');
  });
});

describe('page issues', () => {
  const analyse = (head: string, body = '<h1>Heading</h1>') => analyseHtml(page(head, body), 'https://site.example/');
  const fine = `<title>${'A good title for a page about lamps'}</title><meta name="description" content="${'d'.repeat(100)}">`;

  it('a good page has no issue', () => {
    expect(pageIssues({ ...good, analysis: analyse(fine) })).toEqual([]);
  });

  it('title and description limits (WD-139)', () => {
    const codes = (head: string) => pageIssues({ ...good, analysis: analyse(head) }).map((issue) => issue.code);
    expect(codes(`<meta name="description" content="${'d'.repeat(100)}">`)).toEqual(['title_missing']);
    expect(codes(`<title>Short</title><meta name="description" content="${'d'.repeat(100)}">`)).toEqual(['title_short']);
    expect(codes(`<title>${'t'.repeat(SEO_LIMITS.titleMax + 1)}</title><meta name="description" content="${'d'.repeat(100)}">`)).toEqual(['title_long']);
    expect(codes(`<title>${'t'.repeat(SEO_LIMITS.titleMax)}</title>`)).toEqual(['description_missing']);
    expect(codes(`<title>${'t'.repeat(40)}</title><meta name="description" content="${'d'.repeat(SEO_LIMITS.descriptionMin - 1)}">`)).toEqual(['description_short']);
    expect(codes(`<title>${'t'.repeat(40)}</title><meta name="description" content="${'d'.repeat(SEO_LIMITS.descriptionMax + 1)}">`)).toEqual(['description_long']);
  });

  it('headings: H1 missing, more than one, a skipped level', () => {
    const codes = (body: string) => pageIssues({ ...good, analysis: analyse(fine, body) }).map((issue) => issue.code);
    expect(codes('<h2>x</h2>')).toEqual(['h1_missing']);
    expect(codes('<h1>a</h1><h1>b</h1>')).toEqual(['h1_multiple']);
    expect(pageIssues({ ...good, analysis: analyse(fine, '<h1>a</h1><h2>b</h2><h4>c</h4>') })).toEqual([{ code: 'heading_order', severity: 'low', params: { from: 'H2', to: 'H4' } }]);
    expect(codes('<h1>a</h1><h2>b</h2><h3>c</h3><h2>d</h2>')).toEqual([]);
  });

  it('weight and speed, broken links, unreachable pages', () => {
    expect(pageIssues({ ...good, analysis: analyse(fine), weightBytes: 2_500_000, loadMs: 3_500 }).map((issue) => [issue.code, issue.severity])).toEqual([
      ['page_heavy', 'medium'],
      ['page_slow', 'medium'],
    ]);
    expect(pageIssues({ ...good, analysis: analyse(fine), weightBytes: 5_000_000, loadMs: 7_000 }).map((issue) => issue.severity)).toEqual(['high', 'high']);
    const links = pageIssues({ ...good, analysis: analyse(fine), brokenLinks: [{ url: 'https://site.example/x', kind: 'internal', status: 404 }, { url: 'https://o.example/', kind: 'external', status: 0 }] });
    expect(links).toEqual([
      { code: 'link_broken_internal', severity: 'high', params: { count: 1, links: 'https://site.example/x' } },
      { code: 'link_broken_external', severity: 'medium', params: { count: 1, links: 'https://o.example/' } },
    ]);
    expect(pageIssues({ ...good, status: 0, analysis: null })).toEqual([{ code: 'page_unreachable', severity: 'high', params: { status: 0 } }]);
  });

  it('estimate: weight plus images (120 KB each unless known), on 1.5 Mbit/s with 60 ms per request', () => {
    expect(estimateLoad({ htmlBytes: 75_000, images: 2 })).toEqual({ weightBytes: 315_000, loadMs: Math.round((315_000 / 187_500) * 1000 + 3 * 60) });
    expect(estimateLoad({ htmlBytes: 1_000, images: 1, extraBytes: 0, serverMs: 500 }).loadMs).toBe(Math.round((1_000 / 187_500) * 1000 + 120 + 500));
  });

  it('duplicate titles and descriptions across pages (case does not matter)', () => {
    const pages = [
      { url: 'https://s.example/a', analysis: analyse('<title>Lamps</title><meta name="description" content="Same">') },
      { url: 'https://s.example/b', analysis: analyse('<title>LAMPS</title><meta name="description" content="Other">') },
      { url: 'https://s.example/c', analysis: null },
    ];
    expect(siteIssues(pages)).toEqual([[{ code: 'title_duplicate', severity: 'medium', params: { count: 1, other: 'https://s.example/b' } }], [{ code: 'title_duplicate', severity: 'medium', params: { count: 1, other: 'https://s.example/a' } }], []]);
  });
});

describe('runSeoCheck with the mock crawler (no network)', () => {
  it("crawls the fixture site from '/', finds its issues; a not-found page is a broken link only", async () => {
    const pages = await runSeoCheck({ hosted: [], hostedPrefix: 'http://localhost:3200/p/', publishedUrls: new Set(), hosts: ['www.lotus-home.example'], crawler: new MockSiteCrawler(), links: new MockLinkChecker() });
    expect(pages.map((each) => each.url).sort()).toEqual([
      'https://www.lotus-home.example',
      'https://www.lotus-home.example/about',
      'https://www.lotus-home.example/diwali',
      'https://www.lotus-home.example/diwali/gift-hampers',
      'https://www.lotus-home.example/lamps/brass-diya-set',
    ]);
    const hampers = pages.find((each) => each.url.endsWith('/gift-hampers'))!;
    expect(hampers.weightBytes).toBeGreaterThan(SEO_LIMITS.heavyBytes);
    expect(hampers.issues[0]!.severity).toBe('high');
  });

  it('hosted pages: a link to an unpublished hosted page is broken; links to this app are skipped; an unknown host is unreachable', async () => {
    const html = page('<title>Diwali gift guide | Lotus Home</title>', '<h1>Gifts</h1><a href="http://localhost:3200/p/lotus/gone-page">x</a><a href="http://localhost:3200/p/lotus/live">y</a><a href="http://localhost:3200/f/form">f</a><a href="https://timeout.partner.example/">t</a>');
    const pages = await runSeoCheck({
      hosted: [{ url: 'http://localhost:3200/p/lotus/guide', pageId: 'p1', html }],
      hostedPrefix: 'http://localhost:3200/p/',
      publishedUrls: new Set(['http://localhost:3200/p/lotus/live', 'http://localhost:3200/p/lotus/guide']),
      hosts: ['nowhere.example'],
      crawler: new MockSiteCrawler(),
      links: new MockLinkChecker(),
    });
    expect(pages[0]!.brokenLinks).toEqual([
      { url: 'http://localhost:3200/p/lotus/gone-page', kind: 'internal', status: 404 },
      { url: 'https://timeout.partner.example/', kind: 'external', status: 0 },
    ]);
    expect(pages[1]).toMatchObject({ url: 'https://nowhere.example', status: 0, issues: [{ code: 'page_unreachable' }] });
  });

  it('stops at the page limit', async () => {
    const pages = await runSeoCheck({ hosted: [], hostedPrefix: 'http://localhost:3200/p/', publishedUrls: new Set(), hosts: ['www.lotus-home.example'], crawler: new MockSiteCrawler(), links: new MockLinkChecker(), maxPages: 2 });
    expect(pages).toHaveLength(2);
  });
});

describe('helpers', () => {
  it('AI title and description are cleaned and cut to the page limits', () => {
    expect(cleanPageSeo({ title: ' <b>Lamps</b>\n sale ', description: 'x'.repeat(200) })).toEqual({ title: 'bLamps/b sale', description: 'x'.repeat(160) });
    expect(cleanPageSeo({ title: '', description: 'x' })).toBeNull();
    expect(cleanPageSeo('nope')).toBeNull();
  });

  it('campaign keys and sources (M11-04)', () => {
    expect(campaignKey('ca400000-0000-4000-8000-100000000001', { utm_campaign: 'x' })).toBe('ca400000-0000-4000-8000-100000000001');
    expect(campaignKey(null, { utm_campaign: ' diwali ' })).toBe('utm:diwali');
    expect(campaignKey(null, {})).toBeNull();
    expect(sourceOf({ utm_source: 'google' }, 'www.bing.example')).toBe('google');
    expect(sourceOf({}, 'www.bing.example')).toBe('www.bing.example');
    expect(sourceOf(null, null)).toBe('direct');
  });
});
