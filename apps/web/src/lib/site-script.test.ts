// @vitest-environment jsdom
// M08-02 / M08-03: the site script in a browser — page views only with consent where the pack asks
// for it and never with Do Not Track; pop-ups by trigger, page rules and caps; the frame address,
// the hit for a pop-up shown, Esc to close; nothing kept but this browser's storage. Also the custom
// domain helpers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { customHostApiAllowed, customHostPassThrough, hostnameOf, isAppHost, notFoundPage, visitorLanguage } from './site-hosts';
import { type SiteConfig, type SitePopup, scriptJson, siteScript } from './site-script';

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

function run(site: SiteConfig) {
  // Each run is a fresh page load as far as the script knows.
  delete (window as unknown as Record<string, unknown>).__whinSites;
  delete (window as unknown as Record<string, unknown>).whin;
  delete (window as unknown as Record<string, unknown>).whinConsent;
  window.eval(siteScript(site));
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

describe('page views (M08-02)', () => {
  it('waits for analytics consent where the pack asks for it, then reports one view', () => {
    run(config());
    expect(fetches).toEqual([]);
    (window as unknown as { whin: (command: string, value: boolean) => void }).whin('consent', true);
    expect(hits()).toEqual(['e=pv']);
    expect(fetches[0]).toBe(`${window.location.origin}/api/v1/public/sites/st_lotushome_site_0001/hit?e=pv`);
    (window as unknown as { whin: (command: string, value: boolean) => void }).whin('consent', true);
    expect(hits()).toEqual(['e=pv']);
    // No cookie is ever set.
    expect(document.cookie).toBe('');
  });

  it('reports at once where no consent is needed, and never with Do Not Track', () => {
    run(config({ consentRequired: false }));
    expect(hits()).toEqual(['e=pv']);
    fetches = [];
    Object.defineProperty(window.navigator, 'doNotTrack', { value: '1', configurable: true });
    run(config({ consentRequired: false }));
    (window as unknown as { whin: (command: string, value: boolean) => void }).whin('consent', true);
    expect(fetches).toEqual([]);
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
