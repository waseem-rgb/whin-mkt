// M12-03 / M12-04 pure rules: sentiment (EN / AR / HI, negation), language by script, the direct
// message reply window per network, keywords, the spike rule and the weekly summary's week; the
// mock feed's fixtures classify as they say.
import { describe, expect, it } from 'vitest';
import { classifySentiment, cleanKeyword, dmWindow, isSpike, languageOf, replyLimit, summaryWeek } from './social-inbox-rules.js';
import { mockMentions, mockSpike, sampleInbound } from './social-mock-feed.js';
import { mockKey } from './social-mock-ids.js';

describe('sentiment', () => {
  it('English, with negation', () => {
    expect(classifySentiment('Love this! Great quality, thank you').sentiment).toBe('positive');
    expect(classifySentiment('My order is late again. Very disappointed.').sentiment).toBe('negative');
    expect(classifySentiment('What is the price of the brass lamp?')).toMatchObject({ sentiment: 'neutral', score: 0 });
    expect(classifySentiment('The service was not good').sentiment).toBe('negative');
    expect(classifySentiment('Never again, worst shop').sentiment).toBe('negative');
    expect(classifySentiment('Not bad at all, fast delivery').sentiment).toBe('positive');
  });

  it('fix round (M12 system test CW6): negation stops at punctuation; "quality" is not praise; جيد and ما', () => {
    expect(classifySentiment('no complaints, great service').sentiment).toBe('positive');
    expect(classifySentiment('Not happy with the quality').sentiment).toBe('negative');
    expect(classifySentiment('المنتج ليس جيد').sentiment).toBe('negative');
    expect(classifySentiment('المنتج جيد').sentiment).toBe('positive');
    expect(classifySentiment('ما جيد أبدا').sentiment).toBe('negative');
    expect(classifySentiment('Not today. Great lamp').sentiment).toBe('positive');
  });

  it('Arabic and Hindi', () => {
    expect(classifySentiment('تجربة رائعة، شكرا!').sentiment).toBe('positive');
    expect(classifySentiment('طلبي متأخر والخدمة سيئة.').sentiment).toBe('negative');
    expect(classifySentiment('متى ينتهي العرض؟').sentiment).toBe('neutral');
    expect(classifySentiment('सोफ़ा बहुत अच्छा है, धन्यवाद!').sentiment).toBe('positive');
    expect(classifySentiment('डिलीवरी में देरी, बहुत निराश हूँ।').sentiment).toBe('negative');
    expect(classifySentiment('यह अच्छा नहीं है').sentiment).not.toBe('positive');
  });

  it('scores stay between -100 and 100', () => {
    for (const text of ['bad bad bad', 'good good', 'good bad']) {
      const { score } = classifySentiment(text);
      expect(score).toBeGreaterThanOrEqual(-100);
      expect(score).toBeLessThanOrEqual(100);
    }
  });

  it('every fixture of the mock feed classifies as labelled', () => {
    const key = mockKey('k'.repeat(40));
    const found = mockMentions(key, 'Diwali sale', ['en', 'hi', 'ar'], new Date('2026-11-01T00:00:00Z'), new Date('2026-11-09T00:00:00Z'));
    expect(found.length).toBeGreaterThan(20);
    for (const mention of [...found, ...mockSpike('Lotus Home', ['en', 'hi', 'ar'], new Date(), 30)]) expect(classifySentiment(mention.text).sentiment).toBe(mention.tone);
    // Deterministic: the same range gives the same mentions.
    expect(mockMentions(key, 'Diwali sale', ['en', 'hi', 'ar'], new Date('2026-11-01T00:00:00Z'), new Date('2026-11-09T00:00:00Z')).map((item) => item.sourceId)).toEqual(found.map((item) => item.sourceId));
    expect(sampleInbound('dm', 'ar', 1, 'Desert Bloom').text).toMatch(/[؀-ۿ]/);
  });
});

describe('language, reply window and limits', () => {
  it('reads the script', () => {
    expect(languageOf('Hello there')).toBe('en');
    expect(languageOf('مرحبا')).toBe('ar');
    expect(languageOf('नमस्ते')).toBe('hi');
  });

  it('Meta direct messages: 24 hours after the last message; X: none; comments: none', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    expect(dmWindow('instagram', 'dm', new Date('2026-12-04T10:00:00Z'), now)).toMatchObject({ applies: true, open: true, minutesLeft: 22 * 60 });
    expect(dmWindow('facebook', 'dm', new Date('2026-12-03T11:59:00Z'), now)).toMatchObject({ applies: true, open: false, minutesLeft: 0 });
    expect(dmWindow('x', 'dm', new Date('2026-11-01T00:00:00Z'), now)).toMatchObject({ applies: false, open: true });
    expect(dmWindow('instagram', 'comment', new Date('2026-11-01T00:00:00Z'), now)).toMatchObject({ applies: false, open: true });
    expect(replyLimit('x', 'mention')).toBe(280);
    expect(replyLimit('x', 'dm')).toBe(2000);
  });
});

describe('listening', () => {
  it('keywords: 2 to 60 characters, spaces tidied, compared in lower case', () => {
    expect(cleanKeyword('  Diwali   Sale ')).toEqual({ keyword: 'Diwali Sale', norm: 'diwali sale' });
    expect(cleanKeyword('ديزرت بلوم')).toEqual({ keyword: 'ديزرت بلوم', norm: 'ديزرت بلوم' });
    expect(cleanKeyword('a')).toBeNull();
    expect(cleanKeyword('x'.repeat(61))).toBeNull();
    expect(cleanKeyword('!!')).toBeNull();
    expect(cleanKeyword('<script>')).toBeNull();
    expect(cleanKeyword(42)).toBeNull();
  });

  it('a spike: at least 10 (negative: 5) in 24 hours and twice the usual day', () => {
    expect(isSpike({ last24h: 12, previous7d: 21 }, 'mentions')).toEqual({ spike: true, baseline: 3 });
    expect(isSpike({ last24h: 9, previous7d: 0 }, 'mentions').spike).toBe(false);
    expect(isSpike({ last24h: 30, previous7d: 140 }, 'mentions').spike).toBe(false);
    expect(isSpike({ last24h: 5, previous7d: 7 }, 'negative')).toEqual({ spike: true, baseline: 1 });
    expect(isSpike({ last24h: 4, previous7d: 0 }, 'negative').spike).toBe(false);
  });

  it('the weekly summary covers Monday to Sunday before, from Monday 09:00', () => {
    expect(summaryWeek('2026-12-07', 8)).toEqual({ weekStart: '2026-11-30', weekEnd: '2026-12-06', due: false });
    expect(summaryWeek('2026-12-07', 9)).toEqual({ weekStart: '2026-11-30', weekEnd: '2026-12-06', due: true });
    expect(summaryWeek('2026-12-04', 3)).toEqual({ weekStart: '2026-11-23', weekEnd: '2026-11-29', due: true });
    expect(summaryWeek('2026-12-06', 23)).toEqual({ weekStart: '2026-11-23', weekEnd: '2026-11-29', due: true });
  });
});
