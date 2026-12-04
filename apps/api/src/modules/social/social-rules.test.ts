// M12-01, M12-02 without a database: each network's rules (text length with X's link weight,
// hashtags, media counts and types, YouTube's title and video), the short link in the text, the best
// time from the brand's own posts or the country pack's defaults, and the mock OAuth provider
// (signed codes bound to the state, expiry, refresh, publishing and its simulated failure).
import { describe, expect, it } from 'vitest';
import { bestTimes, checkVariant, finalText, MIN_HISTORY_POSTS, nextSlotTimes, weekdayHour, weightedLength, zonedToUtc } from './social-networks.js';
import { MOCK_FAIL_TAG, mockProviders } from './social-providers.js';

const image = (n: number, type = 'image/jpeg') => ({ id: `i${n}`, kind: 'image' as const, contentType: type, name: `photo ${n}` });
const video = { id: 'v1', kind: 'video' as const, contentType: 'video/mp4', name: 'reel' };
const codes = (problems: { code: string }[]) => problems.map((problem) => problem.code);

describe('network rules (M12-02)', () => {
  it('X counts characters with every link as 23 and refuses over 280', () => {
    const link = 'https://www.lotus-home.example/a/very/long/path/that/is/longer/than/twenty/three';
    expect(weightedLength(`Sale ${link}`, 'x')).toBe(5 + 23);
    expect(weightedLength(`Sale ${link}`, 'facebook')).toBe(5 + link.length);
    expect(codes(checkVariant('x', { text: 'a'.repeat(280), title: null, media: [], hasLink: false }))).toEqual([]);
    expect(checkVariant('x', { text: 'a'.repeat(281), title: null, media: [], hasLink: false })[0]).toMatchObject({ code: 'social_text_too_long', severity: 'block', params: { length: 281, max: 280 } });
    // Devanagari counts one per character; on X an emoji weighs 2 (twitter-text, M12 CW5).
    expect(weightedLength('दिवाली 🪔', 'x')).toBe(9);
    expect(weightedLength('दिवाली 🪔', 'facebook')).toBe(8);
  });

  it('fix round (M12 system test CW5): X weighs emoji and CJK as 2 and bare addresses as links', () => {
    expect(weightedLength('😀'.repeat(200), 'x')).toBe(400);
    expect(checkVariant('x', { text: '😀'.repeat(141), title: null, media: [], hasLink: false })[0]).toMatchObject({ code: 'social_text_too_long' });
    expect(weightedLength('中文', 'x')).toBe(4);
    expect(weightedLength('👍🏽 👨‍👩‍👧', 'x')).toBe(5);
    expect(weightedLength('مرحبا ©', 'x')).toBe(7);
    expect(weightedLength('See www.example/a/very/long/path/to/the/sale/page', 'x')).toBe(4 + 23);
    expect(weightedLength('See lotus-home.in/diwali-offers-for-everyone-this-year', 'x')).toBe(4 + 23);
    expect(weightedLength('Mr. Smith, e.g. 3.5 kg', 'x')).toBe(22);
  });

  it('Instagram needs a photo or video (JPEG/PNG), 30 hashtags at most, and warns that links are not clickable', () => {
    expect(codes(checkVariant('instagram', { text: 'Hello', title: null, media: [], hasLink: false }))).toEqual(['social_media_required']);
    expect(codes(checkVariant('instagram', { text: 'Hello', title: null, media: [image(1, 'image/webp')], hasLink: false }))).toEqual(['social_media_type']);
    const tags = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ');
    expect(codes(checkVariant('instagram', { text: tags, title: null, media: [image(1)], hasLink: false }))).toEqual(['social_too_many_hashtags']);
    const warn = checkVariant('instagram', { text: 'See link', title: null, media: [image(1)], hasLink: true });
    expect(warn).toEqual([{ code: 'social_link_not_clickable', severity: 'warn' }]);
  });

  it('X: at most 4 photos, photos and a video never together; LinkedIn: 9 photos', () => {
    expect(codes(checkVariant('x', { text: 'x', title: null, media: [1, 2, 3, 4, 5].map((n) => image(n)), hasLink: false }))).toEqual(['social_too_many_images']);
    expect(codes(checkVariant('x', { text: 'x', title: null, media: [image(1), video], hasLink: false }))).toEqual(['social_media_mixed']);
    expect(codes(checkVariant('linkedin', { text: 'x', title: null, media: Array.from({ length: 9 }, (_, i) => image(i)), hasLink: false }))).toEqual([]);
    expect(codes(checkVariant('linkedin', { text: 'x', title: null, media: [{ id: 'd', kind: 'document', contentType: 'application/pdf', name: 'guide' }], hasLink: false }))).toEqual(['social_media_type']);
  });

  it('YouTube needs one video and a title of at most 100 characters', () => {
    expect(codes(checkVariant('youtube', { text: '', title: null, media: [image(1)], hasLink: false }))).toEqual(['social_title_required', 'social_video_required', 'social_too_many_images', 'social_media_type']);
    expect(codes(checkVariant('youtube', { text: 'About', title: 't'.repeat(101), media: [video], hasLink: false }))).toEqual(['social_title_too_long']);
    expect(codes(checkVariant('youtube', { text: '', title: 'Diwali home tour', media: [video], hasLink: false }))).toEqual([]);
  });

  it('the short link replaces {link} or goes on its own line; no link removes the placeholder', () => {
    expect(finalText('Gifts {link} now', 'http://localhost/l/Abc1234')).toBe('Gifts http://localhost/l/Abc1234 now');
    expect(finalText('Gifts now', 'http://localhost/l/Abc1234')).toBe('Gifts now\nhttp://localhost/l/Abc1234');
    expect(finalText('Gifts {link}', null)).toBe('Gifts');
  });
});

describe('best time (M12-02)', () => {
  const defaults = [
    { days: [1, 2, 3, 4, 5], time: '19:00' },
    { days: [6, 7], time: '12:00' },
  ];

  it('uses the country defaults until the brand has enough posts, then its best engagement slots', () => {
    const few = Array.from({ length: MIN_HISTORY_POSTS - 1 }, () => ({ weekday: 2, hour: 9, engagement: 90, reach: 100 }));
    const fallback = bestTimes(few, defaults);
    expect(fallback.source).toBe('country_default');
    expect(fallback.slots).toHaveLength(7);
    expect(fallback.slots[0]).toEqual({ weekday: 1, time: '19:00', score: null });
    const history = [
      { weekday: 2, hour: 19, engagement: 120, reach: 2000 },
      { weekday: 2, hour: 19, engagement: 100, reach: 2000 },
      { weekday: 5, hour: 13, engagement: 10, reach: 2000 },
      { weekday: 6, hour: 12, engagement: 150, reach: 1500 },
      { weekday: 4, hour: 19, engagement: 40, reach: 2000 },
    ];
    const own = bestTimes(history, defaults);
    expect(own).toMatchObject({ source: 'brand_history', basedOn: 5 });
    expect(own.slots.map((slot) => `${slot.weekday} ${slot.time}`)).toEqual(['6 12:00', '2 19:00', '4 19:00']);
    expect(own.slots[0]!.score).toBe(10);
  });

  it('fix round (M12 system test CW7): a night slot is never suggested', () => {
    const night = Array.from({ length: 5 }, () => ({ weekday: 3, hour: 2, engagement: 900, reach: 1000 }));
    const mixed = [...night, { weekday: 4, hour: 19, engagement: 10, reach: 1000 }];
    expect(bestTimes(night, defaults).source).toBe('country_default');
    expect(bestTimes(mixed, defaults).slots.map((slot) => `${slot.weekday} ${slot.time}`)).toEqual(['4 19:00']);
  });

  it('the next times fall on the slots in the company time zone', () => {
    // Friday 4 December 2026, 10:00 in India.
    const after = zonedToUtc(2026, 12, 4, 10, 0, 'Asia/Kolkata');
    expect(after.toISOString()).toBe('2026-12-04T04:30:00.000Z');
    const next = nextSlotTimes([{ weekday: 5, time: '19:00' }, { weekday: 6, time: '12:00' }, { weekday: 5, time: '09:00' }], after, 'Asia/Kolkata', 3);
    expect(next).toEqual(['2026-12-04T13:30:00.000Z', '2026-12-05T06:30:00.000Z', '2026-12-11T03:30:00.000Z']);
    expect(weekdayHour(new Date('2026-12-05T06:30:00.000Z'), 'Asia/Dubai')).toEqual({ weekday: 6, hour: 10 });
  });
});

describe('the mock OAuth provider (M12-01)', () => {
  const providers = mockProviders('a'.repeat(40), 'http://localhost:3220');
  const now = new Date('2026-12-04T10:00:00Z');

  it('sends the person to our own consent page with the network scopes, never to a network', () => {
    const url = new URL(providers.instagram.authorizeUrl({ state: 'state-123', redirectUri: 'http://localhost:3220/social/connect/callback', hint: 'Lotus Home' }));
    expect(url.origin).toBe('http://localhost:3220');
    expect(url.pathname).toBe('/social-mock/instagram/authorize');
    expect(url.searchParams.get('scope')).toBe('instagram_basic instagram_content_publish pages_show_list');
    expect(providers.instagram.sampleAccounts('Lotus Home').map((account) => account.handle)).toEqual(['@lotushome', '@lotushome.offers']);
  });

  it('a code works only for its state, unchanged and within 10 minutes; tokens look like the network’s', () => {
    const account = providers.facebook.sampleAccounts('Lotus Home')[0]!;
    const code = providers.facebook.issueCode('state-a', account, now);
    expect(providers.facebook.exchangeCode(code, 'state-b', now)).toBeNull();
    expect(providers.facebook.exchangeCode(`${code}x`, 'state-a', now)).toBeNull();
    expect(providers.instagram.exchangeCode(code, 'state-a', now)).toBeNull();
    expect(providers.facebook.exchangeCode(code, 'state-a', new Date(now.getTime() + 11 * 60_000))).toBeNull();
    const answer = providers.facebook.exchangeCode(code, 'state-a', now)!;
    expect(answer.account).toEqual(account);
    expect(answer.tokens.accessToken.startsWith('EAAG')).toBe(true);
    expect(answer.tokens.refreshToken).toBeNull();
    expect(answer.tokens.expiresAt.toISOString()).toBe('2027-02-02T10:00:00.000Z');
  });

  it('X and YouTube have short tokens with a refresh token; a revoked refresh is refused', () => {
    const answer = providers.x.exchangeCode(providers.x.issueCode('s', providers.x.sampleAccounts('Lotus')[0]!, now), 's', now)!;
    expect(answer.tokens.refreshToken).toMatch(/^mockrefresh/);
    expect(answer.tokens.expiresAt.getTime() - now.getTime()).toBe(120 * 60_000);
    expect(providers.x.refresh(answer.tokens.refreshToken!, now)?.accessToken).toMatch(/^xoxm/);
    expect(providers.x.refresh('mockrefresh-revoked', now)).toBeNull();
    expect(providers.facebook.refresh('anything', now)).toBeNull();
  });

  it('publishing: a post URL and steady numbers; the fail tag fails for a while; a wrong token is refused', () => {
    const account = { externalId: '1', handle: '@lotushome', displayName: 'Lotus Home' };
    const ok = providers.x.publish({ accessToken: 'xoxmabc', account, text: 'Hello', title: null, media: [] }, now);
    expect(ok).toMatchObject({ ok: true });
    if (ok.ok) expect(ok.url).toMatch(/^https:\/\/x\.mock\.example\/lotushome\/status\//);
    expect(providers.x.publish({ accessToken: 'xoxmabc', account, text: `Hello ${MOCK_FAIL_TAG}`, title: null, media: [] }, now)).toEqual({ ok: false, code: 'temporary', retry: true });
    expect(providers.x.publish({ accessToken: 'EAAGabc', account, text: 'Hello', title: null, media: [] }, now)).toEqual({ ok: false, code: 'token_expired', retry: false });
  });
});
