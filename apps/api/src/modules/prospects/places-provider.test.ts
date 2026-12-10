import { describe, expect, it } from 'vitest';
import { areaOf, finderConfigFromEnv, phoneTypeOf, type Place } from './places-provider.js';
import { phoneCheckOf } from './prospects.service.js';

describe('prospect details', () => {
  it('shows a short area for long addresses', () => {
    expect(areaOf('Book A Vibe, Ground Floor, Rachana Tulips, Ferguson College Rd, Shivajinagar, Pune, Maharashtra 411004, India')).toBe('Shivajinagar, Pune');
    expect(areaOf('behind JW Marriott, Bhageerath, Gokhalenagar, Pune, Maharashtra 411016, India')).toBe('Gokhalenagar, Pune');
    expect(areaOf('Shop 5 - Al Barsha 1 - Dubai - United Arab Emirates')).toBe('Al Barsha 1, Dubai');
    expect(areaOf('12 Example Road, Mumbai')).toBe('12 Example Road, Mumbai');
    expect(areaOf(null)).toBe(null);
  });

  it('checks what a phone number looks like', () => {
    expect(phoneTypeOf('+91 70300 73737')).toBe('mobile');
    expect(phoneTypeOf('+91 76662 22111')).toBe('mobile'); // listed as "either"; a 10-digit 6–9 number in India is a mobile
    expect(phoneTypeOf('+91 20 2553 1234')).toBe('landline');
    expect(phoneTypeOf('+971 50 000 1234')).toBe('mobile');
    expect(phoneTypeOf('+91 12345')).toBe('invalid');
    expect(phoneTypeOf(null)).toBe('none');
  });

  it('a call says for sure whether the number is right', () => {
    const place = { phoneType: 'mobile' } as Place;
    expect(phoneCheckOf(place, [])).toBe('mobile');
    expect(phoneCheckOf(place, ['no_answer', 'busy'])).toBe('mobile');
    expect(phoneCheckOf(place, ['interested'])).toBe('confirmed');
    expect(phoneCheckOf(place, ['wrong_number', 'call_back'])).toBe('wrong_number');
    expect(phoneCheckOf(null, [])).toBe('unknown');
  });

  it('BUSINESS_FINDER_DAILY_CAP=0 means no daily limit', () => {
    expect(finderConfigFromEnv({ GOOGLE_MAPS_API_KEY: 'k', BUSINESS_FINDER_DAILY_CAP: '0' }, false).dailyCap).toBe(null);
    expect(finderConfigFromEnv({ BUSINESS_FINDER_DAILY_CAP: '250' }, true).dailyCap).toBe(250);
    expect(finderConfigFromEnv({}, true).dailyCap).toBe(100);
  });
});
