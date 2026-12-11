// M23-10: auto-accessibility, built in-house. Every studio piece and generated image or video is
// checked: readability (Flesch reading ease for English; sentence and word length for the other
// languages) against a target per kind, text in capitals, emoji overuse, vague link text, missing
// alt text, the overlay text contrast measured from the pixels (WCAG AA) and captions on video.
// Each result is Pass, Warn or Fail with a reason code (EN/AR/HI text on the screens) and, where
// one exists, the one-click fix. Alt text for generated media is written from what was asked for
// and the overlay text in EN/AR/HI and the content's language. Pure.
import type { ContentLanguage } from './studio-languages.js';
import type { PieceKind } from './studio-kinds.js';

export type A11yStatus = 'pass' | 'warn' | 'fail';
export type A11yCheck = 'readability' | 'capitals' | 'emoji' | 'link_text' | 'alt_text' | 'contrast' | 'captions';
export type A11yFix = 'shorten' | 'contrast' | 'captions' | 'alt';
export type A11yResult = { check: A11yCheck; status: A11yStatus; code: string; params?: Record<string, string | number>; fix?: A11yFix };
export type A11yReport = { status: A11yStatus; results: A11yResult[] };

/** Flesch reading ease target per kind (English): below it Warn, 20 below it Fail. */
export const READING_TARGET: Record<PieceKind, number> = { ad_copy: 60, landing_page: 60, video_script: 60, product_description: 50, blog_post: 50 };
/** Other languages: average words per sentence (Warn above, Fail 10 above) and letters per word (Warn above). */
export const SENTENCE_WORDS = 20;
export const WORD_LETTERS = 10;
/** A sentence longer than this many words is "long" (the Shorten fix rewrites those). */
export const LONG_SENTENCE = 25;
/** WCAG AA for normal text. */
export const AA_CONTRAST = 4.5;

const worst = (results: A11yResult[]): A11yStatus => (results.some((r) => r.status === 'fail') ? 'fail' : results.some((r) => r.status === 'warn') ? 'warn' : 'pass');
const EMOJI = /\p{Extended_Pictographic}/gu;

/** Sentences of a text (., !, ?, Arabic ؟, the Devanagari danda, line breaks). */
export function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?؟।])\s+|\n+/u)
    .map((part) => part.trim())
    .filter((part) => /[\p{L}\p{N}]/u.test(part));
}
const wordsOf = (text: string) => text.match(/[\p{L}\p{M}\p{N}'’-]+/gu) ?? [];

/** English syllables, by vowel groups (a standard estimate). */
export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  return Math.max(1, (trimmed.match(/[aeiouy]{1,2}/g) ?? []).length);
}

/** Flesch reading ease of English text (higher is easier; 60+ is plain English). */
export function fleschEase(text: string): number | null {
  const sentences = sentencesOf(text);
  const words = sentences.flatMap(wordsOf);
  if (words.length < 5) return null;
  const syll = words.reduce((sum, word) => sum + syllables(word), 0);
  return Math.round((206.835 - 1.015 * (words.length / sentences.length) - 84.6 * (syll / words.length)) * 10) / 10;
}

export function readability(texts: string[], kind: PieceKind, language: ContentLanguage): A11yResult {
  const text = texts.filter(Boolean).join('\n');
  const sentences = sentencesOf(text);
  const long = sentences.filter((sentence) => wordsOf(sentence).length > LONG_SENTENCE).length;
  const fix = long > 0 ? { fix: 'shorten' as const } : {};
  if (language === 'en') {
    const ease = fleschEase(text);
    const target = READING_TARGET[kind];
    if (ease === null) return { check: 'readability', status: 'pass', code: 'too_short' };
    const params = { score: ease, target, long };
    if (ease < target - 20) return { check: 'readability', status: 'fail', code: 'hard_to_read', params, fix: 'shorten' };
    if (ease < target) return { check: 'readability', status: 'warn', code: 'hard_to_read', params, fix: 'shorten' };
    return { check: 'readability', status: long ? 'warn' : 'pass', code: long ? 'long_sentences' : 'easy_to_read', params, ...fix };
  }
  const words = sentences.flatMap(wordsOf);
  if (words.length < 5) return { check: 'readability', status: 'pass', code: 'too_short' };
  const perSentence = Math.round((words.length / Math.max(1, sentences.length)) * 10) / 10;
  const letters = Math.round((words.reduce((sum, word) => sum + (word.match(/\p{L}/gu) ?? []).length, 0) / words.length) * 10) / 10;
  const params = { words: perSentence, target: SENTENCE_WORDS, letters, long };
  if (perSentence > SENTENCE_WORDS + 10) return { check: 'readability', status: 'fail', code: 'long_sentences', params, fix: 'shorten' };
  if (perSentence > SENTENCE_WORDS || long) return { check: 'readability', status: 'warn', code: 'long_sentences', params, ...fix };
  if (letters > WORD_LETTERS) return { check: 'readability', status: 'warn', code: 'long_words', params };
  return { check: 'readability', status: 'pass', code: 'easy_to_read', params };
}

/** Words of 4+ Latin letters all in capitals (short acronyms like SALE are allowed once). */
export function capitals(texts: string[]): A11yResult {
  const shouty = texts.flatMap((text) => text.match(/\b[A-Z]{4,}\b/g) ?? []);
  const latin = texts.flatMap((text) => text.match(/\b[A-Za-z]{4,}\b/g) ?? []);
  const share = latin.length ? shouty.length / latin.length : 0;
  if (shouty.length >= 3 && share > 0.3) return { check: 'capitals', status: 'fail', code: 'too_many_capitals', params: { count: shouty.length } };
  if (shouty.length >= 2) return { check: 'capitals', status: 'warn', code: 'too_many_capitals', params: { count: shouty.length } };
  return { check: 'capitals', status: 'pass', code: 'capitals_ok' };
}

/** Emoji: more than 3 (or 1 per 15 words) is a Warn, more than 10 a Fail; screen readers read every one aloud. */
export function emoji(texts: string[]): A11yResult {
  const text = texts.join('\n');
  const count = (text.match(EMOJI) ?? []).length;
  const words = Math.max(1, wordsOf(text).length);
  if (count > 10) return { check: 'emoji', status: 'fail', code: 'too_many_emoji', params: { count } };
  if (count > 3 || count > Math.ceil(words / 15)) return { check: 'emoji', status: 'warn', code: 'too_many_emoji', params: { count } };
  return { check: 'emoji', status: 'pass', code: 'emoji_ok', params: { count } };
}

const VAGUE = [/\bclick here\b/i, /\bread more\b/i, /\blearn more\b/i, /^\s*here\s*$/i, /\bmore info\b/i, /यहाँ क्लिक करें|यहां क्लिक करें|और पढ़ें/u, /اضغط هنا|انقر هنا|اقرأ المزيد/u];

/** Link and button text that says nothing on its own (click here, read more). */
export function linkText(texts: string[], buttons: string[]): A11yResult {
  const found = [...texts, ...buttons].flatMap((text) => VAGUE.map((pattern) => text.match(pattern)?.[0]?.trim()).filter((match): match is string => Boolean(match)));
  if (found.length) return { check: 'link_text', status: 'warn', code: 'vague_link_text', params: { text: found[0]!.toLowerCase() } };
  return { check: 'link_text', status: 'pass', code: 'link_text_ok' };
}

/** A piece's report. `buttons` are its call-to-action labels (landing page). */
export function checkPieceA11y(kind: PieceKind, language: ContentLanguage, texts: string[], buttons: string[] = []): A11yReport {
  const results = [readability(texts, kind, language), capitals(texts), emoji(texts), linkText(texts, buttons)];
  return { status: worst(results), results };
}

export type AltState = 'suggested' | 'accepted' | 'edited' | 'dismissed';
export type MediaFacts = {
  kind: 'image' | 'video' | 'voice';
  alt: Record<string, string> | null;
  altState: AltState | null;
  /** The overlay (or the frames') text contrast measured from the pixels; null: no text on it. */
  contrast: number | null;
  hasOverlay: boolean;
  /** Videos: spoken lines (burned in as captions), and whether the captions track exists. */
  spokenLines: number;
  captionsTrack: boolean;
  captionsBurned: boolean;
};

/** A generated image or video's report (voice-overs are audio: a transcript, not these checks). */
export function checkMediaA11y(media: MediaFacts): A11yReport {
  const results: A11yResult[] = [];
  const hasAlt = media.alt && Object.values(media.alt).some((value) => value.trim().length > 0) && media.altState !== 'dismissed';
  if (!hasAlt) results.push({ check: 'alt_text', status: 'fail', code: 'alt_missing', fix: 'alt' });
  else if (media.altState === 'suggested') results.push({ check: 'alt_text', status: 'warn', code: 'alt_unreviewed' });
  else results.push({ check: 'alt_text', status: 'pass', code: 'alt_ok' });
  if (media.contrast === null || !media.hasOverlay) results.push({ check: 'contrast', status: 'pass', code: 'no_text' });
  else if (media.contrast < AA_CONTRAST) results.push({ check: 'contrast', status: 'fail', code: 'low_contrast', params: { ratio: media.contrast.toFixed(2), need: AA_CONTRAST }, ...(media.kind === 'image' ? { fix: 'contrast' as const } : {}) });
  else results.push({ check: 'contrast', status: 'pass', code: 'contrast_ok', params: { ratio: media.contrast.toFixed(2), need: AA_CONTRAST } });
  if (media.kind === 'video') {
    if (media.spokenLines === 0) results.push({ check: 'captions', status: 'pass', code: 'no_speech' });
    else if (!media.captionsBurned && !media.captionsTrack) results.push({ check: 'captions', status: 'fail', code: 'captions_missing', fix: 'captions' });
    else if (!media.captionsTrack) results.push({ check: 'captions', status: 'warn', code: 'captions_track_missing', fix: 'captions' });
    else results.push({ check: 'captions', status: 'pass', code: 'captions_ok' });
  }
  return { status: worst(results), results };
}

/** "AI-generated image" and "Text on the image" in each content language (to be reviewed by native speakers). */
const ALT_WORDS: Record<ContentLanguage, { image: string; video: string; text: string; open: string; close: string }> = {
  en: { image: 'AI-generated image', video: 'AI-generated video', text: 'Text on it', open: '“', close: '”' },
  ar: { image: 'صورة مولّدة بالذكاء الاصطناعي', video: 'فيديو مولّد بالذكاء الاصطناعي', text: 'النص عليها', open: '«', close: '»' },
  hi: { image: 'एआई से बनी तस्वीर', video: 'एआई से बना वीडियो', text: 'इस पर लिखा है', open: '“', close: '”' },
  ta: { image: 'AI உருவாக்கிய படம்', video: 'AI உருவாக்கிய வீடியோ', text: 'அதில் உள்ள உரை', open: '“', close: '”' },
  te: { image: 'AI రూపొందించిన చిత్రం', video: 'AI రూపొందించిన వీడియో', text: 'దానిపై వచనం', open: '“', close: '”' },
  bn: { image: 'AI-তৈরি ছবি', video: 'AI-তৈরি ভিডিও', text: 'এতে লেখা আছে', open: '“', close: '”' },
  mr: { image: 'एआयने तयार केलेले चित्र', video: 'एआयने तयार केलेला व्हिडिओ', text: 'त्यावरील मजकूर', open: '“', close: '”' },
  gu: { image: 'AI દ્વારા બનાવેલ ચિત્ર', video: 'AI દ્વારા બનાવેલ વીડિયો', text: 'તેના પરનું લખાણ', open: '“', close: '”' },
  kn: { image: 'AI ರಚಿಸಿದ ಚಿತ್ರ', video: 'AI ರಚಿಸಿದ ವೀಡಿಯೊ', text: 'ಅದರ ಮೇಲಿನ ಪಠ್ಯ', open: '“', close: '”' },
  ml: { image: 'AI സൃഷ്ടിച്ച ചിത്രം', video: 'AI സൃഷ്ടിച്ച വീഡിയോ', text: 'അതിലെ എഴുത്ത്', open: '“', close: '”' },
};
export const ALT_MAX = 250;

/**
 * Alt text in EN/AR/HI and the content's language from what was asked for (the prompt or the
 * video's title) and the overlay text. The prompt is kept as typed; nothing else is invented.
 */
export function altFor(kind: 'image' | 'video', described: string, overlay: string | null, language: ContentLanguage): Record<string, string> {
  const out: Record<string, string> = {};
  const what = described.replace(/\s+/g, ' ').trim().replace(/[.。]+$/, '');
  for (const code of new Set<ContentLanguage>(['en', 'ar', 'hi', language])) {
    const words = ALT_WORDS[code];
    const head = what ? `${words[kind]}: ${what}.` : `${words[kind]}.`;
    out[code] = (overlay ? `${head} ${words.text}: ${words.open}${overlay.trim()}${words.close}.` : head).slice(0, ALT_MAX);
  }
  return out;
}

/** WebVTT captions from a video's scenes (each spoken line for its scene's seconds). */
export function webVtt(scenes: { voiceover: string; seconds: number }[]): string {
  const stamp = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
  };
  const cues: string[] = [];
  let at = 0;
  for (const scene of scenes) {
    const line = scene.voiceover.replace(/\s+/g, ' ').replace(/-->/g, '→').trim();
    if (line) cues.push(`${cues.length + 1}\n${stamp(at)} --> ${stamp(at + scene.seconds)}\n${line}`);
    at += scene.seconds;
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}
