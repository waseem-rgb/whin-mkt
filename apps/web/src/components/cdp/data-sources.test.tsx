// @vitest-environment jsdom
// M21-01 Settings → Data sources: add a source (its key shown once, with where to send events);
// read-only people see no Add button; Hindi words.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type DataSource, DataSources } from './data-sources';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/data-sources' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const source: DataSource = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Shop backend',
  platform: 'server',
  publicKey: false,
  brand: null,
  prefix: 'whcdp_Ab12',
  allowedOrigins: [],
  status: 'active',
  createdAt: '2026-12-01T08:00:00.000Z',
  createdBy: 'Priya',
  lastEventAt: null,
  revokedAt: null,
  revokedBy: null,
  today: { received: 10, kept: 7, counted: 2, duplicates: 0, refused: { invalid: 1 } },
};
const limits = { batchEvents: 100, bodyBytes: 512000, keyPerMinute: 1200 };
const PLACEHOLDER = `whcdp_${'x'.repeat(43)}`;
const endpoint = 'http://localhost:4200/v1/public/cdp/batch';
const browser = { sdkUrl: 'http://localhost:3200/sdk/whin-cdp.js', endpoint: 'http://localhost:3200/api/v1/public/cdp/batch' };

describe('Settings → Data sources (M21-01)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('adds a website source with its allowed sites and shows the key once', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(answer(201, { key: PLACEHOLDER, item: { ...source, id: '22222222-2222-4222-8222-222222222222', name: 'Website', platform: 'javascript', publicKey: true } }));
    renderIn('en', <DataSources initial={{ items: [source], can: { manage: true }, limits }} brands={[{ id: 'b1', name: 'Lotus Home' }]} timeZone="Asia/Kolkata" endpoint={endpoint} browser={browser} />);
    expect(screen.getAllByText('Shop backend').length).toBeGreaterThan(0);
    expect(screen.getAllByText('7 of 10').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add a source' })[0]!);
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Website' } });
    fireEvent.change(screen.getByLabelText(/^Platform/), { target: { value: 'javascript' } });
    fireEvent.change(screen.getByLabelText(/^Allowed websites/), { target: { value: 'https://shop.example\nhttps://www.shop.example' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add a source' }).at(-1)!);
    await waitFor(() => expect(screen.getByText(PLACEHOLDER)).toBeTruthy());
    // M21-02: the website snippet loads the SDK from the web app and sends through its /api address.
    expect(screen.getByText(/createBrowserClient/).textContent).toContain(`writeKey: '${PLACEHOLDER}', endpoint: '${browser.endpoint}'`);
    expect(screen.getAllByText(browser.endpoint).length).toBeGreaterThan(0);
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
    expect(body).toEqual({ name: 'Website', platform: 'javascript', allowedOrigins: ['https://shop.example', 'https://www.shop.example'] });
  });

  it('read-only: no Add button; Hindi words', () => {
    renderIn('hi', <DataSources initial={{ items: [source], can: { manage: false }, limits }} brands={[]} timeZone="Asia/Kolkata" endpoint={endpoint} browser={browser} />);
    expect(screen.queryByRole('button', { name: 'स्रोत जोड़ें' })).toBeNull();
    expect(screen.getAllByText('डेटा स्रोत (इवेंट API)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('सक्रिय').length).toBeGreaterThan(0);
  });
});
