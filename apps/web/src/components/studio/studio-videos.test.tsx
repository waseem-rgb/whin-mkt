// @vitest-environment jsdom
// M23-04: the Videos tab (provider state, making a video from a few lines, the status of queued
// renders) and one video (the player, the captions, the AI label) in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Media, MediaDetail, MediaSetup, StudioOverview } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { MediaDetailView } from './media-detail';
import { VideosTab } from './videos-tab';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const overview: StudioOverview = { brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' }], kinds: ['video_script'], languages: ['en', 'ar', 'hi'], callsToAction: [], limits: {}, can: { view: true, write: true, edit: true } };
const practice = { provider: 'practice', ready: true, location: 'this_server', allowed: true, practice: true };
const setup: MediaSetup = {
  image: practice,
  video: practice,
  formats: [],
  videoFormats: [
    { key: 'reel', width: 1080, height: 1920, maxSeconds: 90 },
    { key: 'banner_300x250', width: 300, height: 250, maxSeconds: 15 },
  ],
  aspects: [],
  styles: [],
  positions: [],
  logoPositions: [],
  can: { view: true, make: true, edit: true },
};
const queued: Media = {
  id: 'v1',
  brandId: 'b1',
  brandName: 'Lotus Home',
  kind: 'video',
  name: 'Diwali reel',
  status: 'queued',
  provider: 'practice',
  ai: true,
  spec: { format: 'reel' },
  checks: {},
  parentId: null,
  pieceId: null,
  assetId: null,
  width: 1080,
  height: 1920,
  durationMs: null,
  error: null,
  createdBy: 'Asha',
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z',
  previewUrl: null,
} as unknown as Media;
const ready: MediaDetail = {
  ...queued,
  status: 'ready',
  durationMs: 6000,
  checks: { status: 'pass', reasons: [], aiMark: true },
  spec: { format: 'reel', scenes: [{ onScreenText: 'Lights on', voiceover: 'Light up your home', seconds: 3 }, { onScreenText: 'Shop now', voiceover: '', seconds: 3 }] },
  previewUrl: '/v1/studio/media/v1/file?variant=poster&inline=1',
  can: { edit: false, aiEdit: false, library: true, archive: true },
  files: [{ variant: 'original', contentType: 'image/gif', width: 360, height: 640, size: 5000, url: '/v1/studio/media/v1/file?variant=original' }],
} as unknown as MediaDetail;

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe('Content Studio videos (M23-04)', () => {
  it('shows the practice state and the queued status, and makes a video from a few lines', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(201, queued));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <VideosTab overview={overview} setup={setup} items={[queued]} scripts={[]} images={[]} timeZone="UTC" />);
    expect(screen.getByText('Practice videos: drawn on this server as short animations, no account and no real AI.')).toBeTruthy();
    expect(screen.getAllByText('Queued').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Make video' }));
    fireEvent.change(screen.getByLabelText('Lines, one scene per line (up to 6)'), { target: { value: 'Lights on\nShop now' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Make video' }).at(-1)!);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/content/studio/media/v1'));
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toMatchObject({ format: 'reel', brandId: 'b1', brief: { lines: ['Lights on', 'Shop now'], secondsPerLine: 3 }, logo: true });
  });

  it('video making switched off cannot be started', () => {
    renderIn('en', <VideosTab overview={overview} setup={{ ...setup, video: { ...practice, provider: 'off', practice: false } }} items={[]} scripts={[]} images={[]} timeZone="UTC" />);
    expect(screen.getByText('Video making is switched off on this server.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Make video' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('one video plays with its captions and the AI label (Arabic)', () => {
    const { container } = renderIn('ar', <MediaDetailView media={ready} setup={setup} timeZone="UTC" />);
    expect(container.querySelector('img.studio-preview')?.getAttribute('src')).toBe('/api/v1/studio/media/v1/file?variant=original&inline=1');
    expect(screen.getByText('المشاهد والترجمة النصية')).toBeTruthy();
    expect(screen.getByText('Light up your home')).toBeTruthy();
    expect(screen.getAllByText(MESSAGES.ar['studio.media.aiLabel' as keyof (typeof MESSAGES)['ar']] as string).length).toBeGreaterThan(0);
  });

  it('a video still being made says so', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(200, { ...ready, status: 'rendering' })));
    renderIn('en', <MediaDetailView media={{ ...ready, status: 'rendering', files: [] } as MediaDetail} setup={setup} timeZone="UTC" />);
    expect(screen.getByText('The video is being made. This page updates by itself.')).toBeTruthy();
    expect(screen.getAllByText('In progress').length).toBeGreaterThan(0);
  });
});
