// @vitest-environment jsdom
// M05-05: "Draft with AI" — the brief form (goal and a language required), the request it sends,
// one result per language (an AI chip with confidence, reasons and the fixes; Arabic right to
// left), a language that could not be drafted with its reasons, Accept / Change / Dismiss, the run
// log, the AI draft chip in the editor, and the gallery's button.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { BrandKitRendering, Lang } from '@/lib/content';
import type { DraftResult, Preview, TemplateDetail } from '@/lib/templates';
import { WhinUiProviders } from '../whin-ui-providers';
import { TemplateDraftAi } from './template-draft-ai';
import { TemplateEditor } from './template-editor';
import { TemplatesGallery } from './templates-gallery';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }), usePathname: () => '/content/templates' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const RUN_LOG = 'Run log';
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const kit = (language: Lang): BrandKitRendering => ({
  brandId: 'b1',
  brandName: 'Lotus Home',
  version: 1,
  language,
  direction: language === 'ar' ? 'rtl' : 'ltr',
  logos: { light: null, dark: null, icon: null },
  colours: { primary: '#be185d', secondary: '#0f766e', accent: '#f59e0b', text: '#1f2937', background: '#fffbf5', buttonText: '#ffffff' },
  fonts: { heading: { key: 'arial', family: 'Arial', kind: 'web-safe', scripts: ['latin'], stack: 'Arial, sans-serif' }, body: { key: 'arial', family: 'Arial', kind: 'web-safe', scripts: ['latin'], stack: 'Arial, sans-serif' } },
  footer: null,
  voice: { configured: true, description: '', tone: { formality: 'friendly' }, href: '/settings/brand-voice' },
});
const preview = (language: Lang, text: string): Preview => ({
  body: { body: text },
  rendered: { body: text },
  html: null,
  sms: { encoding: 'gsm7', units: text.length, segments: 1, perSegment: 160, characters: text.length },
  whatsapp: null,
  variables: [],
  problems: [],
  warnings: [],
  violations: [],
  blocked: false,
  brand: kit(language),
});

const results: DraftResult[] = [
  { language: 'en', status: 'created', runId: 'r1', templateId: 't1', name: 'Season news (EN)', confidence: '0.86', reasons: ['Built on the goal and the offer in the brief.'], fixes: [], warnings: [], preview: preview('en', 'Lotus Home: something new for you. Reply STOP to opt out.') },
  { language: 'ar', status: 'created', runId: 'r2', templateId: 't2', name: 'أخبار الموسم (AR)', confidence: '0.60', reasons: ['جمل قصيرة كما يطلب أسلوب العلامة.'], fixes: ['opt_out_added'], warnings: [], preview: preview('ar', 'جديد لك هذا الموسم. للإلغاء أرسل B إلى 7726') },
  { language: 'hi', status: 'failed', runId: 'r3', reasons: [{ code: 'unsupported_claim', term: 'guaranteed' }, { code: 'language_mismatch' }] },
];

describe('Draft with AI (M05-05)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    push.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('the brief: a goal and a language are needed before anything is asked', async () => {
    renderIn('en', <TemplateDraftAi brands={[{ id: 'b1', name: 'Lotus Home' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Write drafts' }));
    expect(await screen.findByText('Say what the message should achieve.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Goal/), { target: { value: 'Bring back buyers' } });
    fireEvent.click(screen.getByLabelText('English'));
    fireEvent.click(screen.getByRole('button', { name: 'Write drafts' }));
    expect(await screen.findByText('Choose at least one language.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the brief with every chosen language; shows one result per language, the failed one with its reasons', async () => {
    fetchMock.mockResolvedValue(reply(200, { results }));
    renderIn('en', <TemplateDraftAi brands={[{ id: 'b1', name: 'Lotus Home' }]} />);
    fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'sms' } });
    fireEvent.click(screen.getByLabelText('Arabic'));
    fireEvent.click(screen.getByLabelText('Hindi'));
    fireEvent.change(screen.getByLabelText(/^Goal/), { target: { value: ' Bring back buyers ' } });
    fireEvent.change(screen.getByLabelText(/^Offer/), { target: { value: 'Code FEST20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Write drafts' }));
    await screen.findByText('Season news (EN)');
    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/templates/draft');
    expect(sent).toEqual({ brandId: 'b1', channel: 'sms', category: 'promotional', languages: ['en', 'ar', 'hi'], brief: { goal: 'Bring back buyers', offer: 'Code FEST20' } });
    // An AI chip per saved draft: confidence and reasons (the app's fix in words).
    const arabic = screen.getByRole('region', { name: 'AI draft · Arabic' });
    expect(within(arabic).getByText(/Medium confidence|Low confidence/)).toBeTruthy();
    fireEvent.click(within(arabic).getByRole('button', { name: 'Why?' }));
    expect(within(arabic).getByText("The required opt-out line was missing, so the country's standard line was added.")).toBeTruthy();
    // The failed language says why, in words.
    expect(screen.getByText('No draft in Hindi')).toBeTruthy();
    expect(screen.getByText(/guaranteed/)).toBeTruthy();
    expect(screen.getByText('The draft was not written in this language.')).toBeTruthy();
  });

  it('Accept keeps the draft, Change opens the editor, Dismiss archives; the run log opens', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/ai/runs/')) return reply(200, { id: 'r1', status: 'done', cost: '0', steps: [{ seq: 1, kind: 'model', tool: null, outcome: 'ok', outcomeCode: null, inputTokens: 10, outputTokens: 5 }, { seq: 2, kind: 'tool', tool: 'templates.draft', outcome: 'executed', outcomeCode: null, inputTokens: 0, outputTokens: 0 }] });
      return reply(200, {});
    });
    renderIn('en', <TemplateDraftAi brands={[{ id: 'b1', name: 'Lotus Home' }]} initial={results} initialChannelOfResults="sms" />);
    const english = screen.getByRole('region', { name: 'AI draft · English' });
    fireEvent.click(within(english).getByRole('button', { name: 'Keep this draft' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/templates/t1/ai-draft', expect.objectContaining({ method: 'POST', body: JSON.stringify({ decision: 'accepted' }) })));
    expect(await within(english).findByText('Kept as your draft')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('region', { name: 'AI draft · Arabic' })).getByRole('button', { name: 'Change' }));
    expect(push).toHaveBeenCalledWith('/content/templates/t2');
    fireEvent.click(within(screen.getByRole('region', { name: 'AI draft · Arabic' })).getByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByText('Dismissed: this draft was archived.')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Run log' })[0]!);
    expect((await screen.findAllByText('templates.draft')).length).toBeGreaterThan(0);
  });

  it('Arabic: the page and the Arabic draft read right to left; every word is translated', async () => {
    renderIn('ar', <TemplateDraftAi brands={[{ id: 'b1', name: 'Lotus Home' }]} initial={results} initialChannelOfResults="sms" />);
    expect(screen.getByRole('heading', { name: 'صياغة بالذكاء الاصطناعي' })).toBeTruthy();
    expect(screen.getByText('لا توجد مسودة باللغة الهندية')).toBeTruthy();
    expect(document.querySelector('[dir="rtl"]')).toBeTruthy();
  });

  it('the editor shows the AI draft chip with Accept and the run log; the gallery has the button', async () => {
    fetchMock.mockImplementation(async (url: string) => (String(url).includes('/comments') ? reply(200, { items: [] }) : reply(200, preview('en', 'x'))));
    const template = {
      id: 't1',
      name: 'Season news',
      brand: { id: 'b1', name: 'Lotus Home' },
      channel: 'sms',
      language: 'en',
      category: 'promotional',
      season: null,
      starterKey: null,
      copiedFrom: null,
      archived: false,
      sample: false,
      createdBy: 'Arjun Mehta',
      createdAt: '2026-12-02T05:00:00Z',
      version: 1,
      status: 'draft',
      latest: { version: 1, status: 'draft', note: '', savedAt: '2026-12-02T05:00:00Z', savedBy: 'Arjun Mehta', submittedBy: null, submittedAt: null, decidedBy: null, decidedAt: null, decisionReason: null, inboxRequestId: null, body: { body: 'Hello. Reply STOP to opt out.' }, warnings: [], aiDraft: { runId: 'r1', agent: 'content', confidence: '0.86', reasons: ['Built on the brief.'], fixes: ['retried'], brief: { goal: 'x' }, review: null } },
      approvedVersion: null,
      versions: [],
      preview: preview('en', 'Hello. Reply STOP to opt out.'),
      usages: [],
      approvedOnly: true,
      can: { edit: true, submit: true, withdraw: false, comment: false, duplicate: true, link: false, decideAiDraft: true, viewRun: true },
    } as TemplateDetail;
    // M05 system test: the run log button only for those who can open the run.
    const { unmount } = renderIn('en', <TemplateEditor template={{ ...template, can: { ...template.can, viewRun: false } }} timeZone="Asia/Kolkata" canEditContent />);
    expect(screen.queryByRole('button', { name: RUN_LOG })).toBeNull();
    unmount();
    renderIn('en', <TemplateEditor template={template} timeZone="Asia/Kolkata" canEditContent />);
    expect(screen.getByRole('button', { name: RUN_LOG })).toBeTruthy();
    const chip = screen.getByRole('region', { name: 'Written by the Content agent' });
    expect(within(chip).getByRole('button', { name: 'Keep this draft' })).toBeTruthy();
    expect(screen.getAllByText('AI draft').length).toBeGreaterThan(0);
    fireEvent.click(within(chip).getByRole('button', { name: 'Keep this draft' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/templates/t1/ai-draft', expect.objectContaining({ method: 'POST' })));

    renderIn('en', <TemplatesGallery list={{ canEdit: true, counts: { draft: 0, awaiting_approval: 0, approved: 0, rejected: 0 }, items: [] }} starters={null} brands={[]} query={{}} settings={null} canDraft />);
    fireEvent.click(screen.getByRole('button', { name: 'Draft with AI' }));
    expect(push).toHaveBeenCalledWith('/content/templates/draft');
  });
});
