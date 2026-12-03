// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { WhatsAppAtMeta } from '@/lib/templates';
import { WhinUiProviders } from '../whin-ui-providers';
import { WhatsAppCategoryField, WhatsAppMetaCard } from './whatsapp-meta';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/templates/t1' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const meta = (change: Partial<WhatsAppAtMeta> = {}): WhatsAppAtMeta => ({
  category: 'marketing',
  categoryLocked: true,
  language: 'en',
  approvedVersion: 2,
  number: { id: 'n1', displayPhone: '+912255550100', displayName: 'Lotus Home', wabaId: '102290129340398', mode: 'mock' },
  suggestedName: 'winter_sale',
  samples: [{ variable: 'offer_code', value: 'FEST20' }],
  hasOptOutButton: true,
  needsOptOutButton: false,
  submissions: [],
  can: { submit: true, sync: false, suggestCategory: false, simulate: true },
  ...change,
});

describe('a WhatsApp template at Meta (M07-02)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('submits the approved version with a sample for every variable, then shows Meta’s status and reason', async () => {
    const submitted = meta({
      can: { submit: false, sync: true, suggestCategory: false, simulate: true },
      submissions: [{ id: 's1', version: 2, mode: 'mock', wabaId: '1', metaName: 'winter_sale', language: 'en', category: 'marketing', metaCategory: null, metaTemplateId: 'mock-tpl-1', hasOptOutButton: true, status: 'rejected', reason: 'INVALID_FORMAT', statusChangedAt: '2026-12-01T08:00:00.000Z', lastSyncedAt: null, submittedBy: 'Priya', submittedAt: '2026-12-01T08:00:00.000Z', sample: false }],
    });
    fetchMock.mockImplementation(async (url: string) => (String(url).endsWith('/whatsapp/submit') ? answer(200, submitted) : answer(200, meta())));
    renderIn('en', <WhatsAppMetaCard templateId="t1" timeZone="Asia/Kolkata" dirty={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Submit to Meta' }));
    fireEvent.change(screen.getByLabelText(/Example for/), { target: { value: 'DIWALI10' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Submit to Meta' }).at(-1)!);
    expect(await screen.findByText('Rejected by Meta')).toBeInTheDocument();
    expect(screen.getByText('INVALID_FORMAT')).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/whatsapp/submit'))!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ metaName: 'winter_sale', samples: { offer_code: 'DIWALI10' } });
  });

  it('a marketing template without the opt-out button says so', async () => {
    fetchMock.mockImplementation(async () => answer(200, meta({ needsOptOutButton: true, hasOptOutButton: false, can: { submit: false, sync: false, suggestCategory: false, simulate: false } })));
    renderIn('en', <WhatsAppMetaCard templateId="t1" timeZone="Asia/Kolkata" dirty={false} />);
    expect(await screen.findByText(/needs an opt-out quick reply/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit to Meta' })).toBeNull();
  });

  it('the AI chip suggests a category; Accept fills the field', async () => {
    fetchMock.mockImplementation(async () => answer(200, { category: 'utility', current: 'marketing', confidence: '0.8', reasons: ['order_words'], callId: 'c1', agentName: 'Content agent' }));
    const onChange = vi.fn();
    renderIn('en', <WhatsAppCategoryField templateId="t1" value="marketing" locked={false} editable canSuggest onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest a category' }));
    expect(await screen.findByText('Suggested category: Utility')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('utility'));
  });

  it('Arabic: statuses in Arabic', async () => {
    fetchMock.mockImplementation(async () => answer(200, meta({ submissions: [{ id: 's1', version: 1, mode: 'mock', wabaId: '1', metaName: 'eid_greeting_ar', language: 'ar', category: 'marketing', metaCategory: 'marketing', metaTemplateId: 'x', hasOptOutButton: true, status: 'approved', reason: null, statusChangedAt: '2026-12-01T08:00:00.000Z', lastSyncedAt: null, submittedBy: null, submittedAt: '2026-12-01T08:00:00.000Z', sample: true }] })));
    renderIn('ar', <WhatsAppMetaCard templateId="t1" timeZone="Asia/Dubai" dirty={false} />);
    expect(await screen.findByText('وافقت عليه Meta')).toBeInTheDocument();
  });
});
