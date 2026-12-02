// @vitest-environment jsdom
// M05-03 templates (gallery filters and starters, the editor with its live preview in EN/AR/HI,
// variables, the company setting) and M05-04 approval (the Inbox review with preview, checks and
// changes; Reject needs a reason) and comments (thread, reply, change within 5 minutes).
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { BrandKitRendering, Lang } from '@/lib/content';
import type { InboxDetail as Detail } from '@/lib/inbox';
import type { Comment, Preview, StarterList, TemplateDetail, TemplateList, TemplateReview } from '@/lib/templates';
import { InboxDetail } from '../inbox/inbox-detail';
import { WhinUiProviders } from '../whin-ui-providers';
import { TemplateComments } from './template-comments';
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
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const brand = (language: Lang): BrandKitRendering => ({
  brandId: 'b1',
  brandName: 'Lotus Home',
  version: 2,
  language,
  direction: language === 'ar' ? 'rtl' : 'ltr',
  logos: { light: null, dark: null, icon: null },
  colours: { primary: '#be185d', secondary: '#0f766e', accent: '#f59e0b', text: '#1f2937', background: '#fffbf5', buttonText: '#ffffff' },
  fonts: { heading: { key: 'arial', family: 'Arial', kind: 'web-safe', scripts: ['latin'], stack: 'Arial, sans-serif' }, body: { key: 'arial', family: 'Arial', kind: 'web-safe', scripts: ['latin'], stack: 'Arial, sans-serif' } },
  footer: { senderName: 'Lotus Home', address: 'MG Road', registration: '', unsubscribeLine: 'Unsubscribe: {{unsubscribe_link}}', legal: '', language, fallback: false },
  voice: { configured: true, description: '', tone: { formality: 'friendly' }, href: '/settings/brand-voice' },
});

const preview = (language: Lang, rendered: Record<string, string>, extra: Partial<Preview> = {}): Preview => ({
  body: { body: rendered.body ?? '', buttons: [{ type: 'quick_reply', text: 'Stop offers', url: '' }] },
  rendered,
  html: null,
  sms: null,
  whatsapp: { header: [], body: [{ position: 1, variable: 'first_name' }], metaHeader: '', metaBody: 'Hello {{1}}' },
  variables: ['first_name'],
  problems: [],
  warnings: [],
  violations: [],
  blocked: false,
  brand: brand(language),
  ...extra,
});

const detail = (language: Lang, extra: Partial<TemplateDetail> = {}): TemplateDetail => {
  const body = { header: 'Happy Diwali', body: 'Hello {{first_name|there}}, lamps are in.', footer: 'Reply Stop offers to opt out', buttons: [{ type: 'quick_reply' as const, text: 'Stop offers', url: '' }] };
  return {
    id: 't1',
    name: 'Diwali WhatsApp',
    brand: { id: 'b1', name: 'Lotus Home' },
    channel: 'whatsapp',
    language,
    category: 'promotional',
    season: 'diwali',
    starterKey: null,
    copiedFrom: null,
    archived: false,
    sample: false,
    createdBy: 'Arjun Mehta',
    createdAt: '2026-11-30T05:00:00Z',
    version: 1,
    status: 'draft',
    latest: { version: 1, status: 'draft', note: '', savedAt: '2026-11-30T05:00:00Z', savedBy: 'Arjun Mehta', submittedBy: null, submittedAt: null, decidedBy: null, decidedAt: null, decisionReason: null, inboxRequestId: null, body, warnings: [] },
    approvedVersion: null,
    versions: [{ version: 1, status: 'draft', note: '', savedAt: '2026-11-30T05:00:00Z', savedBy: 'Arjun Mehta', submittedBy: null, submittedAt: null, decidedBy: null, decidedAt: null, decisionReason: null, inboxRequestId: null }],
    preview: preview(language, { header: 'Happy Diwali', body: 'Hello Sam, lamps are in.', footer: 'Reply Stop offers to opt out' }),
    usages: [],
    approvedOnly: true,
    can: { edit: true, submit: true, withdraw: false, comment: true, duplicate: true, link: true },
    ...extra,
  };
};

describe('Template gallery (M05-03)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    push.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const list: TemplateList = {
    canEdit: true,
    counts: { draft: 1, awaiting_approval: 0, approved: 1, rejected: 0 },
    items: [
      { id: 't1', name: 'Diwali WhatsApp', brand: { id: 'b1', name: 'Lotus Home' }, channel: 'whatsapp', language: 'en', category: 'promotional', season: 'diwali', version: 2, status: 'draft', approvedVersion: 1, savedAt: '2026-11-30T05:00:00Z', sample: true, snippet: { title: 'Happy Diwali', text: 'Hello Sam' }, colours: { primary: '#be185d', background: '#ffffff', text: '#1f2937' } },
      { id: 't2', name: 'رمضان', brand: { id: 'b1', name: 'Lotus Home' }, channel: 'sms', language: 'ar', category: 'promotional', season: null, version: 1, status: 'approved', approvedVersion: 1, savedAt: '2026-11-30T05:00:00Z', sample: false, snippet: { title: '', text: 'رمضان كريم' }, colours: { primary: '#be185d', background: '#ffffff', text: '#1f2937' } },
    ],
  };

  it('shows the templates with status, channel and language; filters change the address; the setting saves', async () => {
    fetchMock.mockResolvedValue(reply(200, { approvedOnly: false, canEdit: true }));
    renderIn('en', <TemplatesGallery list={list} starters={null} brands={[{ id: 'b1', name: 'Lotus Home' }]} query={{}} settings={{ approvedOnly: true, canEdit: true }} />);
    const card = screen.getByRole('link', { name: /Diwali WhatsApp/ });
    expect(card).toHaveAttribute('href', '/content/templates/t1');
    expect(within(card).getByText('Draft')).toBeTruthy();
    expect(within(card).getByText('version 1 approved', { exact: false })).toBeTruthy();
    expect(within(screen.getByRole('link', { name: /رمضان/ })).getByLabelText('Preview of رمضان')).toHaveAttribute('dir', 'rtl');
    fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'sms' } });
    expect(push).toHaveBeenCalledWith('/content/templates?channel=sms');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'approved' } });
    expect(push).toHaveBeenCalledWith('/content/templates?status=approved');
    fireEvent.click(screen.getByRole('button', { name: 'Starters' }));
    expect(push).toHaveBeenCalledWith('/content/templates?tab=starters');
    fireEvent.click(screen.getByLabelText('Only approved content can be scheduled'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/content-settings', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ approvedOnly: false }) })));
  });

  it('a starter: preview for a brand, then "Use this starter" makes our own Draft', async () => {
    const starters: StarterList = {
      country: 'IN',
      canEdit: true,
      previewBrand: { id: 'b1', name: 'Lotus Home' },
      seasons: [{ id: 'diwali', name: { en: 'Diwali', ar: 'ديوالي', hi: 'दीपावली' } }],
      items: [{ key: 'in-diwali-sms-hi', season: 'diwali', seasonName: { en: 'Diwali', ar: 'ديوالي', hi: 'दीपावली' }, channel: 'sms', language: 'hi', category: 'promotional', snippet: { title: '', text: 'शुभ दीपावली' } }],
    };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/duplicate')) return reply(201, { ...detail('hi'), id: 't9', name: init?.body ? JSON.parse(String(init.body)).name : '' });
      return reply(200, { preview: preview('hi', { body: 'शुभ दीपावली Lotus Home' }, { sms: { encoding: 'ucs2', units: 40, segments: 1, perSegment: 70, characters: 40 } }) });
    });
    renderIn('hi', <TemplatesGallery list={list} starters={starters} brands={[{ id: 'b1', name: 'Lotus Home' }]} query={{ tab: 'starters' }} settings={{ approvedOnly: true, canEdit: false }} />);
    expect(screen.getByText(MESSAGES.hi['templates.setting.isOn'])).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /दीपावली के लिए/ }));
    await waitFor(() => expect(screen.getByText('शुभ दीपावली Lotus Home')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/templates/starters/in-diwali-sms-hi?brand=b1', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: MESSAGES.hi['templates.starter.use'] }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/content/templates/t9'));
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/duplicate'))!;
    expect(JSON.parse(String(call[1].body))).toMatchObject({ brandId: 'b1', name: 'दीपावली के लिए एसएमएस' });
  });
});

describe('Template editor (M05-03, M05-04)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    refresh.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'Message', 'ltr', 'Hello Sam, lamps are in.'],
    ['ar', 'الرسالة', 'rtl', 'مرحبًا سارة'],
    ['hi', 'संदेश', 'ltr', 'नमस्ते अनन्या'],
  ] as const)('%s: typing updates the live preview from the API (the template language decides the direction)', async (locale, bodyLabel, dir, shown) => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/comments')) return reply(200, { items: [], canComment: true });
      return reply(200, preview(locale, { header: 'x', body: shown, footer: '' }));
    });
    renderIn(locale, <TemplateEditor template={detail(locale)} timeZone="Asia/Kolkata" canEditContent />);
    const textarea = screen.getByRole('textbox', { name: new RegExp(`^${bodyLabel}`) }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Hello {{first_name}}' } });
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/v1/templates/preview' && String(init.body).includes('Hello {{first_name}}'))).toBe(true));
    await waitFor(() => expect(screen.getByText(shown)).toBeTruthy());
    expect(screen.getByLabelText(MESSAGES[locale]['templates.preview.label'])).toHaveAttribute('dir', dir);
  });

  it('variables are inserted where you type; Submit waits until the change is saved; Save makes a new version', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/comments')) return reply(200, { items: [], canComment: true });
      if (init?.method === 'PUT') return reply(200, { ...detail('en'), version: 2 });
      return reply(200, preview('en', { body: 'x' }));
    });
    renderIn('en', <TemplateEditor template={detail('en')} timeZone="Asia/Kolkata" canEditContent />);
    const submit = screen.getByRole('button', { name: 'Submit for approval' });
    expect(submit).not.toBeDisabled();
    const textarea = screen.getByRole('textbox', { name: /^Message/ }) as HTMLTextAreaElement;
    fireEvent.focus(textarea);
    textarea.setSelectionRange(0, 0);
    fireEvent.click(screen.getByRole('button', { name: 'Insert Offer code' }));
    expect(textarea.value.startsWith('{{offer_code}}Hello')).toBe(true);
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(put[0]).toBe('/api/v1/templates/t1');
    expect(JSON.parse(String(put[1].body)).body.body).toContain('{{offer_code}}');
    expect(screen.getByText('Saved as version 2 (a Draft).')).toBeTruthy();
  });

  it('a rejected template shows the reason; an approved version in use is named; a Viewer reads only', () => {
    fetchMock.mockResolvedValue(reply(200, { items: [], canComment: false }));
    const rejected = detail('en', {
      status: 'rejected',
      approvedVersion: 1,
      version: 2,
      latest: { ...detail('en').latest, version: 2, status: 'rejected', decidedBy: 'Kavya Nair', decidedAt: '2026-11-30T06:00:00Z', decisionReason: 'Add the end date.' },
      can: { edit: false, submit: false, withdraw: false, comment: false, duplicate: false, link: false },
      usages: [{ id: 'u1', version: 1, versionStatus: 'approved', type: 'activity', targetId: 'a1', variant: null, campaign: { id: 'c1', name: 'Diwali offer' }, label: 'Diwali broadcast', targetStatus: 'completed' }],
    });
    renderIn('en', <TemplateEditor template={rejected} timeZone="Asia/Kolkata" canEditContent={false} />);
    expect(screen.getByText('Add the end date.')).toBeTruthy();
    expect(screen.getByText('Version 1 · Approved')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull();
    expect((screen.getByRole('textbox', { name: /^Message/ }) as HTMLTextAreaElement).readOnly).toBe(true);
  });
});

describe('Content approval in the Inbox (M05-04)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const request: Detail = {
    id: 'r1',
    type: 'content.approval',
    typeName: 'Content approval',
    title: 'Diwali WhatsApp · v2',
    record: { type: 'content_item', id: 't1', label: 'Lotus Home · Diwali WhatsApp · v2' },
    requestedBy: { type: 'user', id: 'u1', name: 'Arjun Mehta', agentName: null },
    requestedAt: '2026-11-30T10:00:00.000Z',
    status: 'awaiting_approval',
    risk: 'normal',
    sample: false,
    audienceSize: null,
    spend: null,
    confidence: null,
    before: { version: 1 },
    after: { name: 'Diwali WhatsApp', version: 2 },
    fields: [{ key: 'version', label: 'Version', before: 1, after: 2 }],
    reasons: [{ code: 'content_change', text: 'A change to approved content (version 1 is approved).' }],
    history: [],
    decidedBy: null,
    decidedAt: null,
    appliedAt: null,
    can: { approve: true, sendBack: true, reject: true, resubmit: false, withdraw: false },
    approveBlocker: null,
    rejectNeedsComment: true,
  };

  it('shows the preview, the checks and what changed since the approved version; Reject needs a reason', async () => {
    const review: TemplateReview = {
      ...detail('en'),
      ...detail('en').latest,
      version: 2,
      status: 'awaiting_approval',
      approvedVersion: 1,
      preview: preview('en', { header: 'Happy Diwali', body: 'Hello Sam, gifts are in.', footer: '' }, { warnings: [{ code: 'whatsapp_opt_out_button_missing' }] }),
      changes: [{ field: 'body', before: 'Hello {{first_name}}, lamps are in.', after: 'Hello {{first_name}}, gifts are in.' }],
    };
    fetchMock.mockImplementation(async (url: string) => (String(url).includes('/review') ? reply(200, review) : reply(400, { error: { code: 'validation_failed', message: 'x', fields: [] } })));
    renderIn('en', <InboxDetail request={request} format={{ numberFormat: 'international', timeZone: 'Asia/Kolkata' }} />);
    await waitFor(() => expect(screen.getByText('Hello Sam, gifts are in.')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/templates/t1/versions/2/review', expect.anything());
    expect(screen.getByText('Changed since version 1 (approved)')).toBeTruthy();
    expect(screen.getByText('Hello {{first_name}}, gifts are in.')).toBeTruthy();
    expect(screen.getByText(MESSAGES.en['templates.warning.whatsappOptOut'])).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the template' })).toHaveAttribute('href', '/content/templates/t1');
    // Reject without a reason: refused here, nothing is sent.
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(await within(dialog).findByText('Say why it is rejected.')).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/reject'))).toBe(false);
  });
});

describe('Comments (M05-04)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const comment = (extra: Partial<Comment>): Comment => ({ id: 'c1', version: 1, parentId: null, body: 'Warmer greeting?', author: { id: 'u2', name: 'Kavya Nair' }, createdAt: '2026-11-30T05:00:00Z', editedAt: null, canEdit: false, editableUntil: null, replies: [], ...extra });

  it('a thread with replies; add, reply and change your own comment within 5 minutes', async () => {
    let items: Comment[] = [comment({ replies: [comment({ id: 'c2', parentId: 'c1', body: 'Done.', author: { id: 'u1', name: 'Arjun Mehta' }, canEdit: true })] })];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const sent = JSON.parse(String(init.body));
        items = [...items, comment({ id: 'c3', body: sent.body, author: { id: 'u1', name: 'Arjun Mehta' }, canEdit: true })];
        return reply(201, items.at(-1));
      }
      if (init?.method === 'PATCH') return reply(200, comment({ id: 'c2', body: 'Done, shorter now.' }));
      return reply(200, { items, canComment: true });
    });
    renderIn('en', <TemplateComments templateId="t1" versions={[1]} current={1} canComment timeZone="Asia/Kolkata" />);
    expect(await screen.findByText('Warmer greeting?')).toBeTruthy();
    expect(screen.getByText('Done.')).toBeTruthy();
    // Only the own, fresh comment can be changed.
    expect(screen.getAllByRole('button', { name: 'Change' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Send comment' }));
    expect(await screen.findByText('Write a comment first.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Add a comment/), { target: { value: 'Looks good to me.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send comment' }));
    expect(await screen.findByText('Looks good to me.')).toBeTruthy();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(JSON.parse(String(post[1].body))).toEqual({ version: 1, body: 'Looks good to me.' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0]!);
    fireEvent.change(screen.getByLabelText('Reply to Kavya Nair'), { target: { value: 'Agreed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').at(-1)![1].body).toContain('"parentId":"c1"'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Change' })[0]!);
    fireEvent.change(screen.getByLabelText('Your comment'), { target: { value: 'Done, shorter now.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save comment' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/templates/t1/comments/c2', expect.objectContaining({ method: 'PATCH' })));
  });

  it('Viewers read only', async () => {
    fetchMock.mockResolvedValue(reply(200, { items: [comment({})], canComment: false }));
    renderIn('ar', <TemplateComments templateId="t1" versions={[1]} current={1} canComment={false} timeZone="Asia/Dubai" />);
    expect(await screen.findByText('Warmer greeting?')).toBeTruthy();
    expect(screen.queryByRole('button', { name: MESSAGES.ar['templates.comments.send'] })).toBeNull();
    expect(screen.getByText(MESSAGES.ar['templates.comments.readOnly'])).toBeTruthy();
  });
});
