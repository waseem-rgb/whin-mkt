// @vitest-environment jsdom
// M08-06 / M08-08 screens: Settings › Ad lead forms (connections with their health, the secret shown
// once, read-only for people who may not change settings, missed-call numbers with masked callers),
// one connection's health page and field mapping with its preview, and a lead's ad attribution, in
// English and Arabic.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { AdConnection, AdConnectionDetail, MissedCallNumber } from '@/lib/ad-leads';
import { WhinUiProviders } from '../whin-ui-providers';
import { AdConnectionView } from './ad-connection';
import { AdLeadsSettings } from './ad-leads';
import { AdCard } from './lead-bits';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => '/settings/ad-leads' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** A message by key (every key used here exists: catalogue.test.ts checks the files). */
const en = (key: string): string => (MESSAGES.en as Record<string, string>)[key] ?? key;
const ar = (key: string): string => (MESSAGES.ar as Record<string, string>)[key] ?? key;

const connection: AdConnection = {
  id: 'c0f90000-0000-4000-8000-300000000001',
  brand: { id: 'b1', name: 'Lotus Home' },
  platform: 'meta',
  name: 'Lotus Home Facebook page',
  mode: 'mock',
  status: 'active',
  accountRef: '100000000000001',
  secretLast4: 'only',
  hasVerifyToken: true,
  mapping: { name: 'full_name', email: 'email' },
  consentMap: { consent_email: ['email'] },
  campaign: null,
  received: 2,
  lastLeadAt: '2026-12-03T08:00:00Z',
  lastError: { code: 'webhook_signature_invalid', at: '2026-12-03T09:00:00Z' },
  lastPolledAt: null,
  health: 'error',
  url: 'http://localhost:4220/v1/public/ad-leads/c0f90000-0000-4000-8000-300000000001',
  createdBy: 'Owner',
  createdAt: '2026-11-20T08:00:00Z',
};
const number: MissedCallNumber = {
  id: 'n1',
  brand: { id: 'b1', name: 'Lotus Home' },
  name: 'Lotus Home showroom line',
  number: '+918000000123',
  provider: 'mock',
  status: 'active',
  basis: 'service_reply_only',
  callback: 'sms',
  secretLast4: 'only',
  received: 1,
  lastCallAt: '2026-12-03T06:00:00Z',
  url: 'http://localhost:4220/v1/public/missed-calls/n1',
  calls: [{ id: 'call1', from: '+91•••••••044', leadId: 'l1', outcome: 'created', callback: 'skipped', at: '2026-12-03T06:00:00Z' }],
};
const detail: AdConnectionDetail = {
  ...connection,
  errors24h: 1,
  canEdit: true,
  canTest: true,
  log: [
    { id: 'g1', kind: 'error', via: 'webhook', platformLeadId: null, leadId: null, outcome: 'webhook_signature_invalid', ad: null, consents: 0, at: '2026-12-03T09:00:00Z' },
    { id: 'g2', kind: 'lead', via: 'webhook', platformLeadId: 'seed-meta-lead-0001', leadId: 'l2', outcome: 'created', ad: null, consents: 1, at: '2026-12-03T08:00:00Z' },
  ],
  preview: {
    platformFields: [
      { name: 'full_name', example: 'Sample Lead a1b2c3' },
      { name: 'email', example: 'ad.lead.a1b2c3@example.in' },
      { name: 'phone_number', example: '+919876512345' },
    ],
    mapped: { name: 'Sample Lead a1b2c3', email: 'ad.lead.a1b2c3@example.in' },
    consents: [{ key: 'consent_email', text: 'Yes, Lotus Home may email me offers and updates.', ticked: true, purposes: ['email'], recorded: true }],
    ad: {},
  },
};

describe('Settings › Ad lead forms (M08-06, M08-08)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('lists connections with health in words, the last error, and missed-call numbers with masked callers', () => {
    renderIn('en', <AdLeadsSettings connections={[connection]} numbers={[number]} brands={[{ id: 'b1', name: 'Lotus Home' }]} canEdit={false} canTest={false} timeZone="Asia/Kolkata" />);
    expect(screen.getByRole('heading', { name: en('adleads.title') })).toBeTruthy();
    expect(screen.getByText(en('adleads.health.error'))).toBeTruthy();
    expect(screen.getByText(en('adleads.code.webhook-signature-invalid'))).toBeTruthy();
    expect(screen.getByText('+91•••••••044')).toBeTruthy();
    expect(screen.getByText(en('adleads.code.reply-skipped'))).toBeTruthy();
    // Read only: no add buttons, the settings are disabled.
    expect(screen.queryByRole('button', { name: en('adleads.add') })).toBeNull();
    expect(screen.queryByRole('button', { name: en('adleads.addNumber') })).toBeNull();
    expect((screen.getByLabelText(en('adleads.callbackLabel')) as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText(en('adleads.readOnly'))).toBeTruthy();
  });

  it('connecting Meta (mock) posts the choice and shows the address, secret and verify token once', async () => {
    const fetchMock = vi.fn(async () => answer(201, { ...connection, id: 'new', name: 'New page', health: 'waiting', secret: 'abc123secret', verifyToken: 'vt_token' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AdLeadsSettings connections={[]} numbers={[]} brands={[{ id: 'b1', name: 'Lotus Home' }]} canEdit canTest timeZone="UTC" />);
    fireEvent.click(screen.getByRole('button', { name: en('adleads.add') }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(new RegExp(`^${en('adleads.name')}`)), { target: { value: 'New page' } });
    fireEvent.click(within(dialog).getByRole('button', { name: en('adleads.connect') }));
    await screen.findByDisplayValue('abc123secret');
    expect(screen.getByDisplayValue('vt_token')).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/ad-leads/connections');
    expect(JSON.parse(String(init.body))).toEqual({ brandId: 'b1', platform: 'meta', name: 'New page', mode: 'mock' });
  });

  it('a live connection asks for the platform secret', async () => {
    renderIn('en', <AdLeadsSettings connections={[]} numbers={[]} brands={[{ id: 'b1', name: 'Lotus Home' }]} canEdit canTest timeZone="UTC" />);
    fireEvent.click(screen.getByRole('button', { name: en('adleads.add') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(new RegExp(en('adleads.secretLabel.meta')))).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(en('adleads.modeLabel')), { target: { value: 'live' } });
    expect(within(dialog).getByLabelText(new RegExp(en('adleads.secretLabel.meta')))).toBeTruthy();
  });

  it('in Arabic, the page and its words are translated', () => {
    renderIn('ar', <AdLeadsSettings connections={[connection]} numbers={[number]} brands={[{ id: 'b1', name: 'Lotus Home' }]} canEdit canTest timeZone="Asia/Dubai" />);
    expect(screen.getByRole('heading', { name: ar('adleads.title') })).toBeTruthy();
    expect(screen.getByText(ar('adleads.health.error'))).toBeTruthy();
    expect(screen.getByRole('button', { name: ar('adleads.testCall') })).toBeTruthy();
  });
});

describe('one connection: health and mapping (M08-06)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('shows the health facts and the log; Send test lead calls the API and reloads', async () => {
    const fetchMock = vi.fn(async (url: string) => (url.endsWith('/test') ? answer(200, { received: 1, created: 1, updated: 0, repeat: 0, held: 0, errors: 0 }) : answer(200, { ...detail, received: 3 })));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AdConnectionView connection={detail} preview={detail.preview} timeZone="UTC" />);
    expect(screen.getByText(en('adleads.errors24h'))).toBeTruthy();
    expect(screen.getByText('seed-meta-lead-0001')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en('adleads.sendTest') }));
    await screen.findByText(en('adleads.testDone'));
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(`/api/v1/ad-leads/connections/${detail.id}/test`);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('maps a field, previews and saves the mapping with the consent questions', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
      url.endsWith('/preview') ? answer(200, { ...detail.preview, mapped: { ...detail.preview!.mapped, phone: '+919876512345' } }) : answer(200, { ...detail, mapping: JSON.parse(String(init?.body)).mapping }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AdConnectionView connection={detail} preview={detail.preview} timeZone="UTC" />);
    fireEvent.change(screen.getByLabelText(en('adleads.field.phone')), { target: { value: 'phone_number' } });
    fireEvent.click(screen.getByRole('button', { name: en('adleads.preview') }));
    await screen.findByText('+919876512345');
    expect(screen.getByText(en('adleads.consentRecorded'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en('adleads.saveMapping') }));
    await screen.findByText(en('adleads.saved'));
    const body = JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(body).toEqual({ mapping: { name: 'full_name', email: 'email', phone: 'phone_number' }, consentMap: { consent_email: ['email'] } });
  });

  it("a lead's ad card names the platform, campaign, ad set, ad and form", () => {
    renderIn('en', <AdCard ad={{ platform: 'meta', campaignName: 'Diwali offer', campaignId: '120', adsetId: '121', adId: '122', formName: 'Home makeover', formId: '880' }} />);
    expect(screen.getByText(en('adleads.platform.meta'))).toBeTruthy();
    expect(screen.getByText('Diwali offer (120)')).toBeTruthy();
    expect(screen.getByText('Home makeover (880)')).toBeTruthy();
    renderIn('en', <AdCard ad={{ platform: 'meta', kind: 'click_to_whatsapp', headline: 'Sofa sale', adId: '222' }} />);
    expect(screen.getByText(en('adleads.platform.ctwa'))).toBeTruthy();
    expect(screen.getByText('Sofa sale')).toBeTruthy();
  });
});
