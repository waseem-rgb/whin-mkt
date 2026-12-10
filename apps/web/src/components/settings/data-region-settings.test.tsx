// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type DataRegionAnswer, DataRegionSettings } from './data-region-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/data-region' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const data: DataRegionAnswer = {
  dataRegion: 'india',
  regions: [
    { id: 'india', available: true },
    { id: 'uae', available: false },
    { id: 'eu', available: false },
    { id: 'us', available: false },
  ],
  outsideRegionAllowed: true,
  providers: [
    { id: 'e1', channel: 'email', brandId: 'b1', brandName: 'Lotus Home', provider: 'mock', role: 'primary', mode: 'mock', location: 'this_server', allowed: true },
    { id: 'w1', channel: 'whatsapp', brandId: 'b1', brandName: 'Lotus Home', provider: 'meta_cloud', role: 'primary', mode: 'live', location: 'us', allowed: true },
  ],
};

describe('Settings → Data region (M19-07)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'Data region', 'Stays on our servers', 'United States', 'UAE (coming soon)'],
    ['ar', 'منطقة البيانات', 'تبقى على خوادمنا', 'الولايات المتحدة', 'الإمارات (قريبًا)'],
    ['hi', 'डेटा क्षेत्र', 'हमारे सर्वर पर ही रहता है', 'संयुक्त अरब अमीरात (जल्द आ रहा है)', 'संयुक्त राज्य अमेरिका'],
  ] as const)('shows the region (others coming) and where each provider handles data (%s)', (locale, title, local, a, b) => {
    renderIn(locale, <DataRegionSettings initial={data} canEdit />);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getAllByText(local).length).toBeGreaterThan(0);
    expect(screen.getAllByText(a).length).toBeGreaterThan(0);
    expect(screen.getAllByText(b).length).toBeGreaterThan(0);
  });

  it('switching outside services off saves and shows the refused provider', async () => {
    const after: DataRegionAnswer = { ...data, outsideRegionAllowed: false, providers: data.providers.map((row) => (row.location === 'us' ? { ...row, allowed: false } : row)) };
    fetchMock.mockResolvedValueOnce(answer(200, after));
    renderIn('en', <DataRegionSettings initial={data} canEdit />);
    fireEvent.click(screen.getByLabelText('Allow services outside our data region'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/v1/company/data-region');
    expect(JSON.parse(String(init.body))).toEqual({ dataRegion: 'india', outsideRegionAllowed: false });
    expect((await screen.findAllByText('Refused')).length).toBeGreaterThan(0);
  });

  it('others see it read only: no Save', () => {
    renderIn('en', <DataRegionSettings initial={data} canEdit={false} />);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByLabelText('Allow services outside our data region')).toBeDisabled();
  });
});
