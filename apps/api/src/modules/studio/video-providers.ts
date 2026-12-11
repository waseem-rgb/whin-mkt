// M23-04: video providers, adapters behind MEDIA_VIDEO_PROVIDER (media-config.ts).
// - practice: renders an animated GIF here from the frames the studio draws (one frame per scene:
//   brand colours, on-screen text, captions, logo, the AI mark). No network, no account; a nominal
//   price so budgets can be tested.
// - shotstack (Shotstack Edit API) and creatomate (Creatomate): live adapters for MP4, written but
//   untested (no paid accounts while building); they need the owner's key and are refused without
//   it. Both render in the cloud outside India, so the company's data region rule applies.
// The studio draws every frame itself (video-frames.ts), so the AI mark and captions are the same
// whatever the provider: a live provider only turns the frames and their timings into an MP4.
import sharp from 'sharp';
import type { ProcessingLocation } from '../tenant/data-region.js';
import { MediaProviderError } from './image-providers.js';
import type { MediaConfig, VideoProviderName } from './media-config.js';

export type Frame = { png: Buffer; seconds: number };
export type RenderedVideo = { data: Buffer; contentType: 'image/gif' | 'video/mp4' };

export interface VideoProvider {
  readonly id: Exclude<VideoProviderName, 'off'>;
  readonly model: string;
  readonly location: ProcessingLocation;
  /** USD for a render of this many seconds (decimal string). */
  price(seconds: number): string;
  /** The practice provider draws small frames (a preview size); live ones the full size. */
  readonly scale: number;
  ready(): boolean;
  render(frames: Frame[], size: { width: number; height: number }): Promise<RenderedVideo>;
}

const money = (n: number) => (Math.ceil(n * 10_000) / 10_000).toFixed(4);

/** Frames joined into an animated GIF on this server. */
export class PracticeVideoProvider implements VideoProvider {
  readonly id = 'practice' as const;
  readonly model = 'practice-gif-1';
  readonly location: ProcessingLocation = 'this_server';
  readonly scale = 1 / 3;
  /** Tests only: fail this many renders first (the retry path). */
  failNext = 0;
  price(seconds: number) {
    return money(0.01 + seconds * 0.0005);
  }
  ready() {
    return true;
  }
  async render(frames: Frame[]): Promise<RenderedVideo> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new MediaProviderError('practice render failed (test)');
    }
    // One scene: the frame is shown twice (half the time each), so it is still an animation.
    const shown = frames.length === 1 ? [{ ...frames[0]!, seconds: frames[0]!.seconds / 2 }, { ...frames[0]!, seconds: frames[0]!.seconds / 2 }] : frames;
    const data = await sharp(
      shown.map((frame) => frame.png),
      { join: { animated: true } },
    )
      .gif({ delay: shown.map((frame) => Math.round(Math.min(65_000, frame.seconds * 1000))), loop: 0, effort: 3 })
      .toBuffer();
    return { data, contentType: 'image/gif' };
  }
}

/** Shotstack Edit API (MP4). Live; needs MEDIA_SHOTSTACK_API_KEY. Untested without an account. */
export class ShotstackVideoProvider implements VideoProvider {
  readonly id = 'shotstack' as const;
  readonly model = 'shotstack-edit-v1';
  readonly location: ProcessingLocation = 'us';
  readonly scale = 1;
  constructor(private readonly key: string | undefined) {}
  price(seconds: number) {
    return money(Math.max(1, seconds / 60) * 0.4);
  }
  ready() {
    return Boolean(this.key);
  }
  async render(frames: Frame[], size: { width: number; height: number }): Promise<RenderedVideo> {
    // Frames go inline as data URIs; Shotstack fetches assets by URL in production set-ups, which
    // needs a public bucket — to be decided with the owner when the account is opened (WD-322).
    let start = 0;
    const clips = frames.map((frame) => {
      const clip = { asset: { type: 'image', src: `data:image/png;base64,${frame.png.toString('base64')}` }, start, length: frame.seconds };
      start += frame.seconds;
      return clip;
    });
    const headers = { 'x-api-key': this.key!, 'Content-Type': 'application/json' };
    const queued = await fetch('https://api.shotstack.io/edit/v1/render', { method: 'POST', headers, body: JSON.stringify({ timeline: { tracks: [{ clips }] }, output: { format: 'mp4', size } }), signal: AbortSignal.timeout(60_000) });
    if (!queued.ok) throw new MediaProviderError(`shotstack ${queued.status}`);
    const id = ((await queued.json()) as { response?: { id?: string } }).response?.id;
    if (!id) throw new MediaProviderError('shotstack no id');
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const status = (await (await fetch(`https://api.shotstack.io/edit/v1/render/${id}`, { headers, signal: AbortSignal.timeout(30_000) })).json()) as { response?: { status?: string; url?: string } };
      if (status.response?.status === 'done' && status.response.url) {
        const file = await fetch(status.response.url, { signal: AbortSignal.timeout(60_000) });
        return { data: Buffer.from(await file.arrayBuffer()), contentType: 'video/mp4' };
      }
      if (status.response?.status === 'failed') throw new MediaProviderError('shotstack failed');
    }
    throw new MediaProviderError('shotstack timed out');
  }
}

/** Creatomate (MP4 from a source description). Live; needs MEDIA_CREATOMATE_API_KEY. Untested without an account. */
export class CreatomateVideoProvider implements VideoProvider {
  readonly id = 'creatomate' as const;
  readonly model = 'creatomate-renders-v1';
  readonly location: ProcessingLocation = 'eu';
  readonly scale = 1;
  constructor(private readonly key: string | undefined) {}
  price(seconds: number) {
    return money(Math.max(1, seconds / 60) * 0.5);
  }
  ready() {
    return Boolean(this.key);
  }
  async render(frames: Frame[], size: { width: number; height: number }): Promise<RenderedVideo> {
    let time = 0;
    const elements = frames.map((frame) => {
      const element = { type: 'image', source: `data:image/png;base64,${frame.png.toString('base64')}`, time, duration: frame.seconds };
      time += frame.seconds;
      return element;
    });
    const headers = { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' };
    const response = await fetch('https://api.creatomate.com/v1/renders', { method: 'POST', headers, body: JSON.stringify({ source: { output_format: 'mp4', width: size.width, height: size.height, elements } }), signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new MediaProviderError(`creatomate ${response.status}`);
    const [render] = (await response.json()) as { id?: string; url?: string }[];
    if (!render?.id) throw new MediaProviderError('creatomate no id');
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const status = (await (await fetch(`https://api.creatomate.com/v1/renders/${render.id}`, { headers, signal: AbortSignal.timeout(30_000) })).json()) as { status?: string; url?: string };
      if (status.status === 'succeeded' && status.url) {
        const file = await fetch(status.url, { signal: AbortSignal.timeout(60_000) });
        return { data: Buffer.from(await file.arrayBuffer()), contentType: 'video/mp4' };
      }
      if (status.status === 'failed') throw new MediaProviderError('creatomate failed');
    }
    throw new MediaProviderError('creatomate timed out');
  }
}

export function videoProviderFor(name: VideoProviderName, keys: MediaConfig['keys']): VideoProvider | null {
  switch (name) {
    case 'practice':
      return new PracticeVideoProvider();
    case 'shotstack':
      return new ShotstackVideoProvider(keys.shotstack);
    case 'creatomate':
      return new CreatomateVideoProvider(keys.creatomate);
    default:
      return null;
  }
}
