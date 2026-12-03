// @vitest-environment jsdom
// M08-02 / M08-03: the site script in a browser — page views only with consent where the pack asks
// for it and never with Do Not Track; pop-ups by trigger, page rules and caps; the frame address,
// the hit for a pop-up shown, Esc to close; nothing kept but this browser's storage. Also the custom
// domain helpers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { customHostApiAllowed, customHostPassThrough, hostnameOf, isAppHost, notFoundPage, visitorLanguage } from './site-hosts';
import { gzipSync } from 'node:zlib';
import { type SiteBanner, type SiteConfig, type SitePopup, scriptJson, siteScript } from './site-script';

const POPUP = '0b6c2d3e-1111-4222-8333-444455556666';

const popup = (change: Partial<SitePopup> = {}): SitePopup => ({
  id: POPUP,
  variants: ['a'],
  split: 50,
  winner: null,
  trigger: { kind: 'load', seconds: 0, percent: 50 },
  pages: [],
  caps: { frequency: 'session', everyDays: 7, maxPerVisitor: null, stopAfterConversion: true },
  schedule: { startsAt: null, endsAt: null },
  position: 'center',
  dir: 'ltr',
  ...change,
});

const config = (change: Partial<SiteConfig> = {}): SiteConfig => ({ siteKey: 'st_lotushome_site_0001', consentRequired: true, closeLabel: 'Close', popups: [], ...change });

let fetches: string[] = [];

let listeners: [string, EventListenerOrEventListenerObject][] = [];

function run(site: SiteConfig) {
  // Each run is a fresh page load as far as the script knows: the last page's window listeners go away.
  for (const [type, listener] of listeners) window.removeEventListener(type, listener);
  listeners = [];
  const add = window.addEventListener.bind(window);
  window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    listeners.push([type, listener]);
    add(type, listener, options);
  }) as typeof window.addEventListener;
  delete (window as unknown as Record<string, unknown>).__whinSites;
  delete (window as unknown as Record<string, unknown>).whin;
  delete (window as unknown as Record<string, unknown>).whinConsent;
  window.eval(siteScript(site));
  window.addEventListener = add as typeof window.addEventListener;
}

const hits = () => fetches.map((url) => new URL(url).searchParams.toString());

beforeEach(() => {
  vi.useFakeTimers();
  fetches = [];
  window.fetch = vi.fn((input: RequestInfo | URL) => {
    fetches.push(String(input));
    return Promise.resolve(new Response(null, { status: 204 }));
  }) as typeof fetch;
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = '';
  Object.defineProperty(window.navigator, 'doNotTrack', { value: null, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
});

type Whin = ((command: string, value?: unknown, extra?: unknown) => void) & { track: (name: string, props?: Record<string, unknown>) => void };
const whin = () => (window as unknown as { whin: Whin }).whin;
const collects = () => fetches.filter((url) => url.includes('/collect?')).map((url) => Object.fromEntries(new URL(url).searchParams));

const BANNER: SiteBanner = {
  version: 2,
  position: 'bottom',
  languages: ['en', 'hi'],
  defaultLanguage: 'en',
  texts: {
    en: { title: 'We use cookies', body: 'Body', acceptAll: 'Accept all', rejectAll: 'Reject all', customise: 'Choose categories', save: 'Save my choices', necessary: 'Necessary', necessaryText: 'n', analytics: 'Analytics', analyticsText: 'a', marketing: 'Marketing', marketingText: 'm', policyLink: 'Privacy notice', settingsLink: 'Cookie settings' },
    hi: { title: 'हम कुकीज़ का उपयोग करते हैं', body: 'b', acceptAll: 'सभी स्वीकार करें', rejectAll: 'सभी अस्वीकार करें', customise: 'श्रेणियाँ चुनें', save: 'सहेजें', necessary: 'ज़रूरी', necessaryText: 'n', analytics: 'एनालिटिक्स', analyticsText: 'a', marketing: 'मार्केटिंग', marketingText: 'm', policyLink: 'सूचना', settingsLink: 'कुकी' },
  },
  policyUrl: 'https://lotus-home.example/privacy',
  colours: { primary: '#1d4ed8', buttonText: '#ffffff', background: '#ffffff', text: '#111827' },
};

describe('page views (M08-02, M11-01)', () => {
  it('without consent: only an anonymous count where the pack allows it; nothing at all where it does not', () => {
    run(config({ tracking: { anonymousCount: true, props: [] } }));
    expect(collects()).toEqual([{ e: 'pv', en: '1' }]);
    fetches = [];
    run(config());
    expect(fetches).toEqual([]);
    expect(window.localStorage.length).toBe(0);
  });

  it('with analytics consent (the site says so): a visitor and session id in this browser only, the path and UTM tags, sent once', () => {
    window.history.replaceState(null, '', '/diwali?utm_source=Email&utm_campaign=diwali-2026&wl=Ab3dEf9&wmc=0b6c2d3e-1111-4222-8333-444455556666');
    run(config({ tracking: { anonymousCount: true, props: [] } }));
    whin()('consent', true);
    whin()('consent', true);
    const [anon, view, ...rest] = collects();
    expect(rest).toEqual([]);
    expect(anon).toEqual({ e: 'pv', en: '1' });
    expect(view).toMatchObject({ e: 'pv', a: '1', ns: '1', p: '/diwali', us: 'Email', uc: 'diwali-2026', wl: 'Ab3dEf9', lc: '1' });
    expect(view!.v).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // Analytics only: the email click is not used to name the visitor.
    expect(view!.wmc).toBeUndefined();
    expect(view!.m).toBeUndefined();
    expect(JSON.parse(window.localStorage.getItem('whin_v_st_lotushome_site_0001')!).id).toBe(view!.v);
    expect(document.cookie).toBe('');
    window.history.replaceState(null, '', '/');
  });

  it('with marketing consent too: the email click names the visitor and is taken out of the address', () => {
    window.history.replaceState(null, '', '/diwali?wmc=0b6c2d3e-1111-4222-8333-444455556666');
    run(config());
    whin()('consent', { analytics: true, marketing: true });
    expect(collects()[0]).toMatchObject({ m: '1', wmc: '0b6c2d3e-1111-4222-8333-444455556666' });
    expect(window.location.search).toBe('');
    window.history.replaceState(null, '', '/');
  });

  it('never anything with Do Not Track', () => {
    Object.defineProperty(window.navigator, 'doNotTrack', { value: '1', configurable: true });
    run(config({ consentRequired: false, tracking: { anonymousCount: true, props: [] } }));
    whin()('consent', true);
    whin().track('add_to_cart', { value: 1 });
    expect(fetches).toEqual([]);
  });

  it('an automated browser (webdriver) is marked, so the server counts it as a bot', () => {
    Object.defineProperty(window.navigator, 'webdriver', { value: true, configurable: true });
    run(config({ tracking: { anonymousCount: true, props: [] } }));
    expect(collects()).toEqual([{ e: 'pv', en: '1', wd: '1' }]);
    Object.defineProperty(window.navigator, 'webdriver', { value: false, configurable: true });
  });

  it('custom events: a name and only the allowed fields', () => {
    run(config({ consentRequired: false, tracking: { anonymousCount: true, props: ['value', 'item_id'] } }));
    whin().track('add_to_cart', { value: 1499, item_id: 'LAMP-7', email: 'x@y.example' });
    whin().track('Bad Name');
    whin()('track', 'signup');
    const events = collects().filter((hit) => hit.e === 'ev');
    expect(events.map((hit) => hit.n)).toEqual(['add_to_cart', 'signup']);
    expect(JSON.parse(events[0]!.pr!)).toEqual({ value: 1499, item_id: 'LAMP-7' });
  });

  it('a form receipt from a frame of this site names the visitor only with marketing consent', () => {
    run(config());
    whin()('consent', true);
    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: { whinForm: 'fm_x', submitted: true, receipt: 'fr1.x' } }));
    expect(collects().filter((hit) => hit.e === 'id')).toEqual([]);
    run(config());
    whin()('consent', { analytics: true, marketing: true });
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://evil.example', data: { submitted: true, receipt: 'fr1.evil' } }));
    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: { whinForm: 'fm_x', submitted: true, receipt: 'fr1.x' } }));
    expect(collects().filter((hit) => hit.e === 'id').map((hit) => hit.fr)).toEqual(['fr1.x']);
  });
});

describe('the consent banner (M11-02)', () => {
  const bannerConfig = (change: Partial<SiteConfig> = {}) => config({ tracking: { anonymousCount: true, props: [] }, banner: BANNER, popups: [popup()], ...change });
  const buttons = () => [...document.querySelectorAll('[data-whin-consent] button')].map((node) => node.textContent);
  const click = (text: string) => ([...document.querySelectorAll('[data-whin-consent] button')].find((node) => node.textContent === text) as HTMLButtonElement).click();
  const consents = () => fetches.filter((url) => url.includes('/consent?')).map((url) => Object.fromEntries(new URL(url).searchParams));
  // The consent call's answer arrives a moment later (a promise).
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };

  it('shows Reject all next to Accept all (same style), in the page language; no pop-up and no visitor id before a choice', () => {
    document.documentElement.lang = 'hi';
    run(bannerConfig());
    vi.advanceTimersByTime(400);
    expect(buttons()).toEqual(['सभी अस्वीकार करें', 'सभी स्वीकार करें', 'श्रेणियाँ चुनें', 'सहेजें']);
    const [reject, accept] = [...document.querySelectorAll('[data-whin-consent] button')] as HTMLButtonElement[];
    expect(reject!.style.background).toBe(accept!.style.background);
    expect(document.querySelector('[data-whin-consent] [role="dialog"]')!.getAttribute('lang')).toBe('hi');
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
    expect(collects()).toEqual([{ e: 'pv', en: '1' }]);
    document.documentElement.lang = '';
  });

  it('Reject all: the choice is kept (a proof is sent), nothing else; the banner stays away until its version changes', () => {
    run(bannerConfig());
    click('Reject all');
    expect(document.querySelector('[data-whin-consent]')).toBeNull();
    expect(consents()).toEqual([{ c: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), x: 'r', bv: '2', l: 'en' }]);
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
    expect(window.localStorage.getItem('whin_v_st_lotushome_site_0001')).toBeNull();
    run(bannerConfig());
    expect(document.querySelector('[data-whin-consent]')).toBeNull();
    run(bannerConfig({ banner: { ...BANNER, version: 3 } }));
    expect(document.querySelector('[data-whin-consent]')).not.toBeNull();
  });

  it('Accept all: page view with a visitor, pop-ups shown; choose categories: analytics only keeps pop-ups away', async () => {
    run(bannerConfig());
    click('Accept all');
    await settle();
    expect(collects().at(-1)).toMatchObject({ e: 'pv', a: '1', m: '1', lc: '1' });
    expect(consents()[0]).toMatchObject({ x: 'a', v: collects().at(-1)!.v });
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).not.toBeNull();

    document.body.innerHTML = '';
    window.localStorage.clear();
    window.sessionStorage.clear();
    fetches = [];
    run(bannerConfig());
    click('Choose categories');
    const boxes = [...document.querySelectorAll('[data-whin-consent] input[type="checkbox"]')] as HTMLInputElement[];
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([[true, true], [false, false], [false, false]]);
    boxes[1]!.click();
    click('Save my choices');
    await settle();
    expect(consents()[0]).toMatchObject({ x: 'c', a: '1', m: '0' });
    expect(collects().at(-1)).toMatchObject({ a: '1' });
    expect(collects().at(-1)!.m).toBeUndefined();
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
  });

  it('cookie settings open again from a link on the page; turning everything off after a yes is sent as a withdrawal (x=w) and removes the visitor id', async () => {
    run(bannerConfig());
    click('Accept all');
    await settle();
    const link = document.createElement('a');
    link.setAttribute('data-whin-consent-settings', '');
    document.body.appendChild(link);
    link.click();
    expect(document.querySelector('[data-whin-consent]')).not.toBeNull();
    click('Reject all');
    await settle();
    expect(window.localStorage.getItem('whin_v_st_lotushome_site_0001')).toBeNull();
    expect(consents().map((hit) => hit.x)).toEqual(['a', 'w']);
    expect(consents()[0]!.c).toBe(consents()[1]!.c);
    // Analytics only after that is a custom choice again (not a withdrawal).
    link.click();
    click('Choose categories');
    ([...document.querySelectorAll('[data-whin-consent] input[type="checkbox"]')] as HTMLInputElement[])[1]!.click();
    click('Save my choices');
    await settle();
    expect(consents().at(-1)).toMatchObject({ x: 'c', a: '1', m: '0' });
  });

  it('tracking waits until the server kept the proof (M11 system test MF2): not kept, no a=1 hits; sent again on the next page', async () => {
    window.fetch = vi.fn((input: RequestInfo | URL) => {
      fetches.push(String(input));
      return Promise.resolve(new Response(null, { status: String(input).includes('/consent?') ? 429 : 204 }));
    }) as typeof fetch;
    run(bannerConfig());
    click('Accept all');
    await settle();
    expect(consents()).toHaveLength(1);
    expect(collects().filter((hit) => hit.a === '1')).toEqual([]);
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('whin_c_st_lotushome_site_0001')!)).toMatchObject({ a: true, p: 1 });
    // The next page: the banner stays away, the same choice is sent again; now kept, tracking starts.
    window.fetch = vi.fn((input: RequestInfo | URL) => {
      fetches.push(String(input));
      return Promise.resolve(new Response(null, { status: 204 }));
    }) as typeof fetch;
    run(bannerConfig());
    expect(document.querySelector('[data-whin-consent]')).toBeNull();
    await settle();
    expect(consents()).toHaveLength(2);
    expect(consents()[1]).toMatchObject({ c: consents()[0]!.c, x: 'a', v: consents()[0]!.v });
    expect(collects().at(-1)).toMatchObject({ e: 'pv', a: '1', m: '1', v: consents()[0]!.v });
    expect(JSON.parse(window.localStorage.getItem('whin_c_st_lotushome_site_0001')!).p).toBeUndefined();
  });

  it('the script stays small: under 10 KB gzipped', () => {
    const size = gzipSync(siteScript(bannerConfig())).length;
    expect(size).toBeLessThan(10 * 1024);
  });
});

describe('pop-ups (M08-03)', () => {
  it('shows by its trigger in a framed dialog, counts the view, closes with Esc and keeps to once per visit', () => {
    run(config({ popups: [popup()] }));
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
    vi.advanceTimersByTime(400);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.querySelector('iframe')!.getAttribute('src')).toBe(`${window.location.origin}/t/popup/${POPUP}/a`);
    expect(dialog!.querySelector('button')!.getAttribute('aria-label')).toBe('Close');
    expect(hits()).toContain(`e=pu&p=${POPUP}&v=a`);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
    // Same visit: the session cap holds it back.
    run(config({ popups: [popup()] }));
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
    // The browser keeps only when it was shown and which version (no visitor id).
    const kept = JSON.parse(window.localStorage.getItem('whin_pu_st_lotushome_site_0001')!);
    expect(Object.keys(kept[POPUP]).sort()).toEqual(['converted', 'shown', 'variant']);
  });

  it('waits the given seconds, follows page rules (exclude wins) and its dates', () => {
    run(config({ popups: [popup({ trigger: { kind: 'time', seconds: 5, percent: 50 } })] }));
    vi.advanceTimersByTime(4000);
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
    vi.advanceTimersByTime(1500);
    expect(document.querySelector('[data-whin-popup]')).not.toBeNull();

    document.body.innerHTML = '';
    window.sessionStorage.clear();
    window.localStorage.clear();
    const path = window.location.pathname;
    run(config({ popups: [popup({ pages: [{ op: 'starts_with', value: path, exclude: false }, { op: 'contains', value: path, exclude: true }] })] }));
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).toBeNull();

    run(config({ popups: [popup({ schedule: { startsAt: null, endsAt: '2020-01-01T00:00:00.000Z' } })] }));
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
  });

  it('a picked winner is the only version shown; a cap of once a day holds for a day', () => {
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const daily = popup({ variants: ['b'], winner: 'b', caps: { frequency: 'day', everyDays: 7, maxPerVisitor: 2, stopAfterConversion: true } });
    run(config({ popups: [daily] }));
    vi.advanceTimersByTime(400);
    expect(document.querySelector('iframe')!.getAttribute('src')).toMatch(/\/b$/);
    document.body.innerHTML = '';
    window.sessionStorage.clear();
    vi.setSystemTime(new Date('2026-12-01T20:00:00Z'));
    run(config({ popups: [daily] }));
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).toBeNull();
    vi.setSystemTime(new Date('2026-12-02T11:00:00Z'));
    run(config({ popups: [daily] }));
    vi.advanceTimersByTime(400);
    expect(document.querySelector('[data-whin-popup]')).not.toBeNull();
  });

  it('settings are written into the script safely', () => {
    expect(scriptJson({ text: '</script><script>alert(1)</script>' })).not.toContain('<');
  });
});

describe('custom domain helpers (M08-02)', () => {
  it('tells the app host from a brand domain', () => {
    expect(hostnameOf('Diwali.Lotus-Home.example:3220')).toBe('diwali.lotus-home.example');
    expect(isAppHost('localhost:3220', {})).toBe(true);
    expect(isAppHost('app.whin.example', { WEB_ORIGIN: 'https://app.whin.example' })).toBe(true);
    expect(isAppHost('diwali.lotus-home.example', { WEB_ORIGIN: 'https://app.whin.example' })).toBe(false);
  });

  it('a brand domain reaches only pages, forms, the scripts and the public API', () => {
    expect(customHostPassThrough('/f/fm_x')).toBe(true);
    expect(customHostPassThrough('/t/st_x.js')).toBe(true);
    expect(customHostPassThrough('/sign-in')).toBe(false);
    expect(customHostApiAllowed(['v1', 'public', 'forms'])).toBe(true);
    expect(customHostApiAllowed(['v1', 'pages'])).toBe(false);
  });

  it('the public "not found" page is plain, escaped and in the visitor language', async () => {
    expect(visitorLanguage('ar-AE,ar;q=0.9,en;q=0.8')).toBe('ar');
    expect(visitorLanguage('fr-FR')).toBe('en');
    const page = notFoundPage({ lang: 'en', dir: 'ltr', title: '<b>x</b>', text: 'Gone' });
    expect(page.status).toBe(404);
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await page.text()).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});
