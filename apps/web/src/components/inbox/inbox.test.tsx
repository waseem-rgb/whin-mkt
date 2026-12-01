// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/app-shell';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { InboxDetail as Detail, InboxItem, InboxPage } from '@/lib/inbox';
import type { SessionInfo } from '@/lib/session';
import { WhinUiProviders } from '../whin-ui-providers';
import { InboxDetail } from './inbox-detail';
import { InboxList } from './inbox-list';

const push = vi.fn();
const refresh = vi.fn();
let pathname = '/inbox';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }), usePathname: () => pathname }));

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const format = { numberFormat: 'lakh' as const, timeZone: 'Asia/Kolkata' };

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const session: SessionInfo = {
  user: { id: 'u1', name: 'Priya Sharma', email: 'owner@lotusretail.test', language: 'en', theme: 'light', favourites: null },
  company: null,
  role: 'owner',
  permissions: ['approvals:decide'],
  brandIds: null,
  companies: [],
};

const agentItem: InboxItem = {
  id: 'r1',
  type: 'sample.agent-proposal',
  typeName: 'AI agent proposal',
  title: 'Move the Diwali email to Friday 10:00',
  record: { type: 'campaign', id: null, label: 'Diwali offers 2026' },
  requestedBy: { type: 'agent', id: 'u1', name: 'Priya Sharma', agentName: 'Strategist' },
  requestedAt: '2026-11-30T10:00:00.000Z',
  status: 'awaiting_approval',
  risk: 'normal',
  sample: true,
  audienceSize: 120000,
  spend: null,
  confidence: '0.92',
};
const lowItem: InboxItem = { ...agentItem, id: 'r2', title: 'New caption', risk: 'low', audienceSize: null, requestedBy: { type: 'agent', id: 'u2', name: 'Arjun Mehta', agentName: 'Content' } };

const detail: Detail = {
  ...agentItem,
  before: { sendTime: 'Thursday 18:00' },
  after: { sendTime: 'Friday 10:00' },
  fields: [{ key: 'sendTime', label: 'Send time', before: 'Thursday 18:00', after: 'Friday 10:00' }],
  reasons: [{ code: 'sample_better_open_rate', text: 'Emails sent on Friday mornings were opened 18% more often in the last 8 weeks.' }],
  history: [{ event: 'raised', actor: agentItem.requestedBy, comment: null, occurredAt: '2026-11-30T10:00:00.000Z' }],
  decidedBy: null,
  decidedAt: null,
  appliedAt: null,
  can: { approve: true, sendBack: true, reject: true, resubmit: false, withdraw: false },
  approveBlocker: null,
};

describe('Inbox screens (M00-08)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    push.mockReset();
    refresh.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  describe('the Inbox count in the header and phone tab bar', () => {
    it('shows the count from GET /v1/inbox/count and asks again on another page', async () => {
      fetchMock.mockResolvedValue(answer(200, { count: 5 }));
      const view = renderIn(
        'en',
        <AppShell theme="light" inboxCount={2} session={session}>
          <p>page</p>
        </AppShell>,
      );
      await waitFor(() => expect(within(document.querySelector('header.app-header') as HTMLElement).getByRole('link', { name: 'Inbox (5)' })).toBeInTheDocument());
      expect(fetchMock).toHaveBeenCalledWith('/api/v1/inbox/count', expect.objectContaining({ method: 'GET' }));
      const tabBar = screen.getByRole('navigation', { name: 'Main' });
      expect(tabBar.textContent).toContain('5');
      fetchMock.mockResolvedValue(answer(200, { count: 1 }));
      pathname = '/settings';
      view.rerender(
        <I18nProvider locale="en" messages={MESSAGES.en}>
          <WhinUiProviders>
            <AppShell theme="light" inboxCount={2} session={session}>
              <p>page</p>
            </AppShell>
          </WhinUiProviders>
        </I18nProvider>,
      );
      await waitFor(() => expect(screen.getAllByRole('link', { name: 'Inbox (1)' }).length).toBeGreaterThan(0));
      pathname = '/inbox';
    });

    it('without a session it does not ask', () => {
      renderIn(
        'en',
        <AppShell theme="light" inboxCount={0}>
          <p>page</p>
        </AppShell>,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('the list', () => {
    const page: InboxPage = { items: [agentItem, lowItem], counts: { waiting: 2, raisedOpen: 1 }, types: [{ code: 'sample.agent-proposal', name: 'AI agent proposal' }] };

    it('has the three views, the agent and audience in lakh grouping, and a Sample chip; only low-risk rows can be picked', () => {
      renderIn('en', <InboxList query={{ view: 'waiting', status: '', type: '', sort: 'newest' }} page={page} format={format} />);
      expect(screen.getByRole('tab', { name: /Waiting for me/ })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tab', { name: /Raised by me/ })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
      const row = screen.getByRole('link', { name: /Move the Diwali email/ });
      expect(row).toHaveAttribute('href', '/inbox/r1');
      expect(row.textContent).toContain('Strategist agent for Priya Sharma');
      expect(row.textContent).toContain('1,20,000 people');
      expect(within(row).getByText('Sample')).toBeInTheDocument();
      expect(screen.getAllByRole('checkbox')).toHaveLength(1);
      expect(screen.getByRole('checkbox', { name: 'Select New caption' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: /Raised by me/ }));
      expect(push).toHaveBeenCalledWith('/inbox?view=raised');
    });

    it('Approve selected sends only the picked ids and says what happened', async () => {
      fetchMock.mockResolvedValue(answer(200, { approved: ['r2'], refused: [] }));
      renderIn('en', <InboxList query={{ view: 'waiting', status: '', type: '', sort: 'newest' }} page={page} format={format} />);
      const button = screen.getByRole('button', { name: 'Approve selected (0)' });
      expect(button).toBeDisabled();
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select New caption' }));
      fireEvent.click(screen.getByRole('button', { name: 'Approve selected (1)' }));
      await waitFor(() => expect(screen.getByText('1 approved.')).toBeInTheDocument());
      const [url, init] = fetchMock.mock.calls.find(([called]) => called === '/api/v1/inbox/bulk-approve')!;
      expect(url).toBe('/api/v1/inbox/bulk-approve');
      expect(JSON.parse(init.body)).toEqual({ ids: ['r2'] });
      expect(refresh).toHaveBeenCalled();
    });

    it('an empty view says so, in Arabic too', () => {
      renderIn('ar', <InboxList query={{ view: 'waiting', status: '', type: '', sort: 'newest' }} page={{ ...page, items: [] }} format={format} />);
      expect(screen.getByText('لا شيء بانتظارك')).toBeInTheDocument();
    });
  });

  describe('one request', () => {
    it('shows before/after, the AI chip with confidence and reasons, and history', () => {
      renderIn('en', <InboxDetail request={detail} format={format} />);
      expect(screen.getByRole('heading', { level: 1, name: 'Move the Diwali email to Friday 10:00' })).toBeInTheDocument();
      const chip = screen.getByRole('region', { name: 'Proposal from the Strategist agent' });
      expect(chip.textContent).toContain('High confidence');
      expect(chip.textContent).toContain('92%');
      expect(chip.textContent).toContain('opened 18% more often');
      const table = screen.getByRole('table');
      expect(within(table).getByText('Thursday 18:00')).toBeInTheDocument();
      expect(within(table).getByText('Friday 10:00')).toBeInTheDocument();
      expect(screen.getByRole('list', { name: 'History' }).textContent).toContain('raised the request');
    });

    it('offers only what the API allows: the requester sees Withdraw and a note, no decisions', () => {
      renderIn('en', <InboxDetail request={{ ...detail, requestedBy: { type: 'user', id: 'u1', name: 'Arjun Mehta', agentName: null }, can: { approve: false, sendBack: false, reject: false, resubmit: false, withdraw: true }, approveBlocker: 'own_request' }} format={format} />);
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Send back' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
      expect(document.querySelector('.inbox-note')?.textContent).toContain('You raised this request, so someone else decides it.');
    });

    it('over the limit: Send back and Reject, no Approve, and it says why', () => {
      renderIn('en', <InboxDetail request={{ ...detail, can: { approve: false, sendBack: true, reject: true, resubmit: false, withdraw: false }, approveBlocker: 'over_limit' }} format={format} />);
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Send back' })).toBeInTheDocument();
      expect(document.querySelector('.inbox-note')?.textContent).toContain('over your own approval limit');
    });

    it('Send back needs a comment before anything is sent', async () => {
      fetchMock.mockResolvedValue(answer(200, { ...detail, status: 'sent_back', can: { approve: false, sendBack: false, reject: false, resubmit: false, withdraw: false } }));
      renderIn('en', <InboxDetail request={detail} format={format} />);
      fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
      const sheet = screen.getByRole('dialog');
      fireEvent.click(within(sheet).getByRole('button', { name: 'Send back' }));
      expect(await within(sheet).findByText('Say what should change.')).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
      fireEvent.change(within(sheet).getByRole('textbox'), { target: { value: 'Use a smaller segment' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Send back' }));
      await waitFor(() => expect(screen.getByText('Sent back: Move the Diwali email to Friday 10:00')).toBeInTheDocument());
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('/api/v1/inbox/r1/send-back');
      expect(JSON.parse(init.body)).toEqual({ comment: 'Use a smaller segment' });
      expect(screen.getAllByText('Sent back').length).toBeGreaterThan(0);
    });

    it('Reject asks first', async () => {
      fetchMock.mockResolvedValue(answer(200, { ...detail, status: 'rejected', can: { approve: false, sendBack: false, reject: false, resubmit: false, withdraw: false } }));
      renderIn('en', <InboxDetail request={detail} format={format} />);
      fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
      expect(fetchMock).not.toHaveBeenCalled();
      const dialog = screen.getByRole('dialog', { name: /Reject “Move the Diwali email/ });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/inbox/r1/reject', expect.objectContaining({ method: 'POST' })));
    });

    it('a refusal from the API is shown', async () => {
      fetchMock.mockResolvedValue(answer(409, { error: { code: 'request_not_awaiting', message: 'This request is no longer awaiting approval.', fields: [] } }));
      renderIn('en', <InboxDetail request={detail} format={format} />);
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('This request is no longer awaiting approval.');
    });
  });
});
