// M11-05: the crawler and link checker used on this computer (and in tests): no website is ever
// fetched (WD-140). The brand's own site is a set of fixture pages per host; any other host cannot
// be reached. A link to another site is "broken" when its host starts with "broken." or its path
// contains "/gone"; a host starting with "timeout." does not answer. Only type imports here: the
// seed uses this file too.
import type { FetchResult, LinkChecker, SiteCrawler } from './seo-checks.js';

type Fixture = { html: string; serverMs?: number; extraBytes?: number; status?: number };

const page = (lang: string, head: string, body: string) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;
const nav = '<nav><a href="/">Home</a> <a href="/diwali">Diwali</a> <a href="/diwali/gift-hampers">Gift hampers</a> <a href="/lamps/brass-diya-set">Brass diya set</a> <a href="/about">About us</a></nav>';

/** Lotus Home's site (www.lotus-home.example) and the company site (lotusretail.example). */
export const SEO_FIXTURES: Record<string, Record<string, Fixture>> = {
  'www.lotus-home.example': {
    '/': {
      serverMs: 180,
      html: page(
        'en',
        '<title>Lotus Home – lamps, décor and Diwali gifts</title><meta name="description" content="Brass lamps, handmade décor and Diwali gift hampers from Lotus Home, delivered across India with free gift wrapping on festive orders.">',
        `${nav}<h1>Light up your home this Diwali</h1><p>Handmade brass lamps, décor and gift hampers.</p><img src="/img/diya.jpg" alt="Brass diya set on a table"><h2>Popular this week</h2><p>See our <a href="/diwali">Diwali collection</a> or follow us on <a href="https://www.instagram.example/lotushome">Instagram</a>.</p>`,
      ),
    },
    '/diwali': {
      serverMs: 220,
      html: page(
        'en',
        '<title>Diwali | Lotus Home</title>',
        `${nav}<h1>Diwali collection</h1><h1>Festive offers</h1><p>Gifts for every budget.</p><img src="/img/hamper.jpg" alt="Gift hamper"><h2>Offers</h2><p><a href="/diwali/old-offers">Last year's offers</a> · <a href="https://broken.partner.example/diwali-offer">Our partner's offer</a></p>`,
      ),
    },
    '/diwali/gift-hampers': {
      serverMs: 400,
      extraBytes: 2_600_000,
      html: page(
        'en',
        '<title>Diwali gift hampers and festive boxes from Lotus Home – free gift wrapping and delivery across India</title><meta name="description" content="Choose from ready-made Diwali gift hampers with sweets, dry fruits and brass diyas, or build your own festive box.">',
        `${nav}<h1>Diwali gift hampers</h1><h3>Ready-made hampers</h3><img src="/img/h1.jpg"><img src="/img/h2.jpg"><img src="/img/h3.jpg"><p>Each hamper comes wrapped.</p>`,
      ),
    },
    '/lamps/brass-diya-set': {
      serverMs: 160,
      html: page(
        'en',
        '<title>Brass diya set of 12, handmade – Lotus Home</title><meta name="description" content="A set of twelve handmade brass diyas, polished by hand in Moradabad. Each diya holds a cotton wick and ghee or oil and burns for about four hours. Gift boxed, with free wrapping for Diwali orders.">',
        `${nav}<h1>Brass diya set of 12</h1><img src="/img/diya-12.jpg" alt="Twelve brass diyas"><h2>Details</h2><p>Handmade in Moradabad.</p>`,
      ),
    },
    '/about': {
      serverMs: 150,
      html: page('en', '<meta name="description" content="Lotus Home is a family business from Mumbai making lamps and décor since 1998, with stores in Mumbai and Pune.">', `${nav}<h2>Our story</h2><p>A family business since 1998.</p>`),
    },
  },
  'lotusretail.example': {
    '/': {
      serverMs: 200,
      html: page(
        'en',
        '<title>Lotus Retail – home and lifestyle brands from India</title><meta name="description" content="Lotus Retail runs Lotus Home and other home and lifestyle brands, with stores across Maharashtra and an online shop that ships across India.">',
        '<h1>Lotus Retail</h1><p><a href="/diwali/gifts">Diwali gifts</a></p>',
      ),
    },
    '/diwali/gifts': {
      serverMs: 200,
      html: page(
        'en',
        '<title>Diwali gifts from the Lotus Retail brands this year</title><meta name="description" content="Diwali gifts from Lotus Home and the other Lotus Retail brands: lamps, décor, hampers and sweets, with free gift wrapping on every order.">',
        '<h1>Diwali gifts</h1><p><a href="/">Back to Lotus Retail</a></p>',
      ),
    },
  },
};

export class MockSiteCrawler implements SiteCrawler {
  private readonly fixtures: Record<string, Record<string, Fixture>>;

  constructor(fixtures: Record<string, Record<string, Fixture>> = SEO_FIXTURES) {
    this.fixtures = fixtures;
  }

  async fetch(url: string): Promise<FetchResult> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { status: 0, html: '', serverMs: 0 };
    }
    const site = this.fixtures[parsed.host.toLowerCase()];
    if (!site) return { status: 0, html: '', serverMs: 0 };
    const path = parsed.pathname.replace(/\/+$/, '') || '/';
    const fixture = site[path];
    if (!fixture) return { status: 404, html: '<!doctype html><title>Not found</title><h1>Not found</h1>', serverMs: 80 };
    return { status: fixture.status ?? 200, html: fixture.html, serverMs: fixture.serverMs ?? 150, ...(fixture.extraBytes !== undefined && { extraBytes: fixture.extraBytes }) };
  }
}

export class MockLinkChecker implements LinkChecker {
  async status(url: string): Promise<number> {
    try {
      const parsed = new URL(url);
      if (parsed.host.startsWith('timeout.')) return 0;
      if (parsed.host.startsWith('broken.') || parsed.pathname.includes('/gone')) return 404;
      return 200;
    } catch {
      return 0;
    }
  }
}
