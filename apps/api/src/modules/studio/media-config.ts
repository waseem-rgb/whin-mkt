// M23-03/04/05: which media providers make images, video and voice-overs. Every provider is an
// adapter behind configuration, read once from the environment (never stored, never logged):
//   MEDIA_IMAGE_PROVIDER = off | practice | openai | stability
//   MEDIA_VIDEO_PROVIDER = off | practice | shotstack | creatomate
//   MEDIA_VOICE_PROVIDER = off | practice | elevenlabs | sarvam
// Default: practice outside production, off in production. "practice" draws or renders locally
// with no network and no account. A live provider needs the owner's account key
// (MEDIA_OPENAI_API_KEY, MEDIA_STABILITY_API_KEY, MEDIA_SHOTSTACK_API_KEY,
// MEDIA_CREATOMATE_API_KEY, MEDIA_ELEVENLABS_API_KEY, MEDIA_SARVAM_API_KEY); without it the
// provider is "not ready" and every request is refused before any cost (WD-322).

export const IMAGE_PROVIDERS = ['off', 'practice', 'openai', 'stability'] as const;
export const VIDEO_PROVIDERS = ['off', 'practice', 'shotstack', 'creatomate'] as const;
export const VOICE_PROVIDERS = ['off', 'practice', 'elevenlabs', 'sarvam'] as const;
export type ImageProviderName = (typeof IMAGE_PROVIDERS)[number];
export type VideoProviderName = (typeof VIDEO_PROVIDERS)[number];
export type VoiceProviderName = (typeof VOICE_PROVIDERS)[number];
export type MediaKind = 'image' | 'video' | 'voice';

export type MediaConfig = {
  image: ImageProviderName;
  video: VideoProviderName;
  voice: VoiceProviderName;
  /** Account keys of the live adapters (null: not set). */
  keys: Partial<Record<'openai' | 'stability' | 'shotstack' | 'creatomate' | 'elevenlabs' | 'sarvam', string>>;
};

const KEY_ENV = {
  openai: 'MEDIA_OPENAI_API_KEY',
  stability: 'MEDIA_STABILITY_API_KEY',
  shotstack: 'MEDIA_SHOTSTACK_API_KEY',
  creatomate: 'MEDIA_CREATOMATE_API_KEY',
  elevenlabs: 'MEDIA_ELEVENLABS_API_KEY',
  sarvam: 'MEDIA_SARVAM_API_KEY',
} as const;

function pick<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T | null {
  const name = (value ?? '').trim().toLowerCase();
  if (!name) return fallback;
  return (allowed as readonly string[]).includes(name) ? (name as T) : null;
}

/** Adds the media settings' problems to `problems` (called by loadConfig). */
export function checkMediaEnv(env: NodeJS.ProcessEnv, problems: string[]): void {
  const fallback = env.NODE_ENV === 'production' ? 'off' : 'practice';
  if (!pick(env.MEDIA_IMAGE_PROVIDER, IMAGE_PROVIDERS, fallback)) problems.push(`MEDIA_IMAGE_PROVIDER must be ${IMAGE_PROVIDERS.join(', ')}`);
  if (!pick(env.MEDIA_VIDEO_PROVIDER, VIDEO_PROVIDERS, fallback)) problems.push(`MEDIA_VIDEO_PROVIDER must be ${VIDEO_PROVIDERS.join(', ')}`);
  if (!pick(env.MEDIA_VOICE_PROVIDER, VOICE_PROVIDERS, fallback)) problems.push(`MEDIA_VOICE_PROVIDER must be ${VOICE_PROVIDERS.join(', ')}`);
  for (const [name, variable] of Object.entries(KEY_ENV)) {
    const key = env[variable]?.trim();
    if (key && env.NODE_ENV === 'production' && /change-me/i.test(key)) problems.push(`${variable} is the example value: set the real key for ${name}`);
  }
}

/** The media settings (after checkMediaEnv passed). */
export function readMediaConfig(env: NodeJS.ProcessEnv = process.env): MediaConfig {
  const fallback = env.NODE_ENV === 'production' ? 'off' : 'practice';
  const keys: MediaConfig['keys'] = {};
  for (const [name, variable] of Object.entries(KEY_ENV) as [keyof typeof KEY_ENV, string][]) {
    const key = env[variable]?.trim();
    if (key) keys[name] = key;
  }
  return {
    image: pick(env.MEDIA_IMAGE_PROVIDER, IMAGE_PROVIDERS, fallback) ?? 'off',
    video: pick(env.MEDIA_VIDEO_PROVIDER, VIDEO_PROVIDERS, fallback) ?? 'off',
    voice: pick(env.MEDIA_VOICE_PROVIDER, VOICE_PROVIDERS, fallback) ?? 'off',
    keys,
  };
}
