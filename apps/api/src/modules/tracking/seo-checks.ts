// M11-05: the SEO check rules and the crawl (pure: no database, no network; the seed uses it too, so
// it has no runtime imports of its own). A check reads the brand's hosted landing pages (their live
// HTML, given by the caller) and the pages of its own site through a SiteCrawler (on this computer a
// mock with fixture pages: no website is ever fetched), then finds:
//   - titles and meta descriptions that are missing, too short, too long or used on another page,
//   - H1 missing or more than one, headings that skip a level, images without alt text,
//   - pages that are heavy or slow (an estimate from the page's weight, WD-139),
//   - broken links inside the site and (through a LinkChecker, also a mock) to other sites.
// Each issue is a code with a severity and a few values; the app puts the fix into words.
import type pg from 'pg';

export type Severity = 'high' | 'medium' | 'low';
export type SeoIssue = { code: SeoIssueCode; severity: Severity; params: Record<string, string | number> };

export const SEO_ISSUE_CODES = [
  'page_unreachable',
  'title_missing',
  'title_short',
  'title_long',
  'title_duplicate',
  'description_missing',
  'description_short',
  'description_long',
  'description_duplicate',
  'h1_missing',
  'h1_multiple',
  'heading_order',
  'image_alt_missing',
  'page_heavy',
  'page_slow',
  'link_broken_internal',
  'link_broken_external',
] as const;
export type SeoIssueCode = (typeof SEO_ISSUE_CODES)[number];

/** WD-139: the limits the checks use. */
export const SEO_LIMITS = {
  titleMin: 30,
  titleMax: 60,
  descriptionMin: 70,
  descriptionMax: 160,
  /** Over this weight a page is heavy (medium); over the second, high. */
  heavyBytes: 2_000_000,
  veryHeavyBytes: 4_000_000,
  /** Estimated load time on a slow mobile connection. */
  slowMs: 3_000,
  verySlowMs: 6_000,
  /** An image whose size is not known counts as this many bytes. */
  imageBytes: 120_000,
  /** A slow mobile connection: 1.5 Mbit/s. */
  bytesPerSecond: 187_500,
  /** Each request (the page and each image) adds this much waiting. */
  requestMs: 60,
  /** Pages read per check (hosted pages count too) and links checked outside the site. */
  maxPages: 30,
  maxExternalLinks: 40,
} as const;

export const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export type PageAnalysis = {
  title: string | null;
  description: string | null;
  h1: string | null;
  h1Count: number;
  /** Heading levels in the order they appear (1–6). */
  headings: number[];
  /** The first headings' words (at most 8). */
  headingTexts: string[];
  images: number;
  imagesWithoutAlt: number;
  /** Absolute http(s) addresses of the page's links (no #fragment), in order, without repeats. */
  links: string[];
  /** The page's visible words (first 2000 characters). */
  text: string;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const clean = (text: string) => decode(text.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  if (!match) return null;
  return decode(match[2] ?? match[3] ?? match[4] ?? '');
}

/** Resolves a link against the page address: http(s) only, without the #fragment. */
export function resolveLink(href: string, base: string): string | null {
  const value = href.trim();
  if (!value || value.startsWith('#') || /^(mailto|tel|javascript|data|sms|whatsapp):/i.test(value)) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/** Reads what the checks need from a page's HTML (a small tag reader; scripts, styles and comments skipped). */
export function analyseHtml(html: string, baseUrl: string): PageAnalysis {
  const body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(body);
  const title = titleMatch ? clean(titleMatch[1]!) : null;
  let description: string | null = null;
  for (const tag of body.match(/<meta\b[^>]*>/gi) ?? []) {
    if ((attribute(tag, 'name') ?? '').toLowerCase() === 'description') {
      description = (attribute(tag, 'content') ?? '').replace(/\s+/g, ' ').trim();
      break;
    }
  }
  const headings: number[] = [];
  const headingTexts: string[] = [];
  let h1: string | null = null;
  for (const match of body.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)) {
    const level = Number(match[1]);
    const words = clean(match[2]!);
    headings.push(level);
    if (headingTexts.length < 8 && words) headingTexts.push(words.slice(0, 160));
    if (level === 1 && h1 === null) h1 = words.slice(0, 300);
  }
  let images = 0;
  let imagesWithoutAlt = 0;
  for (const tag of body.match(/<img\b[^>]*>/gi) ?? []) {
    images += 1;
    // alt="" marks a decorative image on purpose; only a missing alt counts.
    if (attribute(tag, 'alt') === null) imagesWithoutAlt += 1;
  }
  const links: string[] = [];
  for (const tag of body.match(/<a\b[^>]*>/gi) ?? []) {
    const href = attribute(tag, 'href');
    const url = href === null ? null : resolveLink(href, baseUrl);
    if (url && !links.includes(url)) links.push(url);
  }
  const bodyMatch = /<body\b[^>]*>([\s\S]*)<\/body\s*>/i.exec(body);
  const text = clean(bodyMatch ? bodyMatch[1]! : body).slice(0, 2000);
  return { title: title === '' ? null : title, description: description === '' ? null : description, h1, h1Count: headings.filter((level) => level === 1).length, headings, headingTexts, images, imagesWithoutAlt, links, text };
}

/** WD-139: weight = the page plus its images (an image of unknown size counts 120 KB); load = weight on 1.5 Mbit/s + 60 ms per request + the server's answer time. */
export function estimateLoad(input: { htmlBytes: number; images: number; extraBytes?: number; serverMs?: number }): { weightBytes: number; loadMs: number } {
  const weightBytes = input.htmlBytes + (input.extraBytes ?? input.images * SEO_LIMITS.imageBytes);
  const loadMs = Math.round((weightBytes / SEO_LIMITS.bytesPerSecond) * 1000 + (1 + input.images) * SEO_LIMITS.requestMs + (input.serverMs ?? 0));
  return { weightBytes, loadMs };
}

export type BrokenLink = { url: string; kind: 'internal' | 'external'; status: number };

/** The issues of one page on its own (duplicates across pages come from siteIssues). */
export function pageIssues(page: { status: number; analysis: PageAnalysis | null; weightBytes: number; loadMs: number; brokenLinks: BrokenLink[] }): SeoIssue[] {
  if (page.status < 200 || page.status >= 400 || !page.analysis) return [{ code: 'page_unreachable', severity: 'high', params: { status: page.status } }];
  const out: SeoIssue[] = [];
  const { analysis: a } = page;
  const L = SEO_LIMITS;
  if (!a.title) out.push({ code: 'title_missing', severity: 'high', params: { min: L.titleMin, max: L.titleMax } });
  else if (a.title.length < L.titleMin) out.push({ code: 'title_short', severity: 'low', params: { length: a.title.length, min: L.titleMin, max: L.titleMax } });
  else if (a.title.length > L.titleMax) out.push({ code: 'title_long', severity: 'medium', params: { length: a.title.length, min: L.titleMin, max: L.titleMax } });
  if (!a.description) out.push({ code: 'description_missing', severity: 'medium', params: { min: L.descriptionMin, max: L.descriptionMax } });
  else if (a.description.length < L.descriptionMin) out.push({ code: 'description_short', severity: 'low', params: { length: a.description.length, min: L.descriptionMin, max: L.descriptionMax } });
  else if (a.description.length > L.descriptionMax) out.push({ code: 'description_long', severity: 'low', params: { length: a.description.length, min: L.descriptionMin, max: L.descriptionMax } });
  if (a.h1Count === 0) out.push({ code: 'h1_missing', severity: 'high', params: {} });
  else if (a.h1Count > 1) out.push({ code: 'h1_multiple', severity: 'medium', params: { count: a.h1Count } });
  // A heading that goes down more than one level (H2 then H4), or a page that does not start at H1.
  let previous = 0;
  for (const level of a.headings) {
    if (level > previous + 1 && !(previous === 0 && a.h1Count === 0)) {
      out.push({ code: 'heading_order', severity: 'low', params: { from: previous ? `H${previous}` : '—', to: `H${level}` } });
      break;
    }
    previous = level;
  }
  if (a.imagesWithoutAlt > 0) out.push({ code: 'image_alt_missing', severity: 'medium', params: { count: a.imagesWithoutAlt, images: a.images } });
  if (page.weightBytes > L.heavyBytes) out.push({ code: 'page_heavy', severity: page.weightBytes > L.veryHeavyBytes ? 'high' : 'medium', params: { kb: Math.round(page.weightBytes / 1000), maxKb: L.heavyBytes / 1000 } });
  if (page.loadMs > L.slowMs) out.push({ code: 'page_slow', severity: page.loadMs > L.verySlowMs ? 'high' : 'medium', params: { seconds: (page.loadMs / 1000).toFixed(1), maxSeconds: (L.slowMs / 1000).toFixed(1) } });
  const internal = page.brokenLinks.filter((link) => link.kind === 'internal');
  const external = page.brokenLinks.filter((link) => link.kind === 'external');
  if (internal.length) out.push({ code: 'link_broken_internal', severity: 'high', params: { count: internal.length, links: internal.slice(0, 5).map((link) => link.url).join(' ') } });
  if (external.length) out.push({ code: 'link_broken_external', severity: 'medium', params: { count: external.length, links: external.slice(0, 5).map((link) => link.url).join(' ') } });
  return out;
}

/** Titles and descriptions used on more than one page: an issue on each of those pages. */
export function siteIssues(pages: { url: string; analysis: PageAnalysis | null }[]): SeoIssue[][] {
  const out: SeoIssue[][] = pages.map(() => []);
  for (const field of ['title', 'description'] as const) {
    const seen = new Map<string, number[]>();
    pages.forEach((page, index) => {
      const value = page.analysis?.[field]?.toLowerCase();
      if (value) seen.set(value, [...(seen.get(value) ?? []), index]);
    });
    for (const indexes of seen.values()) {
      if (indexes.length < 2) continue;
      for (const index of indexes) out[index]!.push({ code: field === 'title' ? 'title_duplicate' : 'description_duplicate', severity: field === 'title' ? 'medium' : 'low', params: { count: indexes.length - 1, other: pages[indexes.find((each) => each !== index)!]!.url } });
    }
  }
  return out;
}

// ------------------------------------------------------------------ the crawl

export type FetchResult = { status: number; html: string; serverMs: number; extraBytes?: number };
/** Reads a page of the brand's own site. On this computer: MockSiteCrawler (fixture pages, no network). */
export interface SiteCrawler {
  fetch(url: string): Promise<FetchResult>;
}
/** The status of a link to another site. On this computer: MockLinkChecker (no network). */
export interface LinkChecker {
  status(url: string): Promise<number>;
}

export type HostedPage = { url: string; pageId: string; html: string };
export type CheckedPage = {
  url: string;
  source: 'hosted' | 'site';
  pageId: string | null;
  status: number;
  analysis: PageAnalysis | null;
  weightBytes: number;
  loadMs: number;
  brokenLinks: BrokenLink[];
  issues: SeoIssue[];
};

const ok = (status: number) => status >= 200 && status < 400;
const hostOf = (url: string) => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
};

/**
 * Runs one check: the hosted pages first (their links to other hosted pages are checked against the
 * published ones), then each site host from "/" following its own links, up to SEO_LIMITS.maxPages
 * pages in all. Links to other sites go through the link checker (at most maxExternalLinks).
 */
export async function runSeoCheck(input: {
  hosted: HostedPage[];
  /** Where hosted pages live ("http://localhost:3200/p/"): links under it are hosted links. */
  hostedPrefix: string;
  /** Every published hosted address (a link to any other address under the prefix is broken). */
  publishedUrls: Set<string>;
  hosts: string[];
  crawler: SiteCrawler;
  links: LinkChecker;
  maxPages?: number;
}): Promise<CheckedPage[]> {
  const max = input.maxPages ?? SEO_LIMITS.maxPages;
  const pages: CheckedPage[] = [];
  const fetched = new Map<string, Promise<FetchResult>>();
  const fetchOnce = (url: string) => {
    if (!fetched.has(url)) fetched.set(url, input.crawler.fetch(url).catch(() => ({ status: 0, html: '', serverMs: 0 })));
    return fetched.get(url)!;
  };
  const external = new Map<string, Promise<number>>();
  const externalStatus = (url: string) => {
    if (!external.has(url)) {
      if (external.size >= SEO_LIMITS.maxExternalLinks) return Promise.resolve(200);
      external.set(url, input.links.status(url).catch(() => 0));
    }
    return external.get(url)!;
  };
  const siteHosts = new Set(input.hosts.map((host) => host.toLowerCase()));
  const normalise = (url: string) => {
    const parsed = new URL(url);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/+$/, '') || parsed.toString();
  };

  const brokenOf = async (analysis: PageAnalysis): Promise<BrokenLink[]> => {
    const broken: BrokenLink[] = [];
    for (const link of analysis.links) {
      if (link.startsWith(input.hostedPrefix)) {
        const bare = normalise(link);
        if (!input.publishedUrls.has(bare)) broken.push({ url: bare, kind: 'internal', status: 404 });
        continue;
      }
      const host = hostOf(link);
      if (siteHosts.has(host)) {
        const status = (await fetchOnce(normalise(link))).status;
        if (!ok(status)) broken.push({ url: normalise(link), kind: 'internal', status });
        continue;
      }
      if (link.startsWith(new URL(input.hostedPrefix).origin)) continue; // this app's own forms, short links, notices
      const status = await externalStatus(link);
      if (!ok(status)) broken.push({ url: link, kind: 'external', status });
    }
    return broken;
  };

  for (const page of input.hosted) {
    if (pages.length >= max) break;
    const analysis = analyseHtml(page.html, page.url);
    const { weightBytes, loadMs } = estimateLoad({ htmlBytes: Buffer.byteLength(page.html), images: analysis.images });
    pages.push({ url: page.url, source: 'hosted', pageId: page.pageId, status: 200, analysis, weightBytes, loadMs, brokenLinks: await brokenOf(analysis), issues: [] });
  }

  for (const host of siteHosts) {
    const queue = [normalise(`https://${host}/`)];
    const queued = new Set(queue);
    while (queue.length && pages.length < max) {
      const url = queue.shift()!;
      const result = await fetchOnce(url);
      if (!ok(result.status)) {
        // Only the start page is listed when it cannot be read; other dead pages are broken links.
        if (pages.every((page) => hostOf(page.url) !== host)) pages.push({ url, source: 'site', pageId: null, status: result.status, analysis: null, weightBytes: 0, loadMs: 0, brokenLinks: [], issues: [] });
        continue;
      }
      const analysis = analyseHtml(result.html, url);
      const { weightBytes, loadMs } = estimateLoad({ htmlBytes: Buffer.byteLength(result.html), images: analysis.images, extraBytes: result.extraBytes, serverMs: result.serverMs });
      pages.push({ url, source: 'site', pageId: null, status: result.status, analysis, weightBytes, loadMs, brokenLinks: await brokenOf(analysis), issues: [] });
      for (const link of analysis.links) {
        if (hostOf(link) !== host) continue;
        const next = normalise(link);
        if (queued.has(next)) continue;
        queued.add(next);
        if (ok((await fetchOnce(next)).status)) queue.push(next);
      }
    }
  }

  const duplicates = siteIssues(pages);
  pages.forEach((page, index) => {
    page.issues = [...pageIssues(page), ...(page.status && ok(page.status) ? duplicates[index]! : [])].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  });
  return pages;
}

// ------------------------------------------------------------------ saving a check

/** WD-140: the brand's 10 latest checks are kept. */
const KEEP_CHECKS = 10;

/** Saves one check (its pages and issues) and keeps only the brand's latest ones. The seed uses the same steps. */
export async function saveSeoCheck(client: Pick<pg.ClientBase, 'query'>, input: { brandId: string; hosts: string[]; pages: CheckedPage[]; by: { id: string | null; name: string }; sample?: boolean; at?: Date }): Promise<{ id: string; high: number; medium: number; low: number }> {
  const count = (severity: string) => input.pages.reduce((sum, page) => sum + page.issues.filter((issue) => issue.severity === severity).length, 0);
  const summary = { high: count('high'), medium: count('medium'), low: count('low') };
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO seo.checks (brand_id, hosts, pages, high, medium, low, started_by, started_by_name, sample, checked_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10, now())) RETURNING id`,
    [input.brandId, input.hosts, input.pages.length, summary.high, summary.medium, summary.low, input.by.id, input.by.name, input.sample ?? false, input.at ?? null],
  );
  const checkId = rows[0]!.id;
  for (const page of input.pages) {
    const a = page.analysis;
    const saved = await client.query<{ id: string }>(
      `INSERT INTO seo.pages (check_id, source, page_id, url, status_code, title, description, h1, h1_count, weight_bytes, load_ms, images, images_without_alt, links, broken_links)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
      [checkId, page.source, page.pageId, page.url.slice(0, 2000), page.status, a?.title?.slice(0, 300) ?? null, a?.description?.slice(0, 600) ?? null, a?.h1?.slice(0, 300) ?? null, a?.h1Count ?? 0, page.weightBytes, page.loadMs, a?.images ?? 0, a?.imagesWithoutAlt ?? 0, a?.links.length ?? 0, page.brokenLinks.length],
    );
    for (const issue of page.issues) {
      await client.query(`INSERT INTO seo.issues (check_id, seo_page_id, code, severity, params) VALUES ($1, $2, $3, $4, $5)`, [checkId, saved.rows[0]!.id, issue.code, issue.severity, JSON.stringify(issue.params)]);
    }
  }
  await client.query(`DELETE FROM seo.checks WHERE brand_id = $1 AND id NOT IN (SELECT id FROM seo.checks WHERE brand_id = $1 ORDER BY checked_at DESC LIMIT ${KEEP_CHECKS})`, [input.brandId]);
  return { id: checkId, ...summary };
}
