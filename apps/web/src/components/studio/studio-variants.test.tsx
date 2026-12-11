// @vitest-environment jsdom
// M23-06: the Channel variants tab — make variants from a master message, then the set lists every
// channel with its template status, the facts warnings and why a channel was not drafted (English
// and Arabic).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { StudioOverview, VariantSet } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { VariantsTab } from './variants-tab';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const overview: StudioOverview = { brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' }], kinds: ['ad_copy'], languages: ['en', 'ar', 'hi'], callsToAction: [], limits: {}, can: { view: true, write: true, edit: true } };
const set: VariantSet = {
  id: 's1',
  brandId: 'b1',
  brandName: 'Lotus Home',
  name: 'Linen week',
  language: 'en',
  pieceId: null,
  master: '20% off with code LINEN20 this week.',
  truncated: false,
  facts: ['20', 'LINEN20'],
  channels: [
    { channel: 'email', status: 'created', warnings: 0 },
    { channel: 'sms', status: 'created', warnings: 1 },
    { channel: 'push', status: 'failed', warnings: 0 },
  ],
  items: [
    { channel: 'email', status: 'created', templateId: 't1', runId: 'r1', warnings: [], fixes: ['unsubscribe_added'], template: { id: 't1', name: 'Linen week · email', status: 'draft', version: 1, archived: false } },
    { channel: 'sms', status: 'created', templateId: 't2', runId: 'r2', warnings: [{ code: 'fact_dropped', fact: 'LINEN20' }], fixes: [], template: { id: 't2', name: 'Linen week · sms', status: 'awaiting_approval', version: 1, archived: false } },
    { channel: 'push', status: 'failed', runId: null, reasons: [{ code: 'ai_rate_limited', message: 'You have reached the limit for now.' }] },
  ],
  createdBy: 'Asha',
  createdAt: '2026-12-10T10:00:00Z',
};

afterEach(() => vi.unstubAllGlobals());

describe('Content Studio channel variants (M23-06)', () => {
  it('makes variants from a master message and shows every channel', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, set));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <VariantsTab overview={overview} items={[]} pieces={[]} timeZone="UTC" />);
    expect(screen.getByText('No variant sets yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Make variants' }));
    fireEvent.change(screen.getByLabelText('Master message'), { target: { value: '20% off with code LINEN20 this week.' } });
    fireEvent.click(screen.getByLabelText('Push'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Make variants' }).at(-1)!);
    await waitFor(() => expect(screen.getByText('"LINEN20" from the master is missing or changed here. Check the offer.')).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({ language: 'en', channels: ['email', 'whatsapp', 'sms', 'push'], brandId: 'b1', master: '20% off with code LINEN20 this week.' });
    expect(screen.getByText('You have reached the limit for now.')).toBeTruthy();
    expect(screen.getAllByText('Not drafted').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: 'Open template' }).map((link) => link.getAttribute('href'))).toEqual(['/content/templates/t1', '/content/templates/t2']);
  });

  it('lists sets with a chip per channel (Arabic)', () => {
    renderIn('ar', <VariantsTab overview={overview} items={[set]} pieces={[]} timeZone="UTC" />);
    expect(screen.getAllByText('Linen week').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'إنشاء النسخ' }).length).toBeGreaterThan(0);
  });
});
