// @vitest-environment jsdom
// M26 Personalise: content blocks (list, a new block with a version and the default, the preview
// for a person and why) in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Block, Offer, PersonalOptions } from '@/lib/personal';
import { WhinUiProviders } from '../whin-ui-providers';
import { type PersonalData, PersonalHome } from './personal-home';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/personalise' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const options: PersonalOptions = {
  brands: [{ id: 'b1', name: 'Lotus Home' }],
  audiences: [{ id: 's1', name: 'VIP list', kind: 'list' }],
  ruleKinds: ['clv_band', 'discount_band', 'affinity', 'segment', 'language', 'best_channel', 'next_purchase', 'default'],
  ruleValues: { clv_band: ['top', 'middle', 'low'], discount_band: ['high', 'medium', 'low'], language: ['en', 'ar', 'hi'], best_channel: ['email', 'whatsapp', 'sms', 'push'], next_purchase: ['upcoming', 'overdue'] },
  can: { edit: true, preview: true, train: true },
};
const block: Block = {
  id: 'k1',
  brandId: 'b1',
  key: 'hero',
  variable: '{{block_hero}}',
  name: 'Home hero',
  controlPct: 10,
  status: 'live',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  variants: [
    { id: 'v1', name: 'Top customers', rule: { kind: 'clv_band', value: 'top' }, content: { en: { title: 'For you', text: 'Thanks', button: null, url: null, imageUrl: null } } },
    { id: 'v2', name: 'Everyone', rule: { kind: 'default', value: null }, content: { en: { title: 'New this week', text: 'x', button: null, url: null, imageUrl: null } } },
  ],
};

/** The other tabs, empty. */
const rest: Omit<PersonalData, 'options' | 'blocks'> = {
  offers: { items: [], slots: [] },
  reco: { products: [], settings: { marginWeight: 30, controlPct: 10 }, inUse: null, model: null, can: { edit: true, train: true, contacts: true } },
  placements: [],
  ladders: [],
  live: { items: [], cities: ['Mumbai', 'Dubai'], practiceWeather: true },
  results: { limitMs: 100, minPeople: 100, minBuyers: 10, kinds: [], uplift: [] },
};

afterEach(() => vi.unstubAllGlobals());

describe('Personalise › Content blocks (M26-01)', () => {
  it('lists blocks with their email variable, versions and control group; previews a person with why', async () => {
    const fetchMock = vi.fn(async () => answer(200, { version: { id: 'v1', name: 'Top customers', rule: { kind: 'clv_band', value: 'top' } }, arm: 'personal', reason: { code: 'rule_fits', rule: { kind: 'clv_band', value: 'top' } }, language: 'en', text: { title: 'For you', text: 'Thanks', button: null, url: null, imageUrl: null }, person: { profiling: true, clvBand: 'top', discountBand: null, favourite: null, bestChannel: null, nextPurchase: null, language: 'en' } }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PersonalHome data={{ options, blocks: [block], ...rest }} />);
    expect(screen.getByText('{{block_hero}}')).toBeTruthy();
    expect(screen.getByText('Top customers · Everyone')).toBeTruthy();
    expect(screen.getByText('10% see the default')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Preview for a person' }));
    fireEvent.change(screen.getByLabelText('Person (email or contact ID)'), { target: { value: 'asha@example.in' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show what they get' }));
    await waitFor(() => expect(screen.getByText('Version: Top customers')).toBeTruthy());
    expect(screen.getByText('Chosen because this rule fits them: Lifetime value group: Top 20%.')).toBeTruthy();
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/v1/personal/blocks/k1/preview?contact=asha%40example.in');
  });

  it('makes a block: versions in order with the default last, saved with its key', async () => {
    const fetchMock = vi.fn(async () => answer(201, { ...block, id: 'k2', key: 'promo', variable: '{{block_promo}}', name: 'Promo', status: 'draft' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PersonalHome data={{ options, blocks: [], ...rest }} />);
    expect(screen.getByText('No content blocks yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New content block' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Promo' } });
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'Promo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a version' }));
    expect(screen.getByText('Version 1')).toBeTruthy();
    expect(screen.getByText('Default version (everyone else)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String(((fetchMock.mock.calls[0] as unknown[])[1] as RequestInit).body));
    expect(body).toMatchObject({ brandId: 'b1', key: 'promo', name: 'Promo', controlPct: 10 });
    expect(body.variants.map((item: { rule: { kind: string } }) => item.rule.kind)).toEqual(['clv_band', 'default']);
  });

  it('Arabic: right to left texts', () => {
    renderIn('ar', <PersonalHome data={{ options, blocks: [block], ...rest }} />);
    expect(screen.getAllByText('كتل المحتوى').length).toBeGreaterThan(0);
    expect(screen.getAllByText('مباشر').length).toBeGreaterThan(0);
  });
});

describe('Personalise › Offers (M26-02)', () => {
  const offer: Offer = { id: 'o1', brandId: 'b1', slot: 'checkout', slotId: 's9', name: '10% off', kind: 'discount', costPct: 10, code: 'SAVE10', content: { en: { title: '10% off', text: 'Today', button: null, url: null, imageUrl: null } }, segmentId: null, position: 0, status: 'live' };
  const slot = { id: 's9', brandId: 'b1', key: 'checkout', variable: '{{offer_checkout}}', controlPct: 10 };

  it('shows the slot with its variable; what it has learnt says still learning; tries a person', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes('/learning')
        ? answer(200, { slot, learningMin: 30, totals: [{ offerId: 'o1', name: '10% off', costPct: 10, shown: 12, bought: 2, learning: true }], contexts: [{ context: 'top|high', offers: [{ offerId: 'o1', shown: 12, bought: 2, rate: 0.1667, expected: 0.12, share: 1 }] }] })
        : answer(200, { arm: 'personal', context: 'top|high', offer: { id: 'o1', name: '10% off', code: 'SAVE10', costPct: 10 }, language: 'en', text: { title: '10% off', text: 'Today', button: null, url: null, imageUrl: null } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PersonalHome data={{ options, blocks: [], ...rest, offers: { items: [offer], slots: [slot] } }} initialTab="offers" />);
    expect(screen.getByText('{{offer_checkout}}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'What it has learnt' }));
    await waitFor(() => expect(screen.getByText('Still learning')).toBeTruthy());
    expect(screen.getByText('10% off: 12 got it, 2 bought (16.7%); now chosen 100% of the time')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try for a person' }));
    fireEvent.change(screen.getByLabelText('Person (email or contact ID)'), { target: { value: 'asha@example.in' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show what they get' }));
    await waitFor(() => expect(screen.getByText('Personalised')).toBeTruthy());
    expect(String((fetchMock.mock.calls.at(-1) as unknown[])[0])).toContain('/v1/personal/slots/s9/try?contact=asha%40example.in');
  });
});

describe('Personalise › Recommendations (M26-03)', () => {
  it('a refusal says what is missing; products with practice values; a person\'s picks and why', async () => {
    const product = { id: 'p1', key: 'steel pan', name: 'Steel pan', category: '', price: null, currency: null, marginPct: 30, stock: 0, url: null, imageUrl: null, neverRecommend: false, active: true, source: 'purchases' as const, practice: true };
    const reco = { ...rest.reco, products: [product], inUse: 2, model: { id: 'm3', version: 3, outcome: 'refused' as const, trigger: 'manual' as const, metrics: null, refusal: { code: 'too_few_buyers' as const, have: 12, need: 30 }, trainedAt: '2026-12-10T10:00:00Z', trainedBy: 'Owner' } };
    const fetchMock = vi.fn(async () => answer(200, { arm: 'personal', fitted: true, items: [{ key: 'knife', name: 'Chef knife', url: null, imageUrl: null, price: null, currency: null, because: ['Steel pan'] }] }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PersonalHome data={{ options, blocks: [], ...rest, reco }} initialTab="products" />);
    expect(screen.getByText('12 buyers with profiling consent; at least 30 are needed. Nothing was changed.')).toBeTruthy();
    expect(screen.getByText('Version 2 stays in use until a new one can be fitted.')).toBeTruthy();
    expect(screen.getAllByText('Sold out').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Practice').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Person (email or contact ID)'), { target: { value: 'asha@example.in' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show what they get' }));
    await waitFor(() => expect(screen.getByText('Chef knife')).toBeTruthy());
    expect(screen.getByText(/because they bought Steel pan/)).toBeTruthy();
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/v1/personal/recommendations/person?contact=asha%40example.in');
  });
});

describe('Personalise › Website and app (M26-04)', () => {
  it('shows how many saw each placement and its control group; the test page snippet', () => {
    const placement = { id: 'pl1', brandId: 'b1', name: 'Home banner', kind: 'banner' as const, page: '/', blockId: 'k1', category: 'promotional' as const, everyDays: 7, controlPct: 10, status: 'live' as const, seen: { people: 120, control: 12 } };
    renderIn('en', <PersonalHome data={{ options, blocks: [block], ...rest, placements: [placement] }} initialTab="placements" />);
    expect(screen.getByText('120 people · 12 in the control group (10%)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Test page snippet' }));
    expect(screen.getByText(/whin\.personalise\('\/'/)).toBeTruthy();
  });
});

describe('Personalise › Discounts (M26-05)', () => {
  it('results per group: still learning with what is missing, a chosen level with its interval and the margin kept', async () => {
    const ladder = { id: 'l1', brandId: 'b1', slot: 'sale', variable: '{{discount_sale}}', name: 'Winter sale', levels: [0, 10, 20], codes: { '10': 'SAVE10' }, defaultLevel: 10, explorePct: 20, tolerancePct: 90, holdoutPct: 10, status: 'live' as const };
    const level = (value: number, people: number, bought: number, uplift: { diff: number; low: number; high: number } | null) => ({ level: value, people, bought, rate: people ? bought / people : null, uplift });
    const results = {
      ladder,
      minPerLevel: 30,
      bands: [
        { band: 'high', levels: [level(0, 40, 4, null), level(10, 40, 12, { diff: 0.2, low: 0.03, high: 0.37 }), level(20, 40, 13, { diff: 0.225, low: 0.05, high: 0.4 })], status: 'chosen', chosen: 10, missing: [], savedPoints: 10 },
        { band: 'low', levels: [level(0, 5, 0, null), level(10, 0, 0, null), level(20, 0, 0, null)], status: 'learning', chosen: null, missing: [{ level: 0, have: 5, need: 30 }, { level: 10, have: 0, need: 30 }, { level: 20, have: 0, need: 30 }], savedPoints: null },
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, results)));
    renderIn('en', <PersonalHome data={{ options, blocks: [], ...rest, ladders: [ladder] }} initialTab="ladders" />);
    expect(screen.getByText('{{discount_sale}}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Results' }));
    await waitFor(() => expect(screen.getByText('Chosen: 10%')).toBeTruthy());
    expect(screen.getByText('Margin kept compared with always giving the highest level: 10 points of the order value.')).toBeTruthy();
    expect(screen.getByText('Still needed: 0%: 5 of 30 people; 10%: 0 of 30 people; 20%: 0 of 30 people')).toBeTruthy();
    expect(screen.getAllByText(/against 0%: 20 points/).length).toBe(1);
  });
});

describe('Personalise › Live content (M26-06)', () => {
  it('says the weather is practice data; previews an item now; makes a countdown with captions', async () => {
    const item = { id: 'lv1', brandId: 'b1', key: 'sale_ends', variable: '{{live_sale_ends}}', name: 'Sale ends', kind: 'countdown' as const, endsAt: '2026-12-20T18:30:00Z', productId: null, product: null, lowAt: 10, city: null, caption: { en: { text: 'The sale ends soon' } }, status: 'live' as const, opens: 3, lastOpenedAt: null };
    const fetchMock = vi.fn(async () => answer(201, { ...item, id: 'lv2', key: 'ends2', variable: '{{live_ends2}}', status: 'draft', opens: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PersonalHome data={{ options, blocks: [], ...rest, live: { ...rest.live, items: [item] } }} initialTab="live" />);
    expect(screen.getByText(/Weather is practice data/)).toBeTruthy();
    expect(screen.getByText('{{live_sale_ends}}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Preview now' }));
    expect((screen.getByAltText('The sale ends soon') as HTMLImageElement).src).toContain('/api/v1/personal/live/lv1/picture');
    fireEvent.click(screen.getByRole('button', { name: 'New live item' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ends 2' } });
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'ends2' } });
    fireEvent.change(screen.getByLabelText('Ends at'), { target: { value: '2026-12-20T23:59' } });
    fireEvent.change(screen.getByLabelText('Caption (English)'), { target: { value: 'Ends soon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String(((fetchMock.mock.calls[0] as unknown[])[1] as RequestInit).body));
    expect(body).toMatchObject({ brandId: 'b1', key: 'ends2', kind: 'countdown', caption: { en: 'Ends soon' } });
    expect(body.endsAt).toMatch(/^2026-12-2/);
  });
});

describe('Personalise › Results (M26-07)', () => {
  it('shows speed per kind, proven uplift and what is missing when there is not enough data', () => {
    const group = (people: number, buyers: number) => ({ people, buyers, revenue: 0, rate: people ? buyers / people : null, revenuePerPerson: null });
    const results = {
      limitMs: 100,
      minPeople: 100,
      minBuyers: 10,
      kinds: [{ kind: 'offer' as const, count: 300, p50: 4, p95: 12, p99: 20, underShare: 1 }],
      uplift: [
        { kind: 'block' as const, subjectId: 's1', name: 'Hero', status: 'proven' as const, missing: [], difference: { diff: 0.1, low: 0.05, high: 0.15 }, personal: group(1000, 200), control: group(1000, 100) },
        { kind: 'discount' as const, subjectId: 's2', name: 'Sale', status: 'not_enough_data' as const, missing: [{ what: 'control' as const, have: 20, need: 100 }], difference: null, personal: group(150, 12), control: group(20, 1) },
      ],
    };
    renderIn('en', <PersonalHome data={{ options, blocks: [], ...rest, results }} initialTab="results" />);
    expect(screen.getByText('How fast decisions are (last 7 days)')).toBeTruthy();
    expect(screen.getAllByText('Offers').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Uplift proven').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/control group 20 of 100 people/).length).toBeGreaterThan(0);
  });
});
