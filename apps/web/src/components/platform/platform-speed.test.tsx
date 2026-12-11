// @vitest-environment jsdom
// M21-08: Platform admin › Background work shows the last load-test run's numbers (CDP first), in EN / AR / HI.
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { PlatformBackground, type SpeedRun } from './platform-background';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/platform/background' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const runs: SpeedRun[] = [
  { kind: 'core', ranAt: '2026-12-11T05:00:00.000Z', machine: 'Apple M4 Pro × 14 · 24 GB · darwin', results: [{ code: 'decision', value: 3.1, unit: 'ms', target: 100, pass: true }] },
  {
    kind: 'cdp',
    ranAt: '2026-12-11T06:00:00.000Z',
    machine: 'Apple M4 Pro × 14 · 24 GB · darwin',
    results: [
      { code: 'cdp_lookup', value: 2.4, unit: 'ms', target: 50, size: 100000, pass: true },
      { code: 'cdp_realtime', value: 1180, unit: 'ms', target: 5000, size: 500, pass: true },
      { code: 'cdp_batch', value: 17.5, unit: 'min', target: 15, size: 200000, pass: false },
    ],
  },
  // M20-13: the send path through the Send Governor.
  {
    kind: 'channels',
    ranAt: '2026-12-11T07:00:00.000Z',
    machine: 'Apple M4 Pro × 14 · 24 GB · darwin',
    results: [
      { code: 'channels_messages', value: 1500000, unit: 'per_hour', target: 1000000, size: 100000, pass: true },
      { code: 'governor_decision', value: 12.5, unit: 'ms', target: 100, size: 1000, pass: true },
      { code: 'governor_correct', value: 0, unit: 'count', target: 0, size: 100000, pass: true },
    ],
  },
];

describe('Speed tests on Background work (M21-08)', () => {
  it('shows each measure against its target, CDP first', () => {
    renderIn('en', <PlatformBackground items={[]} subscribers={[]} speedRuns={runs} />);
    const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(headings.indexOf('Customer data platform')).toBeLessThan(headings.indexOf('Sending, profiles and decisions'));
    expect(screen.getAllByText('Profile lookup by any identifier (95th percentile)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2.4 ms').length).toBeGreaterThan(0);
    expect(screen.getAllByText('17.5 min').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Fail').length).toBeGreaterThan(0);
    expect(screen.getAllByText('100,000').length).toBeGreaterThan(0);
  });

  it('shows the send path through the Send Governor (M20-13): messages an hour, decision time and the correctness count', () => {
    renderIn('en', <PlatformBackground items={[]} subscribers={[]} speedRuns={runs} />);
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toContain('Sending through the Send Governor');
    expect(screen.getAllByText('1,500,000 an hour').length).toBeGreaterThan(0);
    expect(screen.getAllByText('12.5 ms').length).toBeGreaterThan(0);
    expect(screen.getAllByText('People over the cap or sent a duplicate (must be 0)').length).toBeGreaterThan(0);
  });

  it('says when no run exists (Hindi, Arabic)', () => {
    const { unmount } = renderIn('hi', <PlatformBackground items={[]} subscribers={[]} speedRuns={[]} />);
    expect(screen.getByText('इस साइट पर अभी तक कोई लोड टेस्ट नहीं चलाया गया।')).toBeTruthy();
    unmount();
    renderIn('ar', <PlatformBackground items={[]} subscribers={[]} speedRuns={runs} />);
    expect(screen.getAllByText('منصة بيانات العملاء').length).toBeGreaterThan(0);
    expect(within(document.body).getAllByText('ناجح').length).toBeGreaterThan(0);
  });
});
