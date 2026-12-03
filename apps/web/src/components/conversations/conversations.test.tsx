// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { ConversationDetail } from '@/lib/conversations';
import { WhinUiProviders } from '../whin-ui-providers';
import { ConversationPage } from './conversations';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/messaging/c1' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const conversation = (change: Partial<ConversationDetail> = {}): ConversationDetail => ({
  id: 'c1',
  brand: { id: 'b1', name: 'Lotus Home' },
  channel: 'whatsapp',
  phone: '+919820000001',
  contact: { id: 'p1', name: 'Meera Kulkarni' },
  status: 'open',
  assignedTo: null,
  tags: ['stock'],
  lastMessageAt: '2026-12-01T08:00:00.000Z',
  lastInboundAt: '2026-12-01T08:00:00.000Z',
  unread: 0,
  window: { open: true, closesAt: '2026-12-02T08:00:00.000Z', minutesLeft: 200 },
  preview: null,
  closedAt: null,
  closedBy: null,
  items: [
    { type: 'in', id: 'i1', at: '2026-12-01T08:00:00.000Z', kind: 'text', text: 'Is the brass lamp in stock?', mediaType: null, keyword: null },
    { type: 'note', id: 'n1', at: '2026-12-01T08:05:00.000Z', text: 'Check the warehouse', by: 'Arjun Mehta' },
  ],
  records: [],
  can: { manage: true, reply: true, draft: true, createRecords: true, seeText: true },
  ...change,
});

const options = { channel: 'whatsapp', window: null, category: 'service', templates: [{ name: 'order_shipped', language: 'en', category: 'utility', label: 'Order shipped', text: 'Hi {{1}}, your order has shipped.' }], dltTemplates: [] };

describe('Conversations (M07-04)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('inside the window: the time left, the thread with the note, a free-form reply and the AI draft (never sent by itself)', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/reply-options')) return answer(200, options);
      if (String(url).endsWith('/draft')) return answer(200, { text: 'Thank you for asking! Let me check this for you.', language: 'en', confidence: '0.78', reasons: ['answers_question', 'brand_voice'], callId: 'x', agentName: 'Content agent', window: null });
      throw new Error(`unexpected ${url} ${init?.method}`);
    });
    renderIn('en', <ConversationPage conversation={conversation()} team={[{ id: 'u1', name: 'Arjun Mehta' }]} timeZone="Asia/Kolkata" language="en" />);
    expect(screen.getAllByText('Window open: 3 h 20 min left').length).toBeGreaterThan(0);
    expect(screen.getByText('Is the brass lamp in stock?')).toBeTruthy();
    expect(screen.getByText('Internal note by Arjun Mehta')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Draft a reply' }));
    await waitFor(() => expect(screen.getByText('Thank you for asking! Let me check this for you.')).toBeTruthy());
    expect(screen.getByText('A draft only: nothing is sent until you press Send.')).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/reply'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Use this reply' }));
    expect((screen.getByLabelText('Your reply') as HTMLTextAreaElement).value).toBe('Thank you for asking! Let me check this for you.');
  });

  it('outside the window: no free text, only an approved template (Arabic, right to left)', async () => {
    fetchMock.mockImplementation(async () => answer(200, options));
    renderIn('ar', <ConversationPage conversation={conversation({ window: { open: false, closesAt: '2026-12-02T08:00:00.000Z', minutesLeft: 0 } })} team={[]} timeZone="Asia/Dubai" language="ar" />);
    expect(screen.getAllByText('نافذة 24 ساعة مغلقة').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('ردّك')).toBeNull();
    await waitFor(() => expect(screen.getByRole('option', { name: /Order shipped/ })).toBeTruthy());
    expect((screen.getByRole('button', { name: 'إرسال القالب' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a Viewer reads only: masked words, no reply, no notes, no changes', () => {
    renderIn('en', <ConversationPage conversation={conversation({ phone: '+91•••••0001', contact: null, items: [{ type: 'in', id: 'i1', at: '2026-12-01T08:00:00.000Z', kind: 'text', text: null, mediaType: null, keyword: null }], can: { manage: false, reply: false, draft: false, createRecords: false, seeText: false } })} team={[]} timeZone="Asia/Kolkata" language="en" />);
    expect(screen.getByText('Text hidden')).toBeTruthy();
    expect(screen.queryByText('Send reply')).toBeNull();
    expect(screen.queryByText('Add note')).toBeNull();
    expect(screen.queryByText('Close conversation')).toBeNull();
    expect(screen.queryByText('Create lead or task')).toBeNull();
  });
});
