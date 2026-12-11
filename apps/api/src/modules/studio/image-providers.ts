// M23-03: image providers, adapters behind MEDIA_IMAGE_PROVIDER (media-config.ts).
// - practice: draws locally with sharp from the prompt and the brand colours (no network, no
//   account): a gradient in the brand colours with shapes placed from the prompt's hash. Its price
//   is nominal, so budgets and limits can be tested on localhost.
// - openai (OpenAI Images, gpt-image-1) and stability (Stability AI, Stable Image Core): live
//   adapters, untested here (no paid accounts while building); they need the owner's key and are
//   refused without it. Both process data in the USA, so the company's data region rule applies.
// The provider returns a plain picture; the studio adds overlay text, the logo and the burned-in
// AI-generated mark itself (image-compose.ts), so every provider's output gets them the same way.
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { ProcessingLocation } from '../tenant/data-region.js';
import { SHARP_INPUT } from './image-compose.js';
import type { ImageProviderName, MediaConfig } from './media-config.js';

export type ImageRequest = { prompt: string; width: number; height: number; style: string; colours: string[] };
export type ImageEditRequest = { image: Buffer; instruction: string; width: number; height: number };

export interface ImageProvider {
  readonly id: Exclude<ImageProviderName, 'off'>;
  readonly model: string;
  /** Where the provider processes the prompt and pictures. */
  readonly location: ProcessingLocation;
  /** USD per generated or edited image (decimal string). */
  readonly price: string;
  /** False when a live provider has no account key: refused before any cost. */
  ready(): boolean;
  generate(request: ImageRequest): Promise<Buffer>;
  edit(request: ImageEditRequest): Promise<Buffer>;
}

export class MediaProviderError extends Error {
  override name = 'MediaProviderError';
}

const hashOf = (text: string) => createHash('sha256').update(text).digest();
const escapeXml = (text: string) => text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

/** Draws locally: brand colours, shapes from the prompt; same prompt, same picture. */
export class PracticeImageProvider implements ImageProvider {
  readonly id = 'practice' as const;
  readonly model = 'practice-image-1';
  readonly location: ProcessingLocation = 'this_server';
  readonly price = '0.01';
  ready() {
    return true;
  }

  async generate(request: ImageRequest): Promise<Buffer> {
    const { width, height } = request;
    const colours = request.colours.length ? request.colours : ['#1d4ed8', '#0f766e', '#f59e0b'];
    const seed = hashOf(`${request.style}\u0000${request.prompt}`);
    const c = (i: number) => escapeXml(colours[i % colours.length]!);
    const shapes = Array.from({ length: 6 }, (_, i) => {
      const x = Math.round((seed[i]! / 255) * width);
      const y = Math.round((seed[i + 6]! / 255) * height);
      const r = Math.round(((seed[i + 12]! / 255) * 0.25 + 0.08) * Math.min(width, height));
      return `<circle cx="${x}" cy="${y}" r="${r}" fill="${c(i + 1)}" fill-opacity="0.55"/>`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c(0)}"/><stop offset="1" stop-color="${c(1)}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>${shapes}</svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
  }

  /** A local stand-in for an AI edit: shifts the hue and brightness from the instruction. */
  async edit(request: ImageEditRequest): Promise<Buffer> {
    const seed = hashOf(request.instruction);
    return sharp(request.image, SHARP_INPUT)
      .resize(request.width, request.height, { fit: 'cover' })
      .modulate({ hue: seed[0]! % 120, brightness: 0.9 + (seed[1]! / 255) * 0.3 })
      .png()
      .toBuffer();
  }
}

/** Nearest supported OpenAI size for the wanted aspect. */
function openAiSize(width: number, height: number): string {
  const ratio = width / height;
  return ratio > 1.2 ? '1536x1024' : ratio < 0.83 ? '1024x1536' : '1024x1024';
}

/** OpenAI Images (gpt-image-1). Live; needs MEDIA_OPENAI_API_KEY. Untested without an account. */
export class OpenAiImageProvider implements ImageProvider {
  readonly id = 'openai' as const;
  readonly model = 'gpt-image-1';
  readonly location: ProcessingLocation = 'us';
  readonly price = '0.07';
  constructor(private readonly key: string | undefined) {}
  ready() {
    return Boolean(this.key);
  }

  async generate(request: ImageRequest): Promise<Buffer> {
    const response = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, prompt: `${request.prompt}\nStyle: ${request.style}. No text in the picture.`.slice(0, 4000), size: openAiSize(request.width, request.height), n: 1 }),
      signal: AbortSignal.timeout(120_000),
    });
    return this.picture(response);
  }

  async edit(request: ImageEditRequest): Promise<Buffer> {
    const form = new FormData();
    form.append('model', this.model);
    form.append('prompt', request.instruction.slice(0, 4000));
    form.append('image', new Blob([new Uint8Array(request.image)], { type: 'image/png' }), 'image.png');
    const response = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${this.key}` }, body: form, signal: AbortSignal.timeout(120_000) });
    return this.picture(response);
  }

  private async picture(response: Response): Promise<Buffer> {
    if (!response.ok) throw new MediaProviderError(`openai ${response.status}`);
    const body = (await response.json()) as { data?: { b64_json?: string }[] };
    const data = body.data?.[0]?.b64_json;
    if (!data) throw new MediaProviderError('openai no image');
    return Buffer.from(data, 'base64');
  }
}

/** Stability AI (Stable Image Core). Live; needs MEDIA_STABILITY_API_KEY. Untested without an account. */
export class StabilityImageProvider implements ImageProvider {
  readonly id = 'stability' as const;
  readonly model = 'stable-image-core';
  readonly location: ProcessingLocation = 'us';
  readonly price = '0.03';
  constructor(private readonly key: string | undefined) {}
  ready() {
    return Boolean(this.key);
  }

  async generate(request: ImageRequest): Promise<Buffer> {
    const form = new FormData();
    form.append('prompt', `${request.prompt}. Style: ${request.style}. No text.`.slice(0, 10_000));
    const ratio = request.width / request.height;
    form.append('aspect_ratio', ratio > 1.6 ? '16:9' : ratio > 1.2 ? '3:2' : ratio < 0.62 ? '9:16' : ratio < 0.83 ? '2:3' : '1:1');
    form.append('output_format', 'png');
    return this.call('https://api.stability.ai/v2beta/stable-image/generate/core', form);
  }

  async edit(request: ImageEditRequest): Promise<Buffer> {
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(request.image)], { type: 'image/png' }), 'image.png');
    form.append('prompt', request.instruction.slice(0, 10_000));
    form.append('search_prompt', 'background');
    form.append('output_format', 'png');
    return this.call('https://api.stability.ai/v2beta/stable-image/edit/search-and-replace', form);
  }

  private async call(url: string, form: FormData): Promise<Buffer> {
    const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${this.key}`, Accept: 'image/*' }, body: form, signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new MediaProviderError(`stability ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
}

/** The configured image provider, or null when images are off. */
export function imageProviderFor(name: ImageProviderName, keys: MediaConfig['keys']): ImageProvider | null {
  switch (name) {
    case 'practice':
      return new PracticeImageProvider();
    case 'openai':
      return new OpenAiImageProvider(keys.openai);
    case 'stability':
      return new StabilityImageProvider(keys.stability);
    default:
      return null;
  }
}
