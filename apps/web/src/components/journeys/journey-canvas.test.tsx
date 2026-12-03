// @vitest-environment jsdom
// M09-01, M09-05, M09-06 screens: the canvas (keyboard add / select / move / delete, palette, Save
// keeps positions, Check puts problems on the steps, Make live with no steps), the phone list view,
// read only for viewers, the AI chip and the starter note, the starter gallery and "Describe a journey".
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Definition, JourneyDetail as Detail, JourneyOptions, StarterList } from '@/lib/journeys';
import { WhinUiProviders } from '../whin-ui-providers';
import { addNode, connect, removeNode, TRIGGER_NODE } from './journey-canvas';
import { JourneyAiDraft } from './journey-ai-draft';
import { JourneyDetail } from './journey-detail';
import { StarterGallery } from './starter-gallery';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }), usePathname: () => '/journeys' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const options: JourneyOptions = {
  brands: [{ id: 'b1', name: 'Lotus Home' }],
  templates: [{ id: 't1', brandId: 'b1', name: 'Thanks for your enquiry (EN)', channel: 'email', category: 'service' }],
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

const definition: Definition = {
  trigger: { kind: 'form_submitted', formId: 'f1' },
  entry: { reEntry: 'never' },
  goal: null,
  start: 'welcome',
  nodes: [
    { id: 'welcome', type: 'send_email', position: { x: 0, y: 0 }, config: { templateId: 't1' } },
    { id: 'wait-3d', type: 'wait', position: { x: 0, y: 150 }, config: { mode: 'duration', amount: 3, unit: 'days', quietHours: true } },
    { id: 'opened', type: 'branch', position: { x: 0, y: 300 }, config: { condition: { kind: 'event', event: 'email_opened', happened: true } } },
    { id: 'offer', type: 'send_whatsapp', position: { x: -170, y: 460 }, config: { template: 'diwali_whatsapp_greeting_en', language: 'en' } },
  ],
  edges: [
    { from: 'welcome', to: 'wait-3d' },
    { from: 'wait-3d', to: 'opened' },
    { from: 'opened', to: 'offer', branch: 'yes' },
  ],
};
const stats = (reached: number, waiting = 0) => ({ reached, waiting, done: reached - waiting, blocked: 0, skipped: 0, failed: 0, outcomes: [] });

const detail = (change: Partial<Detail> = {}): Detail => ({
  id: 'j1',
  name: 'Diwali welcome',
  description: '',
  brand: { id: 'b1', name: 'Lotus Home' },
  campaign: null,
  status: 'draft',
  liveVersion: null,
  latestVersion: 1,
  trigger: definition.trigger,
  counts: { active: 0, completed: 0, goalMet: 0, total: 0 },
  updatedAt: '2026-12-01T10:00:00Z',
  activatedAt: null,
  origin: 'blank',
  version: 1,
  published: false,
  definition,
  steps: definition.nodes.map((node, index) => ({ node, depth: 0, branch: null, parent: null, stats: stats(index === 0 ? 5 : 0, 0) })) as unknown as Detail['steps'],
  versions: [{ version: 1, publishedAt: null, createdBy: 'Meera Marketer', createdAt: '2026-12-01T10:00:00Z', enrolments: 0 }],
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
const show = (initial: Detail, locale: Locale = 'en') => renderIn(locale, <JourneyDetail initial={initial} options={options} canViewContacts showMocks={false} timeZone="Asia/Kolkata" />);
const card = (name: RegExp) => within(screen.getByRole('group', { name: /^(Journey canvas|لوحة الرحلة)$/ })).getByRole('button', { name });

describe('Journey canvas (M09-01)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => {
    vi.unstubAllGlobals();
    push.mockReset();
  });

  it('draws the trigger and steps with their numbers; keyboard select, move, add and delete; Save keeps positions', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => answer(200, { ...detail(), definition: JSON.parse(String(init?.body)).definition }));
    vi.stubGlobal('fetch', fetchMock);
    const { container } = show(detail());
    expect(card(/^Form submitted\. Diwali gift enquiry/)).toBeInTheDocument();
    expect(screen.getByText('5 reached')).toBeInTheDocument();
    expect(container.querySelectorAll('.mkt-flow-edge')).toHaveLength(4);
    expect(container.querySelector('.mkt-flow-edge.is-yes text')?.textContent).toBe('Yes');

    // Select from the keyboard: the inspector shows the step's settings and where it goes next.
    fireEvent.keyDown(card(/^Wait\b/), { key: 'Enter' });
    const inspector = screen.getByRole('complementary', { name: 'Selected step' });
    expect(within(inspector).getByText('Step 2: Wait')).toBeInTheDocument();
    expect(within(inspector).getByLabelText('Then')).toHaveValue('opened');

    // Move with an arrow key; add a step after the selected one from the palette.
    fireEvent.keyDown(card(/^Wait\b/), { key: 'ArrowRight', shiftKey: true });
    fireEvent.click(within(screen.getByRole('group', { name: 'Steps to add' })).getByRole('button', { name: 'Send SMS' }));
    expect(screen.getByText('You have changes that are not saved.')).toBeInTheDocument();
    // Delete from the keyboard: the step before now leads to the step after.
    fireEvent.keyDown(card(/^Send email\b/), { key: 'Delete' });
    expect(within(screen.getByRole('group', { name: 'Journey canvas' })).queryByRole('button', { name: /^Send email\b/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/journeys/j1', expect.objectContaining({ method: 'PUT' })));
    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)).definition as Definition;
    expect(sent.start).toBe('wait-3d');
    expect(sent.nodes.find((node) => node.id === 'wait-3d')!.position).toEqual({ x: 50, y: 150 });
    expect(sent.nodes.find((node) => node.id === 'offer')!.position).toEqual({ x: -170, y: 610 });
    expect(sent.edges).toEqual(expect.arrayContaining([{ from: 'wait-3d', to: 'send-sms-1' }, { from: 'send-sms-1', to: 'opened' }]));
  });

  it('Check puts the problems on their steps; Make live with no steps says why', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/check'))
        return answer(200, {
          ready: false,
          problems: [
            { field: 'definition.nodes.3.config.offer.offer_code', code: 'field_required', message: 'Fill this in.', nodeId: 'offer' },
            { field: 'definition.nodes.0.config.templateId', code: 'invalid_choice', message: 'Choose one of the options.', nodeId: 'welcome' },
          ],
        });
      return answer(400, { error: { code: 'journey_not_ready', message: 'The journey is not ready to go live.', fields: [{ field: 'definition.nodes', code: 'journey_no_steps', message: 'Add at least one step.' }] } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { container } = show(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Check before going live' }));
    expect(await screen.findByText('2 things to fix before going live')).toBeInTheDocument();
    expect(screen.getByText('Step 4 (Send WhatsApp): Offer code · Fill this in.')).toBeInTheDocument();
    expect(card(/^Send WhatsApp.*To fill/)).toBeInTheDocument();
    expect(card(/^Send email.*1 to fix/)).toBeInTheDocument();
    expect(container.querySelector('[data-flow-node="welcome"]')).toHaveClass('is-invalid');

    fireEvent.click(screen.getByRole('button', { name: 'Make live' }));
    expect(await screen.findByText('Add at least one step.')).toBeInTheDocument();
  });

  it('a Viewer sees the canvas read only; a phone sees the list', () => {
    const viewer = show(detail({ canEdit: false, canActivate: false, canEnrol: false }));
    expect(screen.queryByRole('group', { name: 'Steps to add' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check before going live' })).toBeNull();
    expect(viewer.container.querySelectorAll('.mkt-flow-port')).toHaveLength(0);
    // M09 fix round 1 (CW-1): no palette, so a two-column board (the canvas gets the wide column).
    expect(viewer.container.querySelector('.journey-board.journey-board-readonly')).not.toBeNull();
    viewer.unmount();
    const editor = show(detail());
    expect(editor.container.querySelector('.journey-board')).not.toBeNull();
    expect(editor.container.querySelector('.journey-board-readonly')).toBeNull();
    editor.unmount();
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    const phone = show(detail());
    expect(screen.getByText(/On a small screen the steps show as a list/)).toBeInTheDocument();
    expect(phone.container.querySelector('.mkt-flow')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Canvas' })).toBeNull();
  });

  it('Arabic: the canvas reads right to left', () => {
    const { container } = show(detail(), 'ar');
    expect(container.querySelector('.mkt-flow')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('button', { name: 'تكبير' })).toBeInTheDocument();
    expect(container.querySelector('.mkt-flow-edge.is-yes text')?.textContent).toBe('نعم');
    expect(container.querySelector('[data-flow-node="offer"]')).toHaveStyle({ left: `${170 - 104}px` });
  });

  it('connect keeps a tree and refuses loops; remove joins the gap; add fills a free If side', () => {
    expect(connect(definition, 'offer', 'next', 'welcome')).toBe('loop');
    expect(connect(definition, 'offer', 'next', 'wait-3d')).toBe('loop');
    const moved = connect(definition, 'welcome', 'next', 'offer') as Definition;
    expect(moved.edges).toContainEqual({ from: 'welcome', to: 'offer' });
    expect(moved.edges.filter((edge) => edge.to === 'offer')).toHaveLength(1);
    expect((connect(definition, TRIGGER_NODE, 'next', 'opened') as Definition).start).toBe('opened');
    expect(removeNode(definition, 'wait-3d').edges).toContainEqual({ from: 'welcome', to: 'opened' });
    const added = addNode(definition, 'exit', 'opened');
    expect(added.definition.edges).toContainEqual({ from: 'opened', to: added.id, branch: 'no' });
  });
});

describe('Where a draft came from (M09-05, M09-06)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('an AI draft shows the AI chip with the masked sentence, confidence and what to fill; step notes in the inspector', () => {
    show(
      detail({
        origin: 'ai',
        originDetail: { prompt: 'When [phone] fills the form, send the welcome email', explanation: 'A welcome email after the form.', confidence: '0.75', reasons: ['Uses your form "Diwali gift enquiry".'], fill: ['definition.nodes.3.config.offer.offer_code'], steps: { welcome: 'Says thank you for the enquiry.' }, categories: { offer: 'marketing' } },
      }),
    );
    expect(screen.getByText('Drafted by the Journey agent')).toBeInTheDocument();
    expect(screen.getByText('What you asked: “When [phone] fills the form, send the welcome email”')).toBeInTheDocument();
    expect(screen.getByText(/Medium confidence/)).toBeInTheDocument();
    expect(screen.getByText('To fill: Step 4 (Send WhatsApp): Offer code')).toBeInTheDocument();
    expect(card(/^Send WhatsApp.*Marketing/)).toBeInTheDocument();
    fireEvent.keyDown(card(/^Send email\b/), { key: 'Enter' });
    expect(screen.getByText('Says thank you for the enquiry.')).toBeInTheDocument();
  });

  it('a starter draft lists what is left to fill', () => {
    show(detail({ origin: 'starter', originDetail: { starter: 'welcome', fill: ['Choose the welcome email template'] } }));
    expect(screen.getByText('Made from a starter journey')).toBeInTheDocument();
    expect(screen.getByText('Choose the welcome email template')).toBeInTheDocument();
  });
});

const starters: StarterList = {
  country: 'IN',
  financeLinked: false,
  canCreate: true,
  items: [
    {
      key: 'diwali',
      name: 'Diwali greetings and offer',
      summary: 'Greets your segment before Diwali.',
      expected: 'More visits in the festival week.',
      fill: ['The segment', 'The offer code'],
      trigger: 'segment_joined',
      steps: [
        { type: 'wait', category: null },
        { type: 'send_whatsapp', category: 'marketing' },
      ],
      marketing: 1,
      service: 0,
      season: { name: 'Diwali', startsOn: '2027-10-29', endsOn: '2027-10-29', approximate: true },
      sendTime: { time: '12:00', window: '10:00–21:00' },
      needsFinance: false,
      available: true,
    },
    { key: 'post_purchase', name: 'After a purchase', summary: 'Thanks the customer.', expected: 'Repeat buyers.', fill: [], trigger: 'purchase', steps: [{ type: 'send_email', category: 'service' }], marketing: 0, service: 1, season: null, sendTime: null, needsFinance: true, available: false },
  ],
};

describe('Starter gallery and Describe a journey (M09-05, M09-06)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    push.mockReset();
  });

  it('shows each starter with consent kinds, season and send time; Finance-only starter is disabled; Use makes a draft', async () => {
    const fetchMock = vi.fn(async () => answer(200, { ...detail(), id: 'j9' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <StarterGallery starters={starters} options={options} timeZone="Asia/Kolkata" />);
    expect(screen.getByText('1 marketing (needs consent)')).toBeInTheDocument();
    expect(screen.getByText(/Sends at 12:00, inside the allowed hours \(10:00–21:00\)/)).toBeInTheDocument();
    expect(screen.getByText(/Next: Diwali/)).toBeInTheDocument();
    expect(screen.getByText(/Needs the WHIN-Finance link/)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'Use this starter' });
    expect(buttons[1]).toBeDisabled();
    fireEvent.click(buttons[0]!);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Language of the draft'), { target: { value: 'hi' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make draft' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/journeys/j9'));
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/journeys/starters/diwali', expect.objectContaining({ method: 'POST', body: JSON.stringify({ brandId: 'b1', language: 'hi' }) }));
  });

  it('Arabic gallery', () => {
    renderIn('ar', <StarterGallery starters={{ ...starters, country: 'AE' }} options={options} timeZone="Asia/Dubai" />);
    expect(screen.getByRole('heading', { name: /رحلات جاهزة/ })).toBeInTheDocument();
    expect(screen.getByText(/الإمارات/)).toBeInTheDocument();
  });

  it('Describe a journey sends the sentence and opens the draft', async () => {
    const fetchMock = vi.fn(async () => answer(200, { journeyId: 'j7', runId: 'r1', confidence: '0.75', reasons: [], warnings: ['to_fill'], toFill: [{ field: 'definition.nodes.3.config.offer.offer_code', code: 'field_required', nodeId: 'offer' }], journey: detail() }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <JourneyAiDraft options={options} />);
    expect(screen.getByRole('button', { name: 'Make a draft' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your sentence'), { target: { value: 'When someone fills the Diwali form, send the welcome email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make a draft' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/journeys/j7'));
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/journeys/draft', expect.objectContaining({ method: 'POST', body: JSON.stringify({ brandId: 'b1', prompt: 'When someone fills the Diwali form, send the welcome email', language: 'en' }) }));
  });
});
