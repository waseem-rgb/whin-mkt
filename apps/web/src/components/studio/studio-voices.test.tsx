// @vitest-environment jsdom
// M23-05: the Voice-overs tab (practice state, stock voices only, making one from text) and one
// voice-over (the player, the transcript and the AI voice label) in English and Hindi.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Media, MediaDetail, MediaSetup, StudioOverview } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { MediaDetailView } from './media-detail';
import { VoicesTab } from './voices-tab';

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
  voice: practice,
  voiceOffer: { languages: ['en', 'ar', 'hi'], voices: [{ id: 'practice-female', gender: 'female', label: 'Practice female' }, { id: 'practice-male', gender: 'male', label: 'Practice male' }], speeds: ['slow', 'normal', 'fast'], maxCharacters: 3000 },
  formats: [],
  aspects: [],
  styles: [],
  positions: [],
  logoPositions: [],
  can: { view: true, make: true, edit: true },
};
const made = {
  id: 'a1',
  brandId: 'b1',
  brandName: 'Lotus Home',
  kind: 'voice',
  name: 'Season voice',
  status: 'ready',
  provider: 'practice',
  ai: true,
  spec: { transcript: 'नया मौसम आ गया है।', language: 'hi', voice: { id: 'practice-female', gender: 'female', label: 'Practice female' }, speed: 'normal', characters: 19 },
  checks: { status: 'pass', reasons: [], aiMark: true },
  parentId: null,
  pieceId: null,
  assetId: null,
  width: null,
  height: null,
  durationMs: 1400,
  error: null,
  createdBy: 'Asha',
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z',
  previewUrl: null,
  can: { edit: false, aiEdit: false, library: false, archive: true },
  files: [{ variant: 'original', contentType: 'audio/wav', width: null, height: null, size: 22000, url: '/v1/studio/media/a1/file?variant=original' }],
} as unknown as MediaDetail;

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe('Content Studio voice-overs (M23-05)', () => {
  it('lists voice-overs, offers stock voices only and makes one from text', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, made));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <VoicesTab overview={overview} setup={setup} items={[made as Media]} scripts={[]} timeZone="UTC" />);
    expect(screen.getByText('Practice voices: soft tones made on this server, no account and no real AI voice.')).toBeTruthy();
    expect(screen.getAllByText('हिन्दी').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Make voice-over' }));
    expect(screen.getByText("Only the provider's ready-made voices. Copying a real person's voice is not offered.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Text to speak'), { target: { value: 'New season is here' } });
    expect(screen.getByText('18 of 3000 characters')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Voice'), { target: { value: 'practice-male' } });
    fireEvent.change(screen.getByLabelText('Speed'), { target: { value: 'fast' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Make voice-over' }).at(-1)!);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/content/studio/media/a1'));
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({ brandId: 'b1', text: 'New season is here', language: 'en', voice: 'practice-male', speed: 'fast' });
  });

  it('switched off: cannot make one', () => {
    renderIn('en', <VoicesTab overview={overview} setup={{ ...setup, voice: { ...practice, provider: 'off', practice: false } }} items={[]} scripts={[]} timeZone="UTC" />);
    expect(screen.getByText('Voice-overs are switched off on this server.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Make voice-over' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('one voice-over plays with its transcript and the AI voice label (Hindi)', () => {
    const { container } = renderIn('hi', <MediaDetailView media={made} setup={setup} timeZone="UTC" />);
    expect(container.querySelector('audio')?.getAttribute('src')).toBe('/api/v1/studio/media/a1/file?variant=original&inline=1');
    expect(screen.getByText('नया मौसम आ गया है।')).toBeTruthy();
    expect(screen.getByText('AI आवाज़: यह कृत्रिम आवाज़ है, कोई असली व्यक्ति नहीं।')).toBeTruthy();
    expect(screen.queryByRole('button', { name: MESSAGES.hi['studio.media.library' as keyof (typeof MESSAGES)['hi']] as string })).toBeNull();
  });
});
