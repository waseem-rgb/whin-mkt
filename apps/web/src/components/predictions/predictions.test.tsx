// @vitest-environment jsdom
// M24 Predictions: the lifetime-value model with its holdout figures, a refused model with what is
// missing, recompute, and the profile card (values, no consent) in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { AccuracyRow, ContactPredictions, PredictionsOverview, ValueModel } from '@/lib/predictions';
import { WhinUiProviders } from '../whin-ui-providers';
import { AccuracyTab } from './accuracy-tab';
import { ContactPredictionsCard } from './contact-predictions';
import { PredictionsHome } from './predictions-home';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/predictions' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const base = { id: 'm1', version: 3, trigger: 'manual', currency: 'INR', trainedAt: '2026-12-01T10:00:00Z', checkedAt: '2026-12-10T10:00:00Z', trainedBy: 'Asha', nextRefitOn: '2026-12-31' } as const;

const fitted: PredictionsOverview = {
  currency: 'INR',
  models: {
    clv: {
      ...base,
      outcome: 'fitted',
      refusal: null,
      metrics: {
        customers: 240,
        repeatBuyers: 120,
        leftOutOtherCurrency: 3,
        frequencySpendCorrelation: 0.1,
        holdout: { cutoff: '2026-06-14', days: 180, customers: 200, predictedPurchases: 310.4, actualPurchases: 298, purchasesErrorPct: 4.2, mae: 0.81, baselineMae: 1.02, predictedSpend: '930000.00', actualSpend: '901000.00', spendErrorPct: 3.2 },
      },
    },
    next_purchase: { ...base, outcome: 'fitted', refusal: null, metrics: { people: 150, typicalGapDays: 42, holdout: { cutoff: '2026-06-14', days: 180, judged: 60, hitRate: 0.62, baselineHitRate: 0.41, meanErrorDays: 9.5 } } },
    affinity: { ...base, outcome: 'fitted', refusal: null, metrics: { customers: 200, products: 12, holdout: { judged: 40, hitRate: 0.55, baselineHitRate: 0.3 } } },
    discount: { ...base, outcome: 'refused', metrics: null, refusal: { code: 'too_few_discounted_purchases', have: 3, need: 10 } },
  },
  nextPurchase: { due30: 21, overdue: 9, soon: [{ id: 'c2', name: 'Ravi Kumar', on: '2026-12-20', from: '2026-12-10', to: '2026-12-30', status: 'upcoming' }] },
  affinity: { pairs: [{ a: 'Blue Kurta', b: 'Dupatta', customers: 14, lift: 3.2 }] },
  discount: { bands: { high: 0, medium: 0, low: 0 } },
  clv: { bands: { top: 48, middle: 120, low: 72 }, total12m: '2450000.00', top: [{ id: 'c1', name: 'Meera Rao', spend12m: '84000.00', pAlive: 0.93, purchases12m: 7.2, band: 'top' }] },
  can: { recompute: true, seeContacts: true },
};
const refused: ValueModel = { ...base, outcome: 'refused', metrics: null, refusal: { code: 'too_few_repeat_buyers', have: 4, need: 10 } };

afterEach(() => vi.unstubAllGlobals());

describe('Predictions (M24-01)', () => {
  it('shows the fitted model, its holdout check against the simple guess, the bands and the top customers', () => {
    renderIn('en', <PredictionsHome overview={fitted} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.getByText('Customer lifetime value')).toBeTruthy();
    expect(screen.getByText('Predicted 310.4, actual 298')).toBeTruthy();
    expect(screen.getByText(/0.81 purchases \(a simple “same rate as before” guess: 1.02\)/)).toBeTruthy();
    expect(screen.getByText('The model misses less than the simple guess.')).toBeTruthy();
    expect(screen.getByText('24,50,000.00')).toBeTruthy();
    expect(screen.getAllByText('Meera Rao').length).toBeGreaterThan(0);
    expect(screen.getByText('3 customers who paid in a currency other than INR')).toBeTruthy();
  });

  it('a refused model says what is missing, in Arabic too; recompute updates the page', async () => {
    const overview = { ...fitted, models: { ...fitted.models, clv: refused as PredictionsOverview['models']['clv'] }, clv: { bands: { top: 0, middle: 0, low: 0 }, total12m: '0.00', top: [] } };
    const fetchMock = vi.fn(async () => answer(200, fitted));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <PredictionsHome overview={overview} timeZone="Asia/Dubai" grouping="international" />);
    expect(screen.getByText('يحتاج إلى 10 عملاء على الأقل اشتروا أكثر من مرة؛ يوجد 4.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أعد الحساب الآن' }));
    await waitFor(() => expect(screen.getByText('القيمة الدائمة للعميل')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('المتوقع 310.4، الفعلي 298')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/predictions/recompute'), expect.objectContaining({ method: 'POST' }));
  });

  it('next purchase and products tabs: holdout against the baseline, who is due, pairs, a refused discount model', () => {
    renderIn('en', <PredictionsHome overview={fitted} timeZone="Asia/Kolkata" grouping="lakh" initialTab="next" />);
    expect(screen.getByText('62% (using only the company\'s usual gap: 41%)')).toBeTruthy();
    expect(screen.getAllByText('Ravi Kumar').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('tab', { name: 'Products and discounts' }));
    expect(screen.getAllByText('Dupatta').length).toBeGreaterThan(0);
    expect(screen.getByText(/it was in their top 3 for 55% \(suggesting the best sellers: 30%\)/)).toBeTruthy();
    expect(screen.getByText(/Needs at least 10 purchases that recorded a discount or coupon; there are 3\./)).toBeTruthy();
  });

  it('the profile card: the value with its group, or why there is none', () => {
    const value: ContactPredictions = { profilingConsent: true, models: { clv: 'fitted' }, clv: { currency: 'INR', pAlive: 0.87, purchases12m: 4.25, valuePerPurchase: '3100.00', spend12m: '13175.00', band: 'top', inputs: { x: 5, recencyWeeks: 2, ageWeeks: 40, avgValue: 3000 }, computedAt: '2026-12-10T10:00:00Z' } };
    const { unmount } = renderIn('en', <ContactPredictionsCard predictions={value} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.getByText('13,175.00')).toBeTruthy();
    expect(screen.getByText('87%')).toBeTruthy();
    expect(screen.getByText('Top 20%')).toBeTruthy();
    unmount();
    const more: ContactPredictions = {
      ...value,
      nextPurchase: { on: '2026-12-20', from: '2026-12-10', to: '2026-12-30', status: 'overdue', gapDays: 40 },
      affinity: { favourite: 'Blue Kurta', suggestions: [{ product: 'Dupatta', score: 0.8, lift: 3.1, because: ['Blue Kurta'] }] },
      discount: { share: 0.7, band: 'high', purchases: 5, discounted: 4 },
    };
    const second = renderIn('en', <ContactPredictionsCard predictions={more} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.getByText('Dupatta (bought with Blue Kurta)')).toBeTruthy();
    expect(screen.getByText('Buys mostly on discount: 4 of 5 purchases')).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
    second.unmount();
    renderIn('hi', <ContactPredictionsCard predictions={{ profilingConsent: false, models: { clv: 'fitted' }, clv: null }} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.getByText('कोई पूर्वानुमान नहीं: इस व्यक्ति ने प्रोफ़ाइलिंग की सहमति नहीं दी है।')).toBeTruthy();
  });
});

describe('Lookalikes (M24-03)', () => {
  const metrics = { seed: 48, candidates: 900, size: 200, heldOut: 12, foundInAudience: 9, recall: 0.75, chance: 0.22, lift: 3.4, signals: [{ feature: 'purchases365', direction: 'up' as const }] };
  const one = { id: 'l1', listId: 'list1', name: 'Like our best', seed: { kind: 'top_clv' as const, share: 0.1 }, size: 200, members: 200, metrics, refreshedAt: '2026-12-10T10:00:00Z', createdAt: '2026-12-10T10:00:00Z' };

  it('the tab is only there with segments:edit; it lists lookalikes and opens one with the holdout check and reasons', async () => {
    renderIn('en', <PredictionsHome overview={fitted} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.queryByRole('tab', { name: 'Lookalikes' })).toBeNull();
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/lookalikes')
        ? answer(200, { items: [one], limits: { minSeed: 20, maxSize: 5000 } })
        : answer(200, { ...one, top: [{ id: 'c9', name: 'Kavya Iyer', rank: 1, similarity: 0.82, reasons: [{ feature: 'purchases365', direction: 'up' }] }] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PredictionsHome overview={{ ...fitted, can: { ...fitted.can, lookalikes: true } }} timeZone="Asia/Kolkata" grouping="lakh" initialTab="lookalikes" />);
    expect((await screen.findAllByText('Like our best')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Top 10% of customers by lifetime value').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3.4 times').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]!);
    expect((await screen.findAllByText('Kavya Iyer')).length).toBeGreaterThan(0);
    expect(screen.getByText(/A quarter of the seed \(12 people\) was kept aside: 9 of them \(75%\) landed in the list, where picking at random would get 22%/)).toBeTruthy();
    expect(screen.getAllByText('Purchases in a year: higher').length).toBeGreaterThan(0);
  });

  it('without lifetime value the top-customer choices are off, in Arabic too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { items: [] })));
    const overview = { ...fitted, models: { ...fitted.models, clv: refused as PredictionsOverview["models"]["clv"] }, can: { ...fitted.can, lookalikes: true } };
    renderIn('ar', <PredictionsHome overview={overview} timeZone="Asia/Dubai" grouping="international" initialTab="lookalikes" />);
    expect(await screen.findByText('لا توجد جماهير مشابهة بعد')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'جمهور مشابه جديد' }));
    expect(await screen.findByText(/يحتاج كبار العملاء إلى القيمة الدائمة/)).toBeTruthy();
    const option = screen.getByRole('option', { name: 'أعلى 10٪ من العملاء حسب القيمة الدائمة' }) as HTMLOptionElement;
    expect(option.disabled).toBe(true);
  });
});

describe('Forecast (M24-04)', () => {
  const forecast = {
    currency: 'INR',
    computedAt: '2026-12-11T10:00:00Z',
    months: [{ month: '2026-11', revenue: '120000.00' }],
    thisMonthSoFar: '40000.00',
    outcome: 'fitted',
    refusal: null,
    method: 'holt_winters',
    params: { alpha: 0.3, beta: 0.05, gamma: 0.1, months: 30, spread: '9000.00' },
    forecast: [{ month: '2026-12', value: '130000.00', low: '118000.00', high: '142000.00' }],
    quarters: { this: { quarter: '2026-Q4', actual: '280000.00', rest: '90000.00', total: '370000.00', low: '355000.00', high: '385000.00' }, next: { quarter: '2027-Q1', total: '390000.00', low: '350000.00', high: '430000.00' } },
    holdout: { months: 3, mape: 6.2, naiveMape: 14.5, rows: [{ month: '2026-09', actual: '110000.00', forecast: '104000.00', naive: '98000.00' }] },
  };

  it('shows the quarters with ranges, the method and the holdout against "same as last month"; a campaign refusal in plain words', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/forecast/campaign')
          ? answer(200, { currency: 'INR', channel: 'whatsapp', audience: 1000, segmentName: null, windowDays: 30, outcome: 'refused', refusal: { code: 'too_few_past_sends', have: 1, need: 3 }, revenue: null, low: null, high: null, basis: null })
          : url.includes('/forecast')
            ? answer(200, forecast)
            : answer(200, { items: [] }),
      ),
    );
    renderIn('en', <PredictionsHome overview={{ ...fitted, can: { ...fitted.can, campaignForecast: true } }} timeZone="Asia/Kolkata" grouping="lakh" initialTab="forecast" />);
    expect(await screen.findByText('This quarter (2026-Q4)')).toBeTruthy();
    expect(screen.getByText('Trend and 12-month season (Holt-Winters), from 30 months')).toBeTruthy();
    expect(screen.getByText(/were off by 6.2% on average; "same as last month" was off by 14.5%/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Number of people'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Forecast' }));
    expect(await screen.findByText('Needs at least 3 past sends on this channel (finished 30 days to 13 months ago); there are 1.')).toBeTruthy();
  });

  it('a refused forecast shows no numbers, in Hindi too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { ...forecast, outcome: 'refused', refusal: { code: 'too_little_revenue_history', have: 2, need: 6 }, method: null, params: null, forecast: [], quarters: null, holdout: null })));
    renderIn('hi', <PredictionsHome overview={fitted} timeZone="Asia/Kolkata" grouping="lakh" initialTab="forecast" />);
    expect(await screen.findByText('कम से कम 6 पूरे महीनों का राजस्व चाहिए; अभी 2 हैं।')).toBeTruthy();
    expect(screen.queryByText('यह तिमाही (2026-Q4)')).toBeNull();
  });
});

describe('Best channel (M24-05)', () => {
  it('the tab shows each channel’s rate, the holdout and people per channel; the profile says why', () => {
    const overview: PredictionsOverview = {
      ...fitted,
      models: {
        ...fitted.models,
        best_channel: {
          ...base,
          outcome: 'fitted',
          refusal: null,
          metrics: { people: 300, channels: { email: { sent: 2500, responses: 300, rate: 0.12 }, sms: { sent: 20, responses: 1, rate: 0.05 } }, holdout: { cutoff: '2026-11-11', days: 30, judged: 120, rate: 0.31, baselineRate: 0.12, baseline: 'email' } },
        },
      },
      bestChannel: { people: { email: { people: 180, own: 150 }, whatsapp: { people: 120, own: 110 } } },
    };
    renderIn('en', <PredictionsHome overview={overview} timeZone="Asia/Kolkata" grouping="lakh" initialTab="channel" />);
    expect(screen.getByText('12% (300 of 2,500 messages)')).toBeTruthy();
    expect(screen.getAllByText('Not rated (fewer than 50 messages)').length).toBe(3);
    expect(screen.getByText(/were answered 31% of the time for 120 people; always using Email was answered 12%/)).toBeTruthy();
    expect(screen.getByText('150 from their own answers')).toBeTruthy();
    const predictions: ContactPredictions = { profilingConsent: true, models: { clv: 'refused' }, clv: null, bestChannel: { channel: 'whatsapp', basis: 'person', rates: { whatsapp: { sent: 6, responses: 4, rate: 0.6 }, email: { sent: 6, responses: 0, rate: 0.06 } } } };
    renderIn('ar', <ContactPredictionsCard predictions={predictions} timeZone="Asia/Dubai" grouping="international" />);
    expect(screen.getByText('واتساب')).toBeTruthy();
    expect(screen.getByText('من تجاوبهم الخاص')).toBeTruthy();
    expect(screen.getByText('واتساب: تجاوب مع 4 من 6')).toBeTruthy();
  });
});

describe('Why? (M24-06)', () => {
  it('explains the churn score and lifetime value with signed shares, in English', async () => {
    const why = {
      profilingConsent: true,
      conversion: null,
      churn: { method: 'trained', result: 72, reference: 30, shares: [{ input: 'daysSincePurchase', value: 400, reference: null, amount: 35.5 }, { input: 'clicks90', value: 0, reference: null, amount: 6.5 }] },
      clv: { currency: 'INR', result: '84000.00', reference: '20000.00', shares: [{ input: 'purchases', value: 9, reference: 2, amount: '70000.00' }, { input: 'weeksSinceLast', value: 30, reference: 12, amount: '-6000.00' }] },
      nextPurchase: { result: -12, reference: 20, shares: [{ input: 'daysSinceLast', value: 70, reference: 25, amount: -32 }] },
    };
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, why)));
    const predictions: ContactPredictions = { profilingConsent: true, models: { clv: 'fitted' }, clv: null };
    renderIn('en', <ContactPredictionsCard contactId="c1" predictions={predictions} timeZone="Asia/Kolkata" grouping="international" />);
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));
    expect(await screen.findByText('Risk of leaving 72 (the average person: 30). What moved it:')).toBeTruthy();
    expect(screen.getByText('+35.5 points')).toBeTruthy();
    expect(screen.getByText('Days since the last purchase')).toBeTruthy();
    expect(screen.getByText('Repeat purchases: 9 (typical 2)')).toBeTruthy();
    expect(screen.getByText(/^−INR/)).toBeTruthy();
    expect(screen.getByText('Next purchase about 12 days overdue (the typical repeat buyer: 20). What made the difference:')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('−32 days')).toBeTruthy());
  });

  it('nothing to explain, in Hindi', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { profilingConsent: true, conversion: null, churn: null, clv: null, nextPurchase: null })));
    renderIn('hi', <ContactPredictionsCard contactId="c1" predictions={{ profilingConsent: true, models: {}, clv: null }} timeZone="Asia/Kolkata" grouping="lakh" />);
    fireEvent.click(screen.getByRole('button', { name: 'क्यों?' }));
    expect(await screen.findByText('अभी समझाने को कुछ नहीं है: इस व्यक्ति का कोई स्कोर या मूल्य नहीं है।')).toBeTruthy();
  });
});

describe('Accuracy (M24-07)', () => {
  const row = (over: Partial<AccuracyRow>): AccuracyRow => ({ model: 'clv', name: null, outcome: 'fitted', measure: 'mae', value: null, baseline: null, baselineKind: null, checkedOn: 'holdout', data: null, fittedAt: '2026-12-01T10:00:00Z', refusal: null, ...over });
  const items: AccuracyRow[] = [
    row({ model: 'churn', measure: 'auc', value: 0.74, baseline: 0.5, baselineKind: 'chance', checkedOn: 'training', data: { label: 'outcomes', n: 64 } }),
    row({ model: 'clv', measure: 'mae', value: 0.81, baseline: 1.02, baselineKind: 'past_rate', data: { label: 'customers', n: 200 } }),
    row({ model: 'best_channel', measure: 'hit_rate', value: 0.3, baseline: 0.42, baselineKind: 'company_best', data: { label: 'judged', n: 40 } }),
    row({ model: 'next_purchase', measure: 'hit_rate', outcome: 'refused', refusal: { code: 'too_few_repeat_buyers', have: 4, need: 20 } }),
    row({ model: 'lookalike', name: 'Like our best', measure: 'lift', value: 2.4, baseline: 1, baselineKind: 'chance', data: { label: 'held_out', n: 12 } }),
    row({ model: 'conversion', measure: 'auc', outcome: 'none', checkedOn: null, fittedAt: null }),
  ];

  it('lists each model against its simple guess, says which beat it, and why one refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { items })));
    renderIn('en', <AccuracyTab timeZone="Asia/Kolkata" grouping="international" />);
    expect(await screen.findAllByText('Lifetime value')).toBeTruthy();
    // (The grid renders each row for wide and narrow screens.)
    const better = screen.getAllByText('Better than the simple guess').length;
    const notBetter = screen.getAllByText('Not better than the simple guess').length;
    expect(better).toBe(3 * notBetter);
    expect(screen.getAllByText('0.81').length).toBeGreaterThan(0);
    expect(screen.getAllByText('(checked on training data: too few outcomes to hold any back)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not enough data').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Needs at least 20 customers who bought more than once; there are 4.').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not run yet').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2.4 times chance').length).toBeGreaterThan(0);
  });

  it('in Arabic', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { items })));
    renderIn('ar', <AccuracyTab timeZone="Asia/Dubai" grouping="international" />);
    expect(await screen.findAllByText('القيمة الدائمة للعميل')).toBeTruthy();
    expect(screen.getAllByText('لا توجد بيانات كافية').length).toBeGreaterThan(0);
  });
});
