// @vitest-environment jsdom
// M27-05: the holdout cards — on/off and share (company:edit only), the share's error shown, and each
// period's people, buyers, rates, "not enough data yet" or the proven difference — in EN / AR / HI.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { HoldoutPeriod, HoldoutsPage } from '@/lib/experiments';
import { WhinUiProviders } from '../whin-ui-providers';
import { HoldoutsPanel } from './holdouts-panel';

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const few: HoldoutPeriod = {
  id: 'p2',
  share: 10,
  startedAt: '2026-12-01T00:00:00Z',
  endedAt: null,
  holdout: { people: 40, buyers: 2, revenue: 2000, rate: 0.05, revenuePerPerson: 50 },
  rest: { people: 360, buyers: 30, revenue: 36000, rate: 0.0833, revenuePerPerson: 100 },
  difference: null,
  lift: null,
  enough: false,
  missing: { holdoutPeople: 60, restPeople: 0, holdoutBuyers: 8, restBuyers: 0 },
  verdict: 'not_enough',
};
const proven: HoldoutPeriod = {
  ...few,
  id: 'p1',
  share: 5,
  startedAt: '2026-10-01T00:00:00Z',
  endedAt: '2026-12-01T00:00:00Z',
  holdout: { people: 1000, buyers: 50, revenue: 50000, rate: 0.05, revenuePerPerson: 50 },
  rest: { people: 19000, buyers: 1520, revenue: 1900000, rate: 0.08, revenuePerPerson: 100 },
  difference: { diff: 0.03, low: 0.016, high: 0.044 },
  lift: 0.6,
  enough: true,
  missing: null,
  verdict: 'proven',
};
const page = (edit: boolean): HoldoutsPage => ({
  items: [
    { scope: 'company', brandId: null, brandName: null, enabled: true, share: 10, since: '2026-12-01T00:00:00Z', updatedBy: 'Asha', updatedAt: '2026-12-01T00:00:00Z', periods: [few, proven] },
    { scope: 'brand', brandId: 'b1', brandName: 'Lotus Home', enabled: false, share: 5, since: null, updatedBy: null, updatedAt: null, periods: [] },
  ],
  currency: 'INR',
  can: { edit },
  limits: { min: 1, max: 20, default: 5 },
});

let fetchMock: ReturnType<typeof vi.fn>;
let canEdit = true;
beforeEach(() => {
  canEdit = true;
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith('/v1/experiments/holdouts') && (!init?.method || init.method === 'GET')) return answer(200, page(canEdit));
    if (path.endsWith('/v1/experiments/holdouts/company') && init?.method === 'PUT') {
      return answer(400, { error: { code: 'validation_failed', message: 'Some fields need attention.', fields: [{ field: 'share', code: 'holdout_share_invalid', message: 'Choose a share from 1 to 20 %, in steps of 0.1.' }] } });
    }
    return answer(404, { error: { code: 'not_found', message: 'Not found', fields: [] } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('M27-05 holdout groups', () => {
  it.each(['en', 'ar', 'hi'] as const)('shows each holdout and its periods (%s)', async (locale) => {
    renderIn(locale, <HoldoutsPanel />);
    const m = MESSAGES[locale] as Record<string, string>;
    expect(await screen.findByRole('heading', { name: m['experiments.holdouts.company'] })).toBeTruthy();
    expect(screen.getAllByText(m['experiments.holdouts.chip.notEnough']!).length).toBeGreaterThan(0);
    expect(screen.getAllByText(m['experiments.holdouts.chip.proven']!).length).toBeGreaterThan(0);
    expect(screen.getAllByText(m['experiments.holdouts.noPeriods']!).length).toBe(1);
  });

  it('the share is checked by the API and its error shown; a viewer sees no controls', async () => {
    const view = renderIn('en', <HoldoutsPanel />);
    expect(await screen.findByText(/still missing up to 60 people and 8 buyers/)).toBeTruthy();
    expect(screen.getByText(/Difference in purchase rate \+3\.0% \(95% range \+1\.6% to \+4\.4%\); lift \+60\.0%/)).toBeTruthy();
    const share = screen.getAllByLabelText(/Share of people/)[0]! as HTMLInputElement;
    fireEvent.change(share, { target: { value: '25' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]!);
    expect(await screen.findByText('Choose a share from 1 to 20 %, in steps of 0.1.')).toBeTruthy();
    const put = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')!;
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ enabled: true, share: '25' });
    view.unmount();
    canEdit = false;
    renderIn('en', <HoldoutsPanel />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Company-wide holdout' })).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
