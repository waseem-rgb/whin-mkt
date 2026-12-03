// @vitest-environment jsdom
// M08-02 / M08-03 screens: the block editor (add, move, remove; read-only for the Viewer; Arabic
// typed right to left; problems shown on their block), the Landing pages list, and the domain records
// with copy buttons.
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { type DomainView, PAGE_BLOCK_TYPES, type PageBlock, type PageSummary, type PagesOptions } from '@/lib/pages';
import { WhinUiProviders } from '../whin-ui-providers';
import { BlockEditor } from './block-editor';
import { DomainsPanel } from './domains-panel';
import { PagesHome } from './pages-home';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/pages' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const blocks: PageBlock[] = [
  { id: 'hero', type: 'hero', heading: 'Diwali gifts', text: '', buttonLabel: '', buttonUrl: '', assetId: null, alt: '', layout: 'centered' },
  { id: 'text-1', type: 'text', style: 'body', text: 'Hello', align: 'start' },
  { id: 'footer', type: 'footer', showNotice: true },
];

describe('block editor (M08-02)', () => {
  it('adds a block before the footer, moves and removes blocks', () => {
    const onChange = vi.fn();
    renderIn('en', <BlockEditor blocks={blocks} onChange={onChange} types={PAGE_BLOCK_TYPES} language="en" readOnly={false} forms={[]} images={[]} problems={{}} prefix="document." />);
    fireEvent.click(within(screen.getByRole('group', { name: 'Add a block' })).getByRole('button', { name: 'Countdown' }));
    const added = onChange.mock.calls.at(-1)![0] as PageBlock[];
    expect(added.map((block) => block.type)).toEqual(['hero', 'text', 'countdown', 'footer']);
    fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0]!);
    expect((onChange.mock.calls.at(-1)![0] as PageBlock[]).map((block) => block.id)).toEqual(['text-1', 'hero', 'footer']);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove block' })[1]!);
    expect((onChange.mock.calls.at(-1)![0] as PageBlock[]).map((block) => block.id)).toEqual(['hero', 'footer']);
    expect(screen.getByText(/The footer comes from the brand kit/)).toBeTruthy();
  });

  it('read only for the Viewer; Arabic is typed right to left; a problem shows on its field', () => {
    const { container } = renderIn(
      'ar',
      <BlockEditor blocks={blocks} onChange={vi.fn()} types={PAGE_BLOCK_TYPES} language="ar" readOnly forms={[]} images={[]} problems={{ 'document.blocks.0.heading': 'مطلوب' }} prefix="document." />,
    );
    expect(screen.queryByRole('group', { name: 'إضافة كتلة' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'إزالة الكتلة' })).toBeNull();
    expect(container.querySelector('.pages-block-body')!.getAttribute('dir')).toBe('rtl');
    expect(screen.getByText('مطلوب')).toBeTruthy();
  });
});

const options: PagesOptions = {
  brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en', siteKey: 'st_lotushome_site_0001', siteSlug: 'lotus-home' }],
  forms: [],
  templates: ['blank', 'offer', 'lead_magnet', 'event', 'launch'],
  languages: ['en', 'hi'],
  country: 'IN',
  origin: 'http://localhost:3220',
};
const page: PageSummary = {
  id: 'p1',
  name: 'Diwali gift guide',
  slug: 'diwali-gift-guide',
  language: 'en',
  brand: { id: 'b1', name: 'Lotus Home' },
  status: 'published',
  liveVersion: 2,
  latestVersion: 2,
  draftChanged: false,
  url: 'http://localhost:3220/p/lotus-home/diwali-gift-guide',
  views: 200,
  conversions: 18,
  updatedAt: '2026-12-01T10:00:00.000Z',
};

describe('Landing pages list (M08-02)', () => {
  it('lists pages with views, answers and conversion; New page only for editors', () => {
    renderIn('en', <PagesHome pages={[page]} popups={[]} domains={{ items: [], cnameTarget: 'pages.whin-mkt.example' }} options={options} canEdit={false} timeZone="Asia/Kolkata" />);
    expect(screen.getAllByText('Diwali gift guide').length).toBeGreaterThan(0);
    expect(screen.getAllByText('9.0%').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'New page' })).toBeNull();
  });

  it('the Site script tab gives the one line for each brand', () => {
    renderIn('en', <PagesHome tab="script" pages={[page]} popups={[]} domains={{ items: [], cnameTarget: 'pages.whin-mkt.example' }} options={options} canEdit timeZone="Asia/Kolkata" />);
    expect((screen.getByLabelText('Lotus Home') as HTMLInputElement).value).toBe('<script src="http://localhost:3220/t/st_lotushome_site_0001.js" async></script>');
    expect(screen.getByRole('button', { name: 'New page' })).toBeTruthy();
  });
});

describe('custom domains (M08-02)', () => {
  it('shows both records to copy, the status, and Check now / test DNS for editors', () => {
    const domain: DomainView = {
      id: 'd1',
      domain: 'offers.lotus-home.example',
      brand: { id: 'b1', name: 'Lotus Home' },
      homePage: null,
      status: 'pending',
      records: [
        { type: 'CNAME', name: 'offers.lotus-home.example', value: 'pages.whin-mkt.example', status: 'missing', found: [] },
        { type: 'TXT', name: '_whin-verify.offers.lotus-home.example', value: 'whin-site-verify:abc', status: 'missing', found: [] },
      ],
      ssl: { status: 'none', issuer: null, reason: null, expiresAt: null },
      lastCheckedAt: null,
      verifiedAt: null,
      url: 'https://offers.lotus-home.example/',
      mockDns: true,
    };
    renderIn('en', <DomainsPanel initial={{ items: [domain], cnameTarget: 'pages.whin-mkt.example' }} pages={[page]} brands={options.brands} canEdit timeZone="Asia/Kolkata" />);
    expect(screen.getByText('Waiting for records')).toBeTruthy();
    expect(screen.getByText('No certificate')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Copy' })).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Check now' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to test DNS' })).toBeTruthy();
  });
});
