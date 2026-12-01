// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type AuditEntry, AuditLog, type AuditPage, auditQuery } from './audit-log';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/audit' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const PRIYA = '11111111-1111-4111-8111-111111111111';
const brandChange: AuditEntry = {
  id: 'e1',
  // 19:00 UTC is 00:30 the next day in India.
  occurredAt: '2026-11-30T19:00:00.000Z',
  actor: { type: 'user', id: PRIYA, name: 'Priya Sharma', agentName: null },
  action: 'archive',
  record: { type: 'brand', id: 'b1', label: 'Lotus Kids' },
  before: { status: 'active' },
  after: { status: 'archived' },
  requestId: 'req-12345678',
  clientAddress: '127.0.0.1',
};
const agentSend: AuditEntry = {
  id: 'e2',
  occurredAt: '2026-11-30T10:00:00.000Z',
  actor: { type: 'agent', id: PRIYA, name: 'Priya Sharma', agentName: 'Campaign assistant' },
  action: 'send',
  record: { type: 'campaign', id: 'c1', label: 'Diwali offer' },
  before: null,
  after: { recipients: 1200 },
  requestId: null,
  clientAddress: null,
};
const page: AuditPage = { items: [brandChange, agentSend], nextCursor: null, timeZone: 'Asia/Kolkata' };

describe('Settings → Audit log (M00-09)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows time in the company’s time zone, who, action and record; agent actions carry an AI chip with the agent name', () => {
    renderIn('en', <AuditLog initial={page} actors={[{ id: PRIYA, name: 'Priya Sharma' }]} />);
    const table = screen.getAllByRole('table')[0]!;
    expect(within(table).getByText("1 Dec 2026, 00:30")).toBeInTheDocument();
    expect(within(table).getByText('AI · Campaign assistant')).toBeInTheDocument();
    expect(within(table).getByText('Archived')).toBeInTheDocument();
    // A code a later story added shows as itself until it has a name.
    expect(within(table).getByText('campaign')).toBeInTheDocument();
    expect(screen.getByText(/\(Asia\/Kolkata\)/)).toBeInTheDocument();
  });

  it('a filter asks the API again with it', async () => {
    fetchMock.mockResolvedValue(answer(200, { ...page, items: [brandChange] }));
    renderIn('en', <AuditLog initial={page} actors={[{ id: PRIYA, name: 'Priya Sharma' }]} />);
    fireEvent.change(screen.getAllByLabelText('Action')[0]!, { target: { value: 'archive' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/audit?action=archive', expect.anything()));
    fireEvent.change(screen.getAllByLabelText('Who')[0]!, { target: { value: PRIYA } });
    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith(`/api/v1/audit?actorId=${PRIYA}&action=archive`, expect.anything()));
    expect(auditQuery({ actorId: '', action: '', recordType: 'brand', recordId: 'b1', from: '2026-12-01', to: '' })).toBe(
      '?recordType=brand&recordId=b1&from=2026-12-01',
    );
  });

  it('the side sheet shows before and after in words, and opens the record’s history (Arabic)', async () => {
    fetchMock.mockResolvedValue(answer(200, { ...page, items: [brandChange] }));
    renderIn('ar', <AuditLog initial={page} actors={[]} />);
    fireEvent.click(screen.getAllByText('Lotus Kids')[0]!);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('الحالة')).toBeInTheDocument();
    expect(within(sheet).getByText('نشطة')).toBeInTheDocument();
    expect(within(sheet).getByText('مؤرشفة')).toBeInTheDocument();
    expect(within(sheet).getByText('req-12345678')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'سجل هذا العنصر' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/audit?recordType=brand&recordId=b1', expect.anything()));
  });

  it('a failed sign-in shows an unknown visitor, not the person whose account was tried', () => {
    const failed: AuditEntry = {
      ...brandChange,
      id: 'e3',
      actor: { type: 'system', id: null, name: null, agentName: null },
      action: 'sign_in_failed',
      record: { type: 'user', id: PRIYA, label: 'Priya Sharma' },
      before: null,
      after: { step: 'password' },
    };
    renderIn('hi', <AuditLog initial={{ ...page, items: [failed] }} actors={[]} />);
    const table = screen.getAllByRole('table')[0]!;
    expect(within(table).getByText('अज्ञात विज़िटर')).toBeInTheDocument();
    expect(within(table).getByText('साइन-इन नहीं हो सका')).toBeInTheDocument();
  });

  it('Export CSV downloads the file with the filters, and warns when it was cut at the limit', async () => {
    const created = vi.fn(() => 'blob:audit');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }));
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fetchMock.mockResolvedValue(
      new Response('\uFEFF"Time (UTC)"\r\n', {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename="audit-log-2026-12-01.csv"', 'X-Audit-Truncated': 'true' },
      }),
    );
    renderIn('en', <AuditLog initial={page} actors={[]} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Export CSV' })[0]!);
    await waitFor(() => expect(clicked).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/audit/export.csv', expect.anything());
    expect(created).toHaveBeenCalled();
    expect(await screen.findByText('Only the first 50,000 entries were exported. Narrow the dates to get the rest.')).toBeInTheDocument();
    clicked.mockRestore();
  });
});
