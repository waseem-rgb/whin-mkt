// @vitest-environment jsdom
// M09 screens: the journeys list, a journey's steps as a tree with counts and yes / no paths, the
// actions a role may use (Viewer: none), the step editor saving a canvas-ready definition, and Arabic.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { type JourneyDetail as Detail, type JourneyOptions, type JourneySummary, layout } from '@/lib/journeys';
import { WhinUiProviders } from '../whin-ui-providers';
import { JourneyDetail } from './journey-detail';
import { ConditionEditor } from './journey-editor';
import { JourneysList } from './journeys-list';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => '/journeys' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const options: JourneyOptions = {
  brands: [{ id: 'b1', name: 'Lotus Home' }],
  templates: [
    { id: 't1', brandId: 'b1', name: 'Thanks for your enquiry (EN)', channel: 'email', category: 'service' },
    { id: 't2', brandId: 'b1', name: 'Winter sale preview email (EN)', channel: 'email', category: 'promotional' },
  ],
  whatsapp: [{ brandId: 'b1', name: 'diwali_whatsapp_greeting_en', language: 'en', category: 'marketing', label: 'Diwali WhatsApp greeting' }],
  forms: [{ id: 'f1', brandId: 'b1', name: 'Diwali gift enquiry' }],
  pages: [],
  segments: [],
  lists: [],
  members: [{ id: 'u1', name: 'Meera Marketer' }],
  dateFields: [],
  customFields: [],
  campaigns: [],
};

const definition = {
  trigger: { kind: 'form_submitted' as const, formId: 'f1' },
  entry: { reEntry: 'never' as const },
  goal: null,
  start: 'welcome',
  nodes: [
    { id: 'welcome', type: 'send_email' as const, position: { x: 0, y: 0 }, config: { templateId: 't1' } },
    { id: 'wait-2d', type: 'wait' as const, position: { x: 0, y: 0 }, config: { mode: 'duration', amount: 2, unit: 'days', quietHours: true } },
    { id: 'opened', type: 'branch' as const, position: { x: 0, y: 0 }, config: { condition: { kind: 'event', event: 'email_opened', happened: true } } },
    { id: 'offer', type: 'send_whatsapp' as const, position: { x: 0, y: 0 }, config: { template: 'diwali_whatsapp_greeting_en', language: 'en' } },
    { id: 'reminder', type: 'send_email' as const, position: { x: 0, y: 0 }, config: { templateId: 't2' } },
  ],
  edges: [
    { from: 'welcome', to: 'wait-2d' },
    { from: 'wait-2d', to: 'opened' },
    { from: 'opened', to: 'offer', branch: 'yes' as const },
    { from: 'opened', to: 'reminder', branch: 'no' as const },
  ],
};

const stats = (reached: number, waiting = 0, blocked = 0) => ({ reached, waiting, done: reached - waiting - blocked, blocked, skipped: 0, failed: 0, outcomes: [] });
const summary: JourneySummary = {
  id: 'j1',
  name: 'Diwali welcome',
  description: '',
  brand: { id: 'b1', name: 'Lotus Home' },
  campaign: null,
  status: 'live',
  liveVersion: 1,
  latestVersion: 1,
  trigger: definition.trigger,
  steps: 5,
  counts: { active: 1, completed: 3, goalMet: 0, total: 4 },
  updatedAt: '2026-12-01T10:00:00Z',
  activatedAt: '2026-11-24T10:00:00Z',
  origin: 'blank',
};
const detail = (change: Partial<Detail> = {}): Detail => ({
  ...summary,
  version: 1,
  published: true,
  definition: definition as unknown as Detail['definition'],
  steps: [
    { node: definition.nodes[0]!, depth: 0, branch: null, parent: null, stats: stats(4) },
    { node: definition.nodes[1]!, depth: 0, branch: null, parent: null, stats: stats(4, 1) },
    { node: definition.nodes[2]!, depth: 0, branch: null, parent: null, stats: stats(3) },
    { node: definition.nodes[3]!, depth: 1, branch: 'yes', parent: 'opened', stats: stats(1) },
    { node: definition.nodes[4]!, depth: 1, branch: 'no', parent: 'opened', stats: stats(2, 0, 1) },
  ] as unknown as Detail['steps'],
  versions: [{ version: 1, publishedAt: '2026-11-24T10:00:00Z', createdBy: 'Meera Marketer', createdAt: '2026-11-24T10:00:00Z', enrolments: 4 }],
  triggerLog: [],
  api: { enabled: false, last4: null, url: 'http://localhost:4220/v1/public/journeys/j1/enrol' },
  createdBy: 'Meera Marketer',
  canEdit: true,
  canActivate: true,
  canEnrol: true,
  originDetail: null,
  ...change,
});

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('Journeys screens (M09)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('lists journeys with status, trigger and counts; New journey for editors', () => {
    renderIn('en', <JourneysList items={[summary]} options={options} settings={{ capMessages: 3, capDays: 7, webhookHosts: [], webhookSecretLast4: null, updatedBy: null, updatedAt: null, canEdit: true }} canEdit timeZone="Asia/Kolkata" />);
    expect(screen.getAllByText('Diwali welcome').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Live').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Form submitted').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'New journey' })).toBeInTheDocument();
  });

  it('shows the steps as a tree with counts and the yes / no paths', () => {
    renderIn('en', <JourneyDetail initial={detail()} options={options} canViewContacts showMocks={false} timeZone="Asia/Kolkata" />);
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByText('Thanks for your enquiry (EN)')).toBeInTheDocument();
    expect(within(panel).getByText('Opened an email?')).toBeInTheDocument();
    expect(within(panel).getByText('Yes · 1')).toBeInTheDocument();
    expect(within(panel).getByText('No · 2')).toBeInTheDocument();
    expect(within(panel).getByText('4 reached · 1 waiting')).toBeInTheDocument();
    expect(within(panel).getByText('2 reached · 1 blocked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });

  it('a Viewer sees no actions', () => {
    renderIn('en', <JourneyDetail initial={detail({ canEdit: false, canActivate: false, canEnrol: false })} options={options} canViewContacts={false} showMocks={false} timeZone="Asia/Kolkata" />);
    for (const name of ['Edit steps', 'Pause', 'Stop for good', 'Add a contact', 'Test with a contact']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('Test with a contact: "depends on what they do", the window move and the real reasons (M09 fix round 1, MF-2)', async () => {
    const contact = { id: 'c1', displayName: 'Priya Shah', email: 'priya@journeys.example' };
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/v1/contacts')) return answer(200, { items: [contact], total: 1 });
      return answer(200, {
        contact: { id: 'c1', name: 'Priya Shah' },
        version: 1,
        entry: 'would_enter',
        factsSince: null,
        goalMetNow: false,
        path: [
          { nodeId: 'opened', type: 'branch', result: 'branch_depends', ifNothing: 'no', at: '2026-12-03T16:00:00Z', reasons: [] },
          { nodeId: 'offer', type: 'send_whatsapp', result: 'would_send', at: '2026-12-04T04:30:00Z', movedToWindow: true, reasons: [] },
          { nodeId: 'reminder', type: 'send_email', result: 'would_be_blocked', at: '2026-12-04T04:30:00Z', reasons: [{ code: 'compliance:consent_missing', outcome: 'block', message: 'This person has not agreed to get email.' }] },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <JourneyDetail initial={detail()} options={options} canViewContacts showMocks={false} timeZone="Asia/Kolkata" />);
    fireEvent.click(screen.getByRole('button', { name: 'Test with a contact' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Find a contact'), { target: { value: 'Priya' } });
    fireEvent.click(await within(dialog).findByRole('button', { name: /Priya Shah/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Run the test' }));
    expect(await within(dialog).findByText('Depends on what they do (if nothing happens: the no way)')).toBeInTheDocument();
    expect(within(dialog).getByText(/Not in this journey yet/)).toBeInTheDocument();
    expect(within(dialog).getByText(/^Waits for the allowed sending hours: /)).toBeInTheDocument();
    expect(within(dialog).getByText('This person has not agreed to get email.')).toBeInTheDocument();
  });

  it('the step editor adds a step and saves a laid-out definition (a new version when live)', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => answer(200, { ...detail(), definition: JSON.parse(String(init?.body)).definition }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <JourneyDetail initial={detail()} options={options} canViewContacts showMocks={false} timeZone="Asia/Kolkata" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit steps' }));
    const sheet = screen.getByRole('dialog', { name: 'Edit steps' });
    expect(within(sheet).getByText(/Saving changes to a live journey makes a new version/)).toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText('Kind of step'), { target: { value: 'tag' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add a step' }));
    expect(within(sheet).getByText('Step 6: Add or remove tags')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/journeys/j1', expect.objectContaining({ method: 'PUT' })));
    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)).definition;
    expect(sent.nodes).toHaveLength(6);
    expect(sent.nodes.find((node: { id: string }) => node.id === 'offer').position).toEqual({ x: -240, y: 420 });
  });

  it('a send-email step whose template uses personal variables says it is sent with fallbacks (M26 review issue 9)', () => {
    const personal = { ...options, templates: options.templates.map((item) => (item.id === 't2' ? { ...item, personal: true } : item)) };
    renderIn('en', <JourneyDetail initial={detail()} options={personal} canViewContacts showMocks={false} timeZone="Asia/Kolkata" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit steps' }));
    const sheet = screen.getByRole('dialog', { name: 'Edit steps' });
    expect(within(sheet).getAllByText('Personal variables are not filled here')).toHaveLength(1);
    expect(within(sheet).getByText(/Journey emails are not personalised/)).toBeInTheDocument();
  });

  it('lays out branches side by side for the canvas', () => {
    const laid = layout(definition);
    expect(laid.nodes.map((node) => [node.id, node.position])).toEqual([
      ['welcome', { x: 0, y: 0 }],
      ['wait-2d', { x: 0, y: 140 }],
      ['opened', { x: 0, y: 280 }],
      ['offer', { x: -240, y: 420 }],
      ['reminder', { x: 240, y: 420 }],
    ]);
  });

  it('a prediction condition is greyed out without scores:view, as in the segment builder (M24 review issue 3)', () => {
    const condition = { kind: 'tag', tag: 'vip', has: true } as const;
    const { unmount } = renderIn('en', <ConditionEditor condition={condition} options={{ ...options, predictions: false }} errors={{}} path="c" onChange={() => undefined} />);
    expect((screen.getByRole('option', { name: 'Prediction' }) as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByRole('option', { name: 'Tag' }) as HTMLOptionElement).disabled).toBe(false);
    unmount();
    renderIn('en', <ConditionEditor condition={condition} options={{ ...options, predictions: true }} errors={{}} path="c" onChange={() => undefined} />);
    expect((screen.getByRole('option', { name: 'Prediction' }) as HTMLOptionElement).disabled).toBe(false);
  });

  it('Arabic: right to left words from the catalogue', () => {
    renderIn('ar', <JourneyDetail initial={detail()} options={options} canViewContacts showMocks={false} timeZone="Asia/Dubai" />);
    expect(screen.getByRole('button', { name: 'إيقاف مؤقت' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'قائمة' }));
    expect(screen.getByText('نعم · 1')).toBeInTheDocument();
  });
});
