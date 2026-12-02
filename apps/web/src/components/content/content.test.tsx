// @vitest-environment jsdom
// M05-01 brand kit page (contrast warnings in EN/AR/HI, keep anyway with a reason, save), M05-02
// asset library (upload, search, folders), the alt text AI chip and the campaign Assets tab.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { type Asset, type AssetDetail, type BrandKitView, contrastChecks, contrastRatio, descendantsOf, folderTree, shownRatio } from '@/lib/content';
import { WhinUiProviders } from '../whin-ui-providers';
import { AltTextSuggestion, AssetDetailView } from './asset-detail';
import { AssetLibrary } from './asset-library';
import { BrandKitEditor } from './brand-kit-editor';
import { CampaignAssets } from './campaign-assets';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }), usePathname: () => '/content' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const footer = { senderName: 'Lotus Home', address: 'MG Road, Bengaluru', registration: '', unsubscribeLine: 'Unsubscribe: {{unsubscribe_link}}', legal: '' };
const colours = { primary: '#f97316', secondary: '#0ea5e9', accent: '#a3e635', text: '#1f2937', background: '#ffffff', buttonText: '#1f2937' };
const kitView = (canEdit = true, keptReason: string | null = null): BrandKitView => ({
  brand: { id: 'b1', name: 'Lotus Kids', defaultLanguage: 'en', status: 'active' },
  country: 'IN',
  version: 1,
  savedAt: '2026-10-05T05:30:00Z',
  savedBy: 'Priya Sharma',
  sample: true,
  kit: { logos: { light: null, dark: null, icon: null }, colours, fonts: { heading: 'poppins', body: 'mukta' }, footers: { en: footer } },
  logos: { light: null, dark: null, icon: null },
  contrast: contrastChecks(colours).map((check) => ({ ...check, keptReason: check.level === 'fail' ? keptReason : null })),
  warnings: [],
  footerRules: { unsubscribeRequired: true, defaultLanguage: 'en', packLanguages: ['en', 'hi'] },
  fonts: [
    { key: 'poppins', family: 'Poppins', kind: 'google', scripts: ['latin', 'devanagari'], stack: 'Poppins, Arial, sans-serif' },
    { key: 'mukta', family: 'Mukta', kind: 'google', scripts: ['devanagari', 'latin'], stack: 'Mukta, Arial, sans-serif' },
    { key: 'arial', family: 'Arial', kind: 'web-safe', scripts: ['latin', 'arabic'], stack: 'Arial, sans-serif' },
    { key: 'system', family: 'System font', kind: 'web-safe', scripts: ['latin', 'arabic', 'devanagari'], stack: 'system-ui, sans-serif' },
  ],
  canEdit,
  voiceHref: '/settings/brand-voice',
});

const asset = (extra: Partial<Asset> = {}): Asset => ({
  id: 'a1',
  name: 'Diwali hero banner',
  fileName: 'diwali-hero-banner.jpg',
  kind: 'image',
  contentType: 'image/jpeg',
  size: 15492,
  width: 1600,
  height: 900,
  colours: ['#550000'],
  tags: ['diwali', 'banner'],
  altText: {},
  brandId: 'b1',
  brandName: 'Lotus Home',
  folderId: 'f2',
  status: 'active',
  sample: true,
  createdBy: 'Priya Sharma',
  createdAt: '2026-10-01T05:30:00Z',
  updatedAt: '2026-10-01T05:30:00Z',
  usageCount: 1,
  thumbUrl: '/v1/assets/a1/file?variant=thumb&inline=1',
  canEdit: true,
  ...extra,
});

describe('contrast maths in the browser (same as the API)', () => {
  it('known pairs', () => {
    expect(shownRatio(contrastRatio('#000000', '#ffffff'))).toBe('21.00');
    expect(shownRatio(contrastRatio('#767676', '#ffffff'))).toBe('4.54');
    expect(shownRatio(contrastRatio('#777777', '#ffffff'))).toBe('4.47');
    expect(shownRatio(contrastRatio('#0000ff', '#ffffff'))).toBe('8.59');
    expect(contrastChecks(colours).find((check) => check.pair === 'primary_background')).toMatchObject({ ratio: '2.80', level: 'fail' });
  });

  it('folders: a tree in name order, and a folder never moves below itself', () => {
    const folders = [
      { id: 'c', parentId: null, name: 'Campaigns', assetCount: 0 },
      { id: 'b', parentId: null, name: 'Brand', assetCount: 0 },
      { id: 'd', parentId: 'c', name: 'Diwali', assetCount: 2 },
      { id: 'e', parentId: 'd', name: 'Week 1', assetCount: 0 },
    ];
    expect(folderTree(folders).map(({ folder, depth }) => `${depth}:${folder.name}`)).toEqual(['0:Brand', '0:Campaigns', '1:Diwali', '2:Week 1']);
    expect([...descendantsOf(folders, 'c')].sort()).toEqual(['c', 'd', 'e']);
  });
});

describe('Brand kit page (M05-01)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/render') ? reply(200, { voice: { configured: true, description: 'Playful and warm.', tone: { formality: 'friendly' }, href: '/settings/brand-voice' }, logos: { light: null, dark: null, icon: null } }) : reply(200, kitView()),
    );
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'Primary colour on the background', 'Hard to read (below AA)', 'Keep anyway', 'Easy to read (AA)', 'System font'],
    ['ar', 'اللون الأساسي على الخلفية', 'صعب القراءة (أقل من AA)', 'الإبقاء عليه رغم ذلك', 'سهل القراءة (AA)', 'خط النظام'],
    ['hi', 'बैकग्राउंड पर प्राइमरी रंग', 'पढ़ने में मुश्किल (AA से कम)', 'फिर भी रखें', 'पढ़ने में आसान (AA)', 'सिस्टम फ़ॉन्ट'],
  ] as const)('shows the contrast check in plain words (%s)', async (locale, pair, fail, keep, aa, systemFont) => {
    renderIn(locale, <BrandKitEditor view={kitView()} versions={[]} timeZone="Asia/Kolkata" />);
    expect(screen.getByText(pair)).toBeInTheDocument();
    expect(screen.getByText(fail)).toBeInTheDocument();
    expect(screen.getAllByText(/AAA|AA/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(keep)).toBeInTheDocument();
    // Body text #1f2937 on white is AAA; button text on orange passes AA.
    expect(screen.getAllByText(new RegExp(aa.replace(/[()]/g, '\\$&'))).length).toBeGreaterThan(0);
    expect(await screen.findByText('Playful and warm.')).toBeInTheDocument();
    // M05 system test: the system font's name is translated.
    expect(screen.getAllByText(new RegExp(`^${systemFont} ·`)).length).toBeGreaterThan(0);
  });

  it('a failing pair needs "keep anyway" and a reason before saving; the reason is sent', async () => {
    renderIn('en', <BrandKitEditor view={kitView()} versions={[]} timeZone="Asia/Kolkata" />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save new version' })[0]!);
    expect(await screen.findByText(/Some colour pairs are hard to read/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    fireEvent.click(screen.getByLabelText('Keep anyway'));
    fireEvent.change(screen.getByLabelText(/Why you keep it/), { target: { value: 'Brand book orange, large shapes only' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save new version' })[0]!);
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true));
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(put[0]).toBe('/api/v1/brand-kits/b1');
    const body = JSON.parse(put[1].body);
    expect(body.contrastKeep).toEqual([{ pair: 'primary_background', reason: 'Brand book orange, large shapes only' }]);
    // Empty footers are left out; the English one is sent.
    expect(Object.keys(body.kit.footers)).toEqual(['en']);
  });

  it('colours: a typed hex updates the check at once; a bad code is said, not checked', () => {
    renderIn('en', <BrandKitEditor view={kitView()} versions={[]} timeZone="Asia/Kolkata" />);
    fireEvent.change(screen.getByLabelText('Primary'), { target: { value: '#1d4ed8' } });
    fireEvent.change(screen.getByLabelText('Button text'), { target: { value: '#ffffff' } });
    expect(screen.queryByText('Hard to read (below AA)')).toBeNull();
    fireEvent.change(screen.getByLabelText('Background'), { target: { value: 'white' } });
    expect(screen.getAllByText('Enter a hex code, for example #1d4ed8.').length).toBeGreaterThan(0);
    expect(screen.getByText('Fix the colour codes above to see the check.')).toBeInTheDocument();
  });

  it('read only for a Viewer: no save, fields locked; the kept reason and the history show', () => {
    renderIn(
      'en',
      <BrandKitEditor
        view={kitView(false, 'Brand book orange')}
        versions={[{ version: 2, savedAt: '2026-10-06T05:30:00Z', savedBy: 'Priya Sharma', note: 'Orange kept', restoredFrom: null, contrastKept: [{ pair: 'primary_background', ratio: '2.80', reason: 'Brand book orange' }], changes: [{ path: 'colours.primary', before: '#1d4ed8', after: '#f97316' }] }, { version: 1, savedAt: '2026-10-05T05:30:00Z', savedBy: 'Priya Sharma', note: '', restoredFrom: null, contrastKept: [], changes: [{ path: 'colours.primary', before: null, after: '#1d4ed8' }] }]}
        timeZone="Asia/Kolkata"
      />,
    );
    expect(screen.queryByRole('button', { name: 'Save new version' })).toBeNull();
    expect(screen.getByText(/You can read this brand kit/)).toBeInTheDocument();
    expect(screen.getByText(/Version 2 · Colours · Primary/)).toBeInTheDocument();
    expect(screen.getByText(/Version 1 · first version/)).toBeInTheDocument();
    expect(screen.getByText(/Kept: Primary colour on the background 2.80 : 1 — Brand book orange/)).toBeInTheDocument();
    expect((screen.getByLabelText('Primary') as HTMLInputElement).readOnly).toBe(true);
  });

  it('the preview card shows the footer with the unsubscribe link, in the chosen language, falling back to the main one', () => {
    renderIn('en', <BrandKitEditor view={kitView()} versions={[]} timeZone="Asia/Kolkata" />);
    const preview = screen.getByLabelText('How an email or page looks with this kit');
    expect(within(preview).getByText('Unsubscribe')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Preview language'), { target: { value: 'ar' } });
    expect(screen.getByText('The English footer is shown: there is none in this language.')).toBeInTheDocument();
  });
});

describe('Asset library (M05-02)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    push.mockReset();
    refresh.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const folders = [
    { id: 'f1', parentId: null, name: 'Campaigns', assetCount: 0 },
    { id: 'f2', parentId: 'f1', name: 'Diwali 2026', assetCount: 1 },
  ];
  const library = (locale: Locale = 'en', extra: Partial<Parameters<typeof AssetLibrary>[0]> = {}) =>
    renderIn(locale, <AssetLibrary list={{ items: [asset()], tags: ['banner', 'diwali'], canEdit: true, canManageFolders: true }} folders={folders} canManageFolders brands={[{ id: 'b1', name: 'Lotus Home' }]} brandScoped={false} query={{}} {...extra} />);

  it.each([
    ['en', 'Asset library', 'Used in 1', 'Not in a folder'],
    ['ar', 'مكتبة الملفات', 'مستخدم في 1', 'خارج المجلدات'],
    ['hi', 'एसेट लाइब्रेरी', '1 जगह इस्तेमाल', 'किसी फ़ोल्डर में नहीं'],
  ] as const)('lists assets with folders and filters (%s)', (locale, title, used, none) => {
    library(locale);
    expect(screen.getByRole('heading', { name: new RegExp(title) })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Diwali hero banner/ }).getAttribute('href')).toBe('/content/assets/a1');
    expect(screen.getByText(used)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: none })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Diwali 2026/ })).toBeInTheDocument();
  });

  it('search and filters go into the address; folder selection too', async () => {
    library();
    fireEvent.change(screen.getByLabelText('Search assets'), { target: { value: 'banner' } });
    await waitFor(() => expect(push).toHaveBeenCalledWith('/content?q=banner'), { timeout: 2000 });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'image' } });
    expect(push).toHaveBeenLastCalledWith('/content?type=image');
    fireEvent.click(screen.getByRole('button', { name: /Diwali 2026/ }));
    expect(push).toHaveBeenLastCalledWith('/content?folder=f2');
  });

  it('upload: sends the file as base64 with brand, folder and tags, then opens the asset', async () => {
    fetchMock.mockImplementation(async () => reply(201, { ...asset({ id: 'new1', name: 'Sofa' }), renditions: [], usage: [], canDelete: true }));
    library('en', { query: { folder: 'f2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    const dialog = await screen.findByRole('dialog');
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'sofa.png', { type: 'image/png' });
    fireEvent.change(within(dialog).getByLabelText('Choose a file'), { target: { files: [file] } });
    fireEvent.change(within(dialog).getByLabelText(/Tags/), { target: { value: 'sofa, Living Room' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/content/assets/new1'));
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body).toMatchObject({ fileName: 'sofa.png', name: 'sofa', folderId: 'f2', brandId: null, tags: ['sofa', 'Living Room'] });
    expect(body.content).toBe('iVBORw==');
  });

  it('upload refused: the API message is shown', async () => {
    fetchMock.mockImplementation(async () => reply(400, { error: { code: 'asset_svg_unsafe', message: 'This SVG contains scripts, event handlers or links to other files, so it was refused.', fields: [] } }));
    library();
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Choose a file'), { target: { files: [new File(['<svg><script/></svg>'], 'logo.svg', { type: 'image/svg+xml' })] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await within(dialog).findByText(/This SVG contains scripts/)).toBeInTheDocument();
  });

  it('folders: new folder inside the selected one; a folder cannot move below itself', async () => {
    fetchMock.mockImplementation(async () => reply(201, { id: 'f3', parentId: 'f2', name: 'Week 1' }));
    library('en', { query: { folder: 'f1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    let dialog = await screen.findByRole('dialog');
    const options = within(dialog).getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['Top level']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Folder name/), { target: { value: 'Week 1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ name: 'Week 1', parentId: 'f1' });
  });

  it('Viewer: no upload and no folder buttons', () => {
    renderIn('en', <AssetLibrary list={{ items: [], tags: [], canEdit: false, canManageFolders: false }} folders={folders} canManageFolders={false} brands={[]} brandScoped={false} query={{}} />);
    expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New folder' })).toBeNull();
    expect(screen.getByText('Files uploaded by your team show here.')).toBeInTheDocument();
  });

  it('asset page: sizes per channel, "Used in", and delete is blocked while used', () => {
    const detail: AssetDetail = {
      ...asset(),
      renditions: [
        { variant: 'original', contentType: 'image/jpeg', width: 1600, height: 900, size: 15492, url: '/v1/assets/a1/file?variant=original' },
        { variant: 'whatsapp', contentType: 'image/jpeg', width: 800, height: 418, size: 5000, url: '/v1/assets/a1/file?variant=whatsapp' },
      ],
      usage: [{ type: 'campaign', id: 'c1', slot: 'asset', label: 'Diwali offer', href: '/campaigns/c1?tab=assets' }],
      canDelete: false,
    };
    fetchMock.mockImplementation(async () => reply(200, { items: [] }));
    renderIn('en', <AssetDetailView asset={detail} folders={folders} brands={[{ id: 'b1', name: 'Lotus Home' }]} brandScoped={false} timeZone="Asia/Kolkata" />);
    expect(screen.getByText('WhatsApp (800 × 418)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Diwali offer' }).getAttribute('href')).toBe('/campaigns/c1?tab=assets');
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText(/cannot be deleted. Archive it instead/).length).toBeGreaterThan(0);
  });
});

describe('AI alt text chip (M05-02)', () => {
  const fetchMock = vi.fn();
  afterEach(() => vi.unstubAllGlobals());

  it('suggest → the three texts with confidence; Change edits them; Accept saves', async () => {
    const proposed = { id: 's1', agent: 'content', agentName: 'Content agent', proposed: { en: 'Marketing image: Sofa', ar: 'صورة تسويقية: Sofa', hi: 'मार्केटिंग इमेज: Sofa' }, confidence: '0.72', reasons: [{ code: 'name' }], status: 'proposed', finalValue: null, undoSecondsLeft: 0 };
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('/api/v1/ai/suggestions?')) return reply(200, { items: [] });
      if (String(url).endsWith('/alt-text/suggest')) return reply(200, proposed);
      if (String(url).endsWith('/change')) return reply(200, { ...proposed, status: 'changed', finalValue: JSON.parse(String(init?.body)).value, undoSecondsLeft: 30 });
      return reply(404, {});
    });
    vi.stubGlobal('fetch', fetchMock);
    const changed = vi.fn();
    renderIn('en', <AltTextSuggestion assetId="a1" canEdit onChanged={changed} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Suggest alt text with AI' }));
    expect(await screen.findByText('Marketing image: Sofa')).toBeInTheDocument();
    expect(screen.getByText('صورة تسويقية: Sofa')).toBeInTheDocument();
    expect(screen.getByText(/Medium confidence/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('English'), { target: { value: 'A blue sofa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save these texts' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/change'))!;
    expect(JSON.parse(call[1].body).value.en).toBe('A blue sofa');
  });

  it('agent off: the API message is shown', async () => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => (String(url).endsWith('/suggest') ? reply(409, { error: { code: 'agent_off', message: 'The Content agent is switched off.', fields: [] } }) : reply(200, { items: [] })));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AltTextSuggestion assetId="a1" canEdit onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Suggest alt text with AI' }));
    expect(await screen.findByText('The Content agent is switched off.')).toBeInTheDocument();
  });
});

describe('Campaign Assets tab (M05-02)', () => {
  const fetchMock = vi.fn();
  afterEach(() => vi.unstubAllGlobals());

  it('lists the attached assets; Add from the library attaches one of the campaign’s brand', async () => {
    let attached = [asset()];
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url) === '/api/v1/campaigns/c1/assets' && init?.method === 'POST') {
        attached = [...attached, asset({ id: 'a2', name: 'Diya pattern' })];
        return reply(200, { attached: true });
      }
      if (String(url) === '/api/v1/campaigns/c1/assets') return reply(200, { items: attached, canEdit: true, brandId: 'b1' });
      if (String(url).startsWith('/api/v1/assets')) return reply(200, { items: [asset(), asset({ id: 'a2', name: 'Diya pattern' }), asset({ id: 'a3', name: 'Kids logo', brandId: 'b2', brandName: 'Lotus Kids' })] });
      return reply(404, {});
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <CampaignAssets campaignId="c1" />);
    expect(await screen.findByRole('link', { name: /Diwali hero banner/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add from the library' }));
    const dialog = await screen.findByRole('dialog');
    // Already attached and other brands' assets are not offered.
    const pick = await within(dialog).findByRole('button', { name: /Diya pattern/ });
    expect(within(dialog).queryByRole('button', { name: /Kids logo/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Diwali hero banner/ })).toBeNull();
    fireEvent.click(pick);
    expect(await screen.findByRole('link', { name: /Diya pattern/ })).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(JSON.parse(post[1].body)).toEqual({ assetId: 'a2' });
  });

  it('read only: no Add or Remove', async () => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => reply(200, { items: [], canEdit: false, brandId: null }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <CampaignAssets campaignId="c1" />);
    expect(await screen.findByText('لا توجد ملفات بعد')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إضافة من المكتبة' })).toBeNull();
  });
});
