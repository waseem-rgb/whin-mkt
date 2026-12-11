// @vitest-environment jsdom
// M21-06: real-time segments in the builder — the minute window, page path and event name /
// property fields, the Real-time chip and card (members now, joins / leaves, latency), EN / AR / HI.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { RealtimeStats, Segment } from '@/lib/segments';
import { WhinUiProviders } from '../whin-ui-providers';
import { type BuilderContext, SegmentBuilder } from './segment-builder';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/audience/segments' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const context: BuilderContext = { fields: [], brands: [], owners: [], references: [] };
const segment: Segment = {
  id: 's1',
  kind: 'segment',
  name: 'Pricing now',
  description: null,
  brandId: null,
  rules: { version: 1, root: { op: 'and', rules: [{ type: 'event', event: 'page_view', did: true, lastMinutes: 10, pathStartsWith: '/pricing' }] } },
  marketableFor: ['email'],
  includeNonConsented: false,
  status: 'active',
  memberCount: 3,
  excludedCount: 0,
  refreshedAt: null,
  sample: false,
  realtime: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};
const stats: RealtimeStats = { members: 3, joinedLastHour: 12, leftLastHour: 9, latency: { p50: 1200, p95: 3400, joins: 12 }, checkedAt: '2026-12-11T10:00:00.000Z' };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/v1/segments/preview')) return answer(200, { matched: 3, count: 3, excluded: 0, marketableFor: ['email'], includeNonConsented: false, sample: [], tookMs: 5 });
    if (init?.method === 'PATCH') return answer(200, { ...segment, ...JSON.parse(String(init.body ?? '{}')) });
    return answer(404, {});
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const builder = (overrides: Partial<Parameters<typeof SegmentBuilder>[0]> = {}) => (
  <SegmentBuilder segment={segment} context={context} canEdit canIncludeNonConsented={false} canViewContacts brandRequired={false} grouping="international" realtime={stats} {...overrides} />
);

describe('Real-time segments (M21-06)', () => {
  it('shows the Real-time chip and card, and edits the minute window and page path', async () => {
    renderIn('en', builder());
    expect(screen.getAllByText('Real-time').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Members now')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('1.2 s')).toBeTruthy();
    expect(screen.getByText('3.4 s')).toBeTruthy();
    expect((screen.getByLabelText(/In the last minutes/) as HTMLInputElement).value).toBe('10');
    expect((screen.getByLabelText(/In the last \(days\)/) as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Page path starts with/), { target: { value: 'plans' } });
    fireEvent.change(screen.getByLabelText(/In the last minutes/), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/segments/s1'), expect.objectContaining({ method: 'PATCH' })));
    const sent = JSON.parse(String(fetchMock.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === 'PATCH')![1].body));
    expect(sent.rules.root.rules[0]).toMatchObject({ lastMinutes: 1440, pathStartsWith: '/plans' });
  });

  it('a site event takes a name and a property; an ordinary segment has no card (Arabic, Hindi)', () => {
    const siteEvent: Segment = { ...segment, realtime: false, rules: { version: 1, root: { op: 'and', rules: [{ type: 'event', event: 'site_event', did: true, name: 'trial_started', property: { key: 'plan', value: 'pro' } }] } } };
    const { unmount } = renderIn('ar', builder({ segment: siteEvent, realtime: null }));
    expect(screen.queryByText('الأعضاء الآن')).toBeNull();
    expect((screen.getByLabelText(/اسم الحدث/) as HTMLInputElement).value).toBe('trial_started');
    expect((screen.getByLabelText(/^قيمة الخاصية/) as HTMLInputElement).value).toBe('pro');
    unmount();
    renderIn('hi', builder());
    expect(screen.getByText('अभी के सदस्य')).toBeTruthy();
    expect(screen.getByText('1.2 सेकंड')).toBeTruthy();
  });
});
