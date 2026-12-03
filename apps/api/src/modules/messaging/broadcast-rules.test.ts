// M07-03, M07-05, M07-06: the pure rules of broadcasts, without a database: money in decimals per
// currency, the promotional window move, SMS parts, the UAE opt-out line, India's DLT wording match
// and the SMS sender names per country.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../errors/api-error.js';
import { dltPattern, dltVariableCount, matchesDlt } from '../compliance/dlt-match.js';
import { loadPacks, PACKS_DIRECTORY } from '../country-packs/pack-schema.js';
import { budgetCheck, CurrencyTotals, optOutLine, remainingOf, smsParts, times, windowMove, withOptOut } from './broadcast-rules.js';
import { sendersOf } from './broadcasts.service.js';
import { headerTypeFor, parseSender } from './messaging-input.js';

const reason = (code: string, outcome: 'block' | 'warn', params: Record<string, unknown> = {}) => ({ code, outcome, params }) as never;
const fieldsOf = (work: () => unknown): { field: string; code: string }[] => {
  try {
    work();
  } catch (error) {
    if (error instanceof ApiError) return (error.fields ?? []) as { field: string; code: string }[];
    throw error;
  }
  return [];
};

describe('money (decimal text, per currency)', () => {
  it('multiplies and sums exactly, never mixing currencies', () => {
    expect(times('0.8631', 3)).toBe('2.5893');
    expect(times('0.1800', 2)).toBe('0.3600');
    expect(times('0.1', 3)).toBe('0.3000');
    const totals = new CurrencyTotals();
    totals.add('INR', '0.8631');
    totals.add('INR', '0.8631');
    totals.add('AED', '0.1600');
    expect(totals.lines()).toEqual([
      { currency: 'AED', amount: '0.1600', messages: 1 },
      { currency: 'INR', amount: '1.7262', messages: 2 },
    ]);
  });

  it('compares the estimate with the money left in the company currency only', () => {
    expect(remainingOf('100', ['40.5', '9.5'])).toBe('50.0000');
    expect(remainingOf('10', ['40'])).toBe('0.0000');
    const lines = [
      { currency: 'INR', amount: '2.5893', messages: 3 },
      { currency: 'USD', amount: '1.0000', messages: 1 },
    ];
    expect(budgetCheck(lines, 'INR', '1.0000')).toMatchObject({ status: 'over', estimate: '2.5893', otherCurrencies: ['USD'] });
    expect(budgetCheck(lines, 'INR', '2.5893')).toMatchObject({ status: 'within' });
    expect(budgetCheck(lines, 'INR', null)).toMatchObject({ status: 'no_budget' });
  });
});

describe('the promotional window', () => {
  it('moves a person to the next opening when the window is the only problem', () => {
    expect(windowMove({ reasons: [reason('outside_promotional_window', 'block', { nextAllowedAt: '2027-01-13T05:00:00.000Z' })] })).toEqual({ next: new Date('2027-01-13T05:00:00.000Z'), blocked: false });
    // The later of two windows wins.
    expect(
      windowMove({
        reasons: [reason('outside_promotional_window', 'block', { nextAllowedAt: '2027-01-13T05:00:00.000Z' }), reason('outside_recipient_window', 'block', { nextAllowedAt: '2027-01-13T06:00:00.000Z' })],
      }).next,
    ).toEqual(new Date('2027-01-13T06:00:00.000Z'));
  });

  it('never moves someone who is blocked for another reason, or when the window never opens', () => {
    expect(windowMove({ reasons: [reason('outside_promotional_window', 'block', { nextAllowedAt: '2027-01-13T05:00:00.000Z' }), reason('consent_missing', 'block')] }).blocked).toBe(true);
    expect(windowMove({ reasons: [reason('outside_promotional_window_no_next', 'block')] })).toEqual({ next: null, blocked: true });
    expect(windowMove({ reasons: [reason('opt_out_text_missing', 'warn')] })).toEqual({ next: null, blocked: false });
  });
});

describe('SMS', () => {
  const packs = loadPacks(PACKS_DIRECTORY);
  const ae = packs.get('AE')!;
  const india = packs.get('IN')!;

  it('counts parts: GSM-7 160 / 153, UCS-2 70 / 67', () => {
    expect(smsParts('a'.repeat(160))).toBe(1);
    expect(smsParts('a'.repeat(161))).toBe(2);
    expect(smsParts('ع'.repeat(70))).toBe(1);
    expect(smsParts('ع'.repeat(71))).toBe(2);
    expect(smsParts('')).toBe(1);
    // CW-6: at most 10 parts, the same cap for broadcasts and single sends.
    expect(smsParts('a'.repeat(160 * 20))).toBe(10);
    expect(smsParts('ع'.repeat(1600))).toBe(10);
  });

  it('M07-06: adds the UAE opt-out line to a promotional SMS that lacks it, in the message language; never twice', () => {
    const text = 'Weekend offer at Desert Bloom: 15% off with code WEEKEND15.';
    const line = optOutLine(ae, 'promotional', text, 'en');
    expect(line).toBe('To stop, send B to 7726');
    const sent = withOptOut(text, line);
    expect(sent).toBe(`${text}\nTo stop, send B to 7726`);
    expect(optOutLine(ae, 'promotional', sent, 'en')).toBeNull();
    expect(optOutLine(ae, 'promotional', 'عرض نهاية الأسبوع', 'ar')).toBe('للإلغاء أرسل B إلى 7726');
    // Transactional messages and India's SMS get nothing added.
    expect(optOutLine(ae, 'transactional', text, 'en')).toBeNull();
    expect(optOutLine(india, 'promotional', text, 'en')).toBeNull();
  });

  it('M07-05: the text must be the registered DLT wording with only {#var#} filled (each up to 30 characters)', () => {
    const registered = 'Hi {#var#}, Diwali sale at Lotus Home: 20% off with code {#var#}. Shop {#var#} -LOTUSH';
    expect(dltVariableCount(registered)).toBe(3);
    expect(matchesDlt('Hi Asha, Diwali sale at Lotus Home: 20% off with code FEST20. Shop https://lotus.example/diwali -LOTUSH', registered)).toBe(true);
    // Spaces are forgiven, words are not.
    expect(matchesDlt('Hi  Asha, Diwali sale at Lotus Home: 20% off with code FEST20.  Shop https://lotus.example/d -LOTUSH', registered)).toBe(true);
    expect(matchesDlt('Hi Asha, Diwali SALE at Lotus Home: 25% off with code FEST20. Shop x -LOTUSH', registered)).toBe(false);
    expect(matchesDlt(`Hi ${'A'.repeat(31)}, Diwali sale at Lotus Home: 20% off with code FEST20. Shop x -LOTUSH`, registered)).toBe(false);
    // Special characters in the registered text are taken literally.
    expect(dltPattern('Price: Rs.100 (+tax) {#var#}').test('Price: Rs.100 (+tax) today')).toBe(true);
    expect(dltPattern('Price: Rs.100 (+tax) {#var#}').test('Price: Rsx100 (+tax) today')).toBe(false);
  });

  it('M07-05 / M07-06: sender names with types; India needs DLT header ids, the UAE needs AD- for promotional (≤ 11)', () => {
    const india = parseSender('sms', { senderId: 'LOTUSH', dltEntityId: '1101000000000012345', headers: [{ name: 'LOTUSH-P', type: 'promotional', dltHeaderId: '1105000000000067891' }] }, 'IN');
    expect(india.headers).toEqual([{ name: 'LOTUSH-P', type: 'promotional', dltHeaderId: '1105000000000067891' }]);
    expect(fieldsOf(() => parseSender('sms', { headers: [{ name: 'LOTUSH-P', type: 'promotional' }] }, 'IN'))).toContainEqual({ field: 'headers[0].dltHeaderId', code: 'field_required' });
    expect(fieldsOf(() => parseSender('sms', { headers: [{ name: 'LOTUSH', type: 'promotional', dltHeaderId: '1' }, { name: 'lotush', type: 'service', dltHeaderId: '2' }] }, 'IN'))).toContainEqual({
      field: 'headers[1].name',
      code: 'sms_sender_duplicate',
    });

    expect(fieldsOf(() => parseSender('sms', { headers: [{ name: 'DESERT', type: 'promotional' }] }, 'AE'))).toContainEqual({ field: 'headers[0].name', code: 'sms_sender_ad_prefix' });
    expect(fieldsOf(() => parseSender('sms', { headers: [{ name: 'AD-DESERTBLOOM', type: 'promotional' }] }, 'AE'))).toContainEqual({ field: 'headers[0].name', code: 'sms_sender_too_long' });
    // India's DLT fields are not part of a UAE set-up.
    expect(fieldsOf(() => parseSender('sms', { dltEntityId: '1101000000000012345' }, 'AE'))).toContainEqual({ field: 'dltEntityId', code: 'field_invalid' });
    const uae = parseSender('sms', { senderId: 'AD-DESERT', headers: [{ name: 'AD-DESERT', type: 'promotional' }], localEntity: { entityName: 'Desert Bloom Trading LLC', tradeLicence: 'ded-1234567', status: 'verified' } }, 'AE');
    // The check's answer is never taken from the caller.
    expect(uae.localEntity).toEqual({ entityName: 'Desert Bloom Trading LLC', tradeLicence: 'DED-1234567', status: 'not_verified' });
  });

  it('an older set-up with one sender name still offers it; categories map to header types', () => {
    expect(sendersOf({ senderId: 'LOTUSH', dltHeaderId: '1105' })).toEqual([{ name: 'LOTUSH', type: 'transactional', dltHeaderId: '1105' }]);
    expect(headerTypeFor('promotional')).toBe('promotional');
    expect(headerTypeFor('service-explicit')).toBe('service');
    expect(headerTypeFor('service-implicit')).toBe('service');
    expect(headerTypeFor('transactional')).toBe('transactional');
  });
});
