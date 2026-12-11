// @vitest-environment jsdom
// M26 Personalise: content blocks (list, a new block with a version and the default, the preview
// for a person and why) in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Block, PersonalOptions } from '@/lib/personal';
import { WhinUiProviders } from '../whin-ui-providers';
import { PersonalHome } from './personal-home';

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

afterEach(() => vi.unstubAllGlobals());

describe('Personalise › Content blocks (M26-01)', () => {
  it('lists blocks with their email variable, versions and control group; previews a person with why', async () => {
    const fetchMock = vi.fn(async () => answer(200, { version: { id: 'v1', name: 'Top customers', rule: { kind: 'clv_band', value: 'top' } }, arm: 'personal', reason: { code: 'rule_fits', rule: { kind: 'clv_band', value: 'top' } }, language: 'en', text: { title: 'For you', text: 'Thanks', button: null, url: null, imageUrl: null }, person: { profiling: true, clvBand: 'top', discountBand: null, favourite: null, bestChannel: null, nextPurchase: null, language: 'en' } }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PersonalHome data={{ options, blocks: [block] }} />);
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
    renderIn('en', <PersonalHome data={{ options, blocks: [] }} />);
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
    renderIn('ar', <PersonalHome data={{ options, blocks: [block] }} />);
    expect(screen.getAllByText('كتل المحتوى').length).toBeGreaterThan(0);
    expect(screen.getAllByText('مباشر').length).toBeGreaterThan(0);
  });
});
