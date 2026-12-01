// @vitest-environment jsdom
// M02-02 (the WHIN AI copilot) and M02-03 (the AI chip and contact tag suggestions).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AiChip } from '@whinora/whin-ui/mkt';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { SessionInfo } from '@/lib/session';
import { ContactTagSuggestion, type Suggestion } from '../ai/contact-tag-suggestion';
import { AppShell } from '../app-shell';
import { WhinUiProviders } from '../whin-ui-providers';
import { copilotPageOf, typingIn } from './copilot';

let pathname = '/';
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ refresh }) }));

type Call = { path: string; init?: { method?: string; body?: unknown } };
const calls: Call[] = [];
let respond: (call: Call) => unknown = () => ({ ok: true, data: {} });
vi.mock('@/lib/api-client', () => ({
  api: vi.fn(async (path: string, init?: Call['init']) => {
    const call = { path, init };
    calls.push(call);
    return respond(call);
  }),
  savePreferences: vi.fn(),
}));

const session = (permissions: string[] = ['agents:use', 'contacts:view', 'contacts:edit', 'segments:view', 'segments:edit', 'country-packs:view', 'country-packs:check']): SessionInfo =>
  ({
    user: { id: 'u1', name: 'Arjun Mehta', email: 'marketer@lotusretail.test', language: 'en', theme: 'light', favourites: null },
    role: 'marketer',
    permissions,
    brandIds: null,
    company: { id: 'c1', legalName: 'Lotus Retail Pvt Ltd', displayName: 'Lotus Retail', country: 'IN', currency: 'INR', timeZone: 'Asia/Kolkata', fiscalYearStartMonth: 4, jurisdiction: null, numberFormat: 'indian' },
    companies: [{ id: 'c1', displayName: 'Lotus Retail', role: 'marketer' }],
  }) as unknown as SessionInfo;

function wrap(children: React.ReactNode, locale: Locale = 'en') {
  return (
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>
  );
}

const renderShell = (locale: Locale = 'en', who: SessionInfo = session()) =>
  render(wrap(<AppShell theme="light" session={who}><p>page</p><input aria-label="Page field" /></AppShell>, locale));

const ANSWER = {
  conversation: { id: 'conv-1', title: 'Who can I email?' },
  messages: [
    { id: 'm1', role: 'user', text: 'Who can I email?', cards: [], actions: [], error: null },
    {
      id: 'm2',
      role: 'assistant',
      text: 'Here are your customers.',
      cards: [
        { type: 'metric', label: 'Customers', value: '12' },
        { type: 'contacts', query: 'Pune', total: 1, items: [{ id: 'k1', displayName: 'Priya Rao', city: 'Pune' }] },
        { type: 'segment', count: 12, excluded: 3, marketableFor: ['email'], sample: [{ displayName: 'Priya Rao', city: 'Pune' }], link: { page: 'newSegment', href: '/audience/segments/new?rules=abc' } },
        { type: 'suggestion', title: 'Suggested segment', text: 'Save it', confidence: 0.86, reasons: ['They are in India.'] },
      ],
      actions: [{ page: 'countryPackCheck', href: '/settings/country-packs?pack=IN&channel=email#check' }],
      error: null,
    },
  ],
};

beforeEach(() => {
  pathname = '/';
  calls.length = 0;
  refresh.mockReset();
  respond = (call) => {
    if (call.path === '/v1/ai/copilot/conversations') return { ok: true, data: { items: [{ id: 'conv-0', title: 'Earlier question', updatedAt: '2026-12-01T10:00:00Z' }] } };
    if (call.path === '/v1/ai/copilot/ask') return { ok: true, data: ANSWER };
    if (call.path === '/v1/inbox/count') return { ok: true, data: { count: 0 } };
    return { ok: true, data: {} };
  };
});

afterEach(() => {
  vi.useRealTimers();
});

const panel = () => screen.getByRole('dialog', { name: 'WHIN AI' });

describe('M02-02 WHIN AI copilot', () => {
  it('opens from the header Ask button, with suggested questions for the page and recent conversations', async () => {
    pathname = '/audience';
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Ask WHIN AI' }));
    expect(panel()).toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: /Find contacts in Mumbai/ })).toBeInTheDocument();
    expect(await within(panel()).findByRole('button', { name: 'Earlier question' })).toBeInTheDocument();
  });

  it('suggested questions differ per page', () => {
    expect(copilotPageOf('/')).toBe('home');
    expect(copilotPageOf('/audience/segments/new')).toBe('segments');
    expect(copilotPageOf('/audience/123')).toBe('contacts');
    expect(copilotPageOf('/inbox/1')).toBe('inbox');
    expect(copilotPageOf('/settings/ai')).toBe('settings');
    pathname = '/inbox';
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Ask WHIN AI' }));
    expect(within(panel()).getByRole('button', { name: /What is waiting for my approval/ })).toBeInTheDocument();
  });

  it('"/" opens it, but not while typing in a field', () => {
    renderShell();
    fireEvent.keyDown(screen.getByLabelText('Page field'), { key: '/' });
    expect(screen.queryByRole('dialog', { name: 'WHIN AI' })).toBeNull();
    expect(typingIn(screen.getByLabelText('Page field'))).toBe(true);
    fireEvent.keyDown(document.body, { key: '/' });
    expect(panel()).toBeInTheDocument();
  });

  it('the Menu search offers "Ask WHIN AI" and asks the typed question', async () => {
    renderShell();
    fireEvent.click(within(document.querySelector('header.app-header') as HTMLElement).getByRole('button', { name: 'Menu' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Who can I email?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask WHIN AI: “Who can I email?”' }));
    await within(panel()).findByText('Here are your customers.');
    const ask = calls.find((call) => call.path === '/v1/ai/copilot/ask')!;
    expect(ask.init?.body).toEqual({ question: 'Who can I email?', page: 'home' });
  });

  it('answers render as cards with buttons that open screens, and closing on navigation', async () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Ask WHIN AI' }));
    fireEvent.click(within(panel()).getByRole('button', { name: /What should I focus on today/ }));
    await within(panel()).findByText('Here are your customers.');
    const sheet = within(panel());
    expect(sheet.getByText('12', { selector: '.copilot-metric-value' })).toBeInTheDocument();
    expect(sheet.getByRole('link', { name: 'Priya Rao' })).toHaveAttribute('href', '/audience/k1');
    expect(sheet.getByText('People in it: 12')).toBeInTheDocument();
    expect(sheet.getByText('Left out without consent: 3')).toBeInTheDocument();
    expect(sheet.getByRole('link', { name: 'Open this segment in the builder' })).toHaveAttribute('href', '/audience/segments/new?rules=abc');
    expect(sheet.getByRole('region', { name: 'Suggested segment' })).toHaveAttribute('data-level', 'high');
    expect(sheet.getByText(/High confidence/)).toBeInTheDocument();
    const check = sheet.getByRole('link', { name: 'Check this message in Country packs' });
    expect(check).toHaveAttribute('href', '/settings/country-packs?pack=IN&channel=email#check');
    fireEvent.click(check);
    expect(screen.queryByRole('dialog', { name: 'WHIN AI' })).toBeNull();
  });

  it('follow-up questions continue the same conversation', async () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Ask WHIN AI' }));
    const box = within(panel()).getByRole('textbox', { name: 'Your question' });
    fireEvent.change(box, { target: { value: 'Who can I email?' } });
    fireEvent.click(within(panel()).getByRole('button', { name: 'Ask' }));
    await within(panel()).findByText('Here are your customers.');
    fireEvent.change(box, { target: { value: 'And in Dubai?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(calls.filter((call) => call.path === '/v1/ai/copilot/ask')).toHaveLength(2));
    expect(calls.filter((call) => call.path === '/v1/ai/copilot/ask')[1]!.init?.body).toMatchObject({ conversationId: 'conv-1', question: 'And in Dubai?' });
  });

  it('shows the gateway’s friendly error', async () => {
    respond = (call) =>
      call.path === '/v1/ai/copilot/ask'
        ? { ok: true, data: { conversation: { id: 'c' }, messages: [ANSWER.messages[0], { id: 'e', role: 'assistant', text: '', cards: [], actions: [], error: { code: 'ai_budget_reached', message: "This month's AI budget is used up." } }] } }
        : { ok: true, data: { items: [], count: 0 } };
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Ask WHIN AI' }));
    fireEvent.click(within(panel()).getByRole('button', { name: /What should I focus on today/ }));
    expect(await within(panel()).findByRole('alert')).toHaveTextContent("This month's AI budget is used up.");
  });

  it('opens and deletes a saved conversation', async () => {
    respond = (call) => {
      if (call.path === '/v1/ai/copilot/conversations') return { ok: true, data: { items: [{ id: 'conv-0', title: 'Earlier question', updatedAt: '' }] } };
      if (call.path === '/v1/ai/copilot/conversations/conv-0' && !call.init?.method) return { ok: true, data: ANSWER };
      if (call.path === '/v1/inbox/count') return { ok: true, data: { count: 0 } };
      return { ok: true, data: null };
    };
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Ask WHIN AI' }));
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Earlier question' }));
    await within(panel()).findByText('Here are your customers.');
    fireEvent.click(within(panel()).getByRole('button', { name: 'New conversation' }));
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Delete conversation: Earlier question' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete conversation' }));
    await waitFor(() => expect(calls.some((call) => call.path === '/v1/ai/copilot/conversations/conv-0' && call.init?.method === 'DELETE')).toBe(true));
  });

  it('is not there for people without agents:use', () => {
    renderShell('en', session(['contacts:view']));
    expect(screen.queryByRole('button', { name: 'Ask WHIN AI' })).toBeNull();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(screen.queryByRole('dialog', { name: 'WHIN AI' })).toBeNull();
  });

  it('speaks Arabic and Hindi', () => {
    renderShell('ar');
    fireEvent.click(screen.getByRole('button', { name: 'اسأل WHIN AI' }));
    expect(screen.getByRole('dialog', { name: 'مساعد WHIN AI' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /على ماذا أركّز اليوم/ })).toBeInTheDocument();
    renderShell('hi');
    fireEvent.click(screen.getByRole('button', { name: 'WHIN AI से पूछें' }));
    expect(screen.getByRole('dialog', { name: 'WHIN AI सहायक' })).toBeInTheDocument();
  });
});

describe('M02-03 AI chip', () => {
  const labels = { level: { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' }, why: 'Why?', accept: 'Accept', change: 'Change', dismiss: 'Dismiss', accepted: 'Accepted', undoFor: (s: number) => `Undo (${s} s)` };

  it('tones follow REQUIREMENTS AI-2: high ≥ 85 %, medium 65–84 %, low < 65 %', () => {
    const cases: [number, string][] = [[0.95, 'high'], [0.85, 'high'], [0.84, 'medium'], [0.65, 'medium'], [0.64, 'low'], [0.1, 'low']];
    for (const [confidence, level] of cases) {
      const { unmount } = render(<AiChip title="T" confidence={confidence} reasons={[]} labels={labels} />);
      expect(screen.getByRole('region', { name: 'T' })).toHaveAttribute('data-level', level);
      expect(screen.getByRole('region', { name: 'T' })).toHaveClass(`ai-chip-${level}`);
      expect(screen.getByText(new RegExp(`${level[0]!.toUpperCase()}${level.slice(1)} confidence`))).toBeInTheDocument();
      unmount();
    }
  });

  it('"Why?" shows the reasons; Accept, Change, Dismiss call back; Undo counts down and goes after 30 s', () => {
    vi.useFakeTimers();
    const onAccept = vi.fn();
    const onChange = vi.fn();
    const onDismiss = vi.fn();
    const onUndo = vi.fn();
    const { rerender } = render(<AiChip title="T" confidence="0.7" reasons={['2 purchases']} labels={labels} onAccept={onAccept} onChange={onChange} onDismiss={onDismiss} onUndo={onUndo} />);
    expect(screen.queryByText('2 purchases')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));
    expect(screen.getByText('2 purchases')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect([onAccept, onChange, onDismiss].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
    rerender(<AiChip title="T" confidence="0.7" reasons={[]} labels={labels} state="accepted" onAccept={onAccept} onUndo={onUndo} />);
    expect(screen.getByRole('button', { name: 'Undo (30 s)' })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(10_000));
    fireEvent.click(screen.getByRole('button', { name: 'Undo (20 s)' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('on a contact: suggest, accept with Undo, undo; change checks the tags; reasons in words', async () => {
    const base: Suggestion = { id: 's1', agent: 'audience', agentName: 'Audience agent', proposed: ['repeat-buyer'], confidence: '0.91', reasons: [{ code: 'purchases', params: { count: 2 } }, { code: 'little_activity', params: { count: 1 } }], status: 'proposed', finalValue: null, undoSecondsLeft: 0 };
    respond = (call) => {
      if (call.path.startsWith('/v1/ai/suggestions?')) return { ok: true, data: { items: [] } };
      if (call.path === '/v1/ai/suggestions/contact-tags') return { ok: true, data: base };
      if (call.path.endsWith('/accept')) return { ok: true, data: { ...base, status: 'accepted', finalValue: ['repeat-buyer'], undoSecondsLeft: 30 } };
      if (call.path.endsWith('/undo')) return { ok: true, data: { ...base, status: 'undone' } };
      if (call.path.endsWith('/change')) return { ok: true, data: { ...base, status: 'changed', finalValue: (call.init?.body as { value: string[] }).value, undoSecondsLeft: 30 } };
      return { ok: true, data: { ...base, status: 'dismissed' } };
    };
    render(wrap(<ContactTagSuggestion contactId="k1" />));
    fireEvent.click(await screen.findByRole('button', { name: 'Suggest tags with AI' }));
    expect(await screen.findByText('repeat-buyer')).toBeInTheDocument();
    expect(screen.getByText(/High confidence/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));
    expect(screen.getByText('2 purchases in the timeline')).toBeInTheDocument();
    expect(screen.getByText('Little activity so far (1 events)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    fireEvent.click(await screen.findByRole('button', { name: /Undo \(30 s\)/ }));
    await screen.findByRole('button', { name: 'Suggest tags with AI' });
    expect(calls.map((call) => call.path)).toEqual(expect.arrayContaining(['/v1/ai/suggestions/s1/accept', '/v1/ai/suggestions/s1/undo']));
    expect(refresh).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Suggest tags with AI' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    const field = screen.getByRole('textbox', { name: 'Tags (comma between them)' });
    fireEvent.change(field, { target: { value: 'Bad tag!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));
    expect(screen.getByText('Use 2 to 30 letters, numbers or dashes per tag.')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'vip, pune' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));
    await screen.findByText('vip, pune');
    expect(calls.find((call) => call.path.endsWith('/change'))!.init?.body).toEqual({ value: ['vip', 'pune'] });
  });
});
