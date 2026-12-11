// M23-05: voice providers, adapters behind MEDIA_VOICE_PROVIDER (media-config.ts). Only each
// provider's STOCK voices are offered: no voice cloning of a real person (WD-324).
// - practice: makes a WAV here (no network, no account) whose length follows the text; a nominal
//   price per character so budgets can be tested.
// - elevenlabs (ElevenLabs, multilingual model) and sarvam (Sarvam AI Bulbul, Indian languages,
//   hosted in India): live adapters, written but untested (no paid accounts while building); they
//   need the owner's key and are refused without it.
import type { ProcessingLocation } from '../tenant/data-region.js';
import { MediaProviderError } from './image-providers.js';
import type { MediaConfig, VoiceProviderName } from './media-config.js';

export const SPEEDS = ['slow', 'normal', 'fast'] as const;
export type Speed = (typeof SPEEDS)[number];
export type StockVoice = { id: string; gender: 'female' | 'male'; label: string };
export type Speech = { data: Buffer; durationMs: number };

export interface VoiceProvider {
  readonly id: Exclude<VoiceProviderName, 'off'>;
  readonly model: string;
  readonly location: ProcessingLocation;
  /** Content languages this provider speaks. */
  readonly languages: readonly string[];
  readonly voices: readonly StockVoice[];
  /** USD for this many characters (decimal string). */
  price(characters: number): string;
  ready(): boolean;
  speak(input: { text: string; language: string; voice: string; speed: Speed }): Promise<Speech>;
}

const money = (n: number) => (Math.ceil(n * 10_000) / 10_000).toFixed(4);
const RATE: Record<Speed, number> = { slow: 0.8, normal: 1, fast: 1.25 };

/** A mono 16-bit WAV file from samples (-1..1). */
export function wav(samples: Float32Array, sampleRate: number): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Soft tones, one per syllable-ish chunk: about 14 characters a second at normal speed. */
export class PracticeVoiceProvider implements VoiceProvider {
  readonly id = 'practice' as const;
  readonly model = 'practice-voice-1';
  readonly location: ProcessingLocation = 'this_server';
  readonly languages = ['en', 'ar', 'hi', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml'] as const;
  readonly voices: readonly StockVoice[] = [
    { id: 'practice-female', gender: 'female', label: 'Practice female' },
    { id: 'practice-male', gender: 'male', label: 'Practice male' },
  ];
  price(characters: number) {
    return money(characters * 0.00001);
  }
  ready() {
    return true;
  }
  async speak(input: { text: string; voice: string; speed: Speed }): Promise<Speech> {
    const sampleRate = 8000;
    const seconds = Math.max(0.5, input.text.length / (14 * RATE[input.speed]));
    const samples = new Float32Array(Math.round(seconds * sampleRate));
    const base = input.voice.endsWith('male') && !input.voice.endsWith('female') ? 140 : 220;
    const chunk = Math.round(sampleRate * 0.18);
    for (let i = 0; i < samples.length; i++) {
      const at = Math.floor(i / chunk);
      const code = input.text.codePointAt(at % Math.max(1, input.text.length)) ?? 97;
      const frequency = base + (code % 12) * 15;
      const envelope = Math.sin((Math.PI * (i % chunk)) / chunk);
      samples[i] = 0.25 * envelope * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
    }
    return { data: wav(samples, sampleRate), durationMs: Math.round(seconds * 1000) };
  }
}

/** ElevenLabs text to speech (stock voices, multilingual model). Live; needs MEDIA_ELEVENLABS_API_KEY. Untested without an account. */
export class ElevenLabsVoiceProvider implements VoiceProvider {
  readonly id = 'elevenlabs' as const;
  readonly model = 'eleven_multilingual_v2';
  readonly location: ProcessingLocation = 'us';
  readonly languages = ['en', 'ar', 'hi', 'ta'] as const;
  // Stock voices from ElevenLabs' default library (never a cloned voice).
  readonly voices: readonly StockVoice[] = [
    { id: '21m00Tcm4TlvDq8ikWAM', gender: 'female', label: 'Rachel' },
    { id: 'pNInz6obpgDQGcFmaJgB', gender: 'male', label: 'Adam' },
  ];
  constructor(private readonly key: string | undefined) {}
  price(characters: number) {
    return money(characters * 0.0003);
  }
  ready() {
    return Boolean(this.key);
  }
  async speak(input: { text: string; voice: string; speed: Speed }): Promise<Speech> {
    const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(input.voice)}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': this.key!, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: input.text, model_id: this.model, voice_settings: { speed: RATE[input.speed] } }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new MediaProviderError(`elevenlabs ${response.status}`);
    const data = Buffer.from(await response.arrayBuffer());
    return { data, durationMs: Math.round((data.length * 8) / 128) };
  }
}

const SARVAM_LANGUAGE: Record<string, string> = { en: 'en-IN', hi: 'hi-IN', ta: 'ta-IN', te: 'te-IN', bn: 'bn-IN', mr: 'mr-IN', gu: 'gu-IN', kn: 'kn-IN', ml: 'ml-IN' };

/** Sarvam AI Bulbul (Indian languages, hosted in India). Live; needs MEDIA_SARVAM_API_KEY. Untested without an account. */
export class SarvamVoiceProvider implements VoiceProvider {
  readonly id = 'sarvam' as const;
  readonly model = 'bulbul:v2';
  readonly location: ProcessingLocation = 'india';
  readonly languages = Object.keys(SARVAM_LANGUAGE);
  readonly voices: readonly StockVoice[] = [
    { id: 'anushka', gender: 'female', label: 'Anushka' },
    { id: 'abhilash', gender: 'male', label: 'Abhilash' },
  ];
  constructor(private readonly key: string | undefined) {}
  price(characters: number) {
    return money(characters * 0.00002);
  }
  ready() {
    return Boolean(this.key);
  }
  async speak(input: { text: string; language: string; voice: string; speed: Speed }): Promise<Speech> {
    const response = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      headers: { 'api-subscription-key': this.key!, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: input.text, target_language_code: SARVAM_LANGUAGE[input.language], speaker: input.voice, model: this.model, pace: RATE[input.speed] }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new MediaProviderError(`sarvam ${response.status}`);
    const body = (await response.json()) as { audios?: string[] };
    if (!body.audios?.[0]) throw new MediaProviderError('sarvam no audio');
    const data = Buffer.from(body.audios[0], 'base64');
    // WAV: bytes after the 44-byte header at the stated rate.
    const rate = data.length >= 44 ? data.readUInt32LE(28) : 0;
    return { data, durationMs: rate ? Math.round(((data.length - 44) / rate) * 1000) : 0 };
  }
}

export function voiceProviderFor(name: VoiceProviderName, keys: MediaConfig['keys']): VoiceProvider | null {
  switch (name) {
    case 'practice':
      return new PracticeVoiceProvider();
    case 'elevenlabs':
      return new ElevenLabsVoiceProvider(keys.elevenlabs);
    case 'sarvam':
      return new SarvamVoiceProvider(keys.sarvam);
    default:
      return null;
  }
}
