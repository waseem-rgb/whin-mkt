// @vitest-environment jsdom
// M23-03: the Images tab (the provider state, "Generate image") and one image (the AI label, the
// brand check with its reasons, Save to library hidden when blocked, the 12 formats to download)
// in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { MediaDetail, MediaSetup, StudioOverview } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { ImagesTab } from './images-tab';
import { MediaDetailView } from './media-detail';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const overview: StudioOverview = { brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' }], kinds: ['ad_copy'], languages: ['en', 'ar', 'hi'], callsToAction: [], limits: {}, can: { view: true, write: true, edit: true } };
const setup: MediaSetup = {
  image: { provider: 'practice', ready: true, location: 'this_server', allowed: true, practice: true },
  formats: [{ key: 'meta_square', width: 1080, height: 1080 }],
  aspects: [{ key: 'square', width: 1080, height: 1080 }, { key: 'story', width: 1080, height: 1920 }],
  styles: ['photo', 'flat'],
  positions: ['top', 'center', 'bottom'],
  logoPositions: ['none', 'bottom_start'],
  can: { view: true, make: true, edit: true },
};
const image: MediaDetail = {
  id: 'm1',
  brandId: 'b1',
  brandName: 'Lotus Home',
  kind: 'image',
  name: 'Season cushion',
  status: 'ready',
  provider: 'practice',
  ai: true,
  spec: { overlay: { text: 'Best ever, guaranteed', position: 'bottom' }, logo: 'none' },
  checks: { status: 'block', reasons: [{ code: 'unsupported_claim', severity: 'block', term: 'guaranteed' }, { code: 'overlay_contrast_low', severity: 'block', params: { ratio: '1.20', needed: 4.5 } }], colourShare: 0.4, contrast: '1.20', aiMark: true },
  parentId: null,
  pieceId: null,
  assetId: null,
  width: 1080,
  height: 1080,
  durationMs: null,
  error: null,
  createdBy: 'Asha',
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z',
  previewUrl: '/v1/studio/media/m1/file?variant=original&inline=1',
  can: { edit: true, aiEdit: true, library: false, archive: true },
  files: [{ variant: 'original', contentType: 'image/png', width: 1080, height: 1080, size: 1000, url: '/v1/studio/media/m1/file?variant=original' }],
};

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe('Content Studio images (M23-03)', () => {
  it('says images are practice ones and generates one, then opens it', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, image));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <ImagesTab overview={overview} setup={setup} items={[image]} timeZone="UTC" />);
    expect(screen.getByText('Practice images: drawn on this server, no account and no real AI.')).toBeTruthy();
    expect(screen.getAllByText('AI-generated').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Generate image' }));
    fireEvent.change(screen.getByLabelText(/What should the picture show/), { target: { value: 'A cushion' } });
    fireEvent.change(screen.getByLabelText('Text on the image (optional)'), { target: { value: 'New season' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Generate image' }).at(-1)!);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/content/studio/media/m1'));
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toMatchObject({ brandId: 'b1', prompt: 'A cushion', overlay: { text: 'New season', position: 'bottom' } });
  });

  it('a provider without its key cannot generate', () => {
    renderIn('en', <ImagesTab overview={overview} setup={{ ...setup, image: { ...setup.image, provider: 'openai', ready: false, practice: false } }} items={[]} timeZone="UTC" />);
    expect(screen.getByText("The image provider needs the owner's account key before it can be used.")).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Generate image' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('one image: AI label, blocked reasons, no Save to library; resizing lists the formats (Arabic)', async () => {
    const resized = { ...image, files: [...image.files, { variant: 'meta_square', contentType: 'image/png', width: 1080, height: 1080, size: 900, url: '/v1/studio/media/m1/file?variant=meta_square' }] };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(answer(200, resized)));
    renderIn('ar', <MediaDetailView media={image} setup={setup} timeZone="Asia/Dubai" />);
    expect(screen.getAllByText('مُنشأ بالذكاء الاصطناعي').length).toBeGreaterThan(0);
    expect(screen.getByText('محظور')).toBeTruthy();
    expect(screen.getByText('يتضمن النص ادعاءً لم تثبته العلامة: guaranteed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'حفظ في المكتبة' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'تغيير المقاس لكل صيغ الإعلانات' }));
    expect((await screen.findAllByText('منشور Meta مربع')).length).toBeGreaterThan(0);
  });
});
