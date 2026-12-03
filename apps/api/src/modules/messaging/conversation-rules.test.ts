// M07-04: the pure rules of Conversations — the WhatsApp 24-hour window (WD-54), the reply category,
// tags.
import { describe, expect, it } from 'vitest';
import { loadPacks, PACKS_DIRECTORY } from '../country-packs/pack-schema.js';
import { cleanTags, replyCategory, serviceWindow } from './conversation-rules.js';

const PACKS = loadPacks(PACKS_DIRECTORY);
const getPack = (country: string) => PACKS.get(country)!;

describe('conversation rules (M07-04)', () => {
  const last = new Date('2027-02-01T10:00:00Z');

  it('the 24-hour customer service window counts from the last reply', () => {
    expect(serviceWindow(null, last)).toEqual({ open: false, closesAt: null, minutesLeft: 0 });
    expect(serviceWindow(last, new Date('2027-02-01T10:00:00Z'))).toMatchObject({ open: true, minutesLeft: 1440, closesAt: '2027-02-02T10:00:00.000Z' });
    expect(serviceWindow(last, new Date('2027-02-02T09:30:30Z'))).toMatchObject({ open: true, minutesLeft: 29 });
    expect(serviceWindow(last, new Date('2027-02-02T10:00:00Z'))).toMatchObject({ open: false, minutesLeft: 0 });
    expect(serviceWindow(last, new Date('2027-02-03T10:00:00Z'))).toMatchObject({ open: false, minutesLeft: 0 });
  });

  it('replies use the service category (India SMS: the implicit service category)', () => {
    expect(replyCategory('whatsapp', getPack('IN'))).toBe('service');
    expect(['service', 'service-implicit']).toContain(replyCategory('sms', getPack('IN')));
    expect(replyCategory('sms', getPack('AE'))).toBe('service');
  });

  it('tags: lower case, unique, at most 10 of at most 30 characters', () => {
    expect(cleanTags(['VIP', ' vip ', 'Quote'])).toEqual(['vip', 'quote']);
    expect(cleanTags([])).toEqual([]);
    expect(cleanTags('vip')).toBeNull();
    expect(cleanTags(['x'.repeat(31)])).toBeNull();
    expect(cleanTags(Array.from({ length: 11 }, (_, index) => `t${index}`))).toBeNull();
  });
});
