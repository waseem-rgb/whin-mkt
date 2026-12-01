import { describe, expect, it } from 'vitest';
import { amountDigits, formatMoney, formatNumber } from './format';
import { directionOf, fillIn, resolveLocale } from './locale-basics';
import { translator } from './translate';

describe('numbers and money (M00-06)', () => {
  it('India groups in lakh and crore', () => {
    expect(formatNumber(1234567, 'IN')).toBe('12,34,567');
    expect(formatNumber(123456789, 'IN')).toBe('12,34,56,789');
    expect(amountDigits('1234567.5', 'INR', 'IN')).toBe('12,34,567.50');
  });

  it('the UAE groups in thousands', () => {
    expect(formatNumber(1234567, 'AE')).toBe('1,234,567');
    expect(amountDigits('1234567.5', 'AED', 'AE')).toBe('1,234,567.50');
  });

  it('money always shows its currency code and the decimals of that currency', () => {
    expect(formatMoney('99', 'INR', 'IN')).toBe('INR 99.00');
    expect(formatMoney('-1500.125', 'AED', 'AE')).toBe('AED -1,500.12');
    expect(formatMoney('1000', 'JPY', 'AE')).toBe('JPY 1,000');
  });

  it('keeps exact digits of large amounts (no floating point)', () => {
    expect(amountDigits('98765432109876543.21', 'INR', 'IN')).toBe('98,76,54,32,10,98,76,543.21');
  });

  it('refuses things that are not decimal amounts', () => {
    expect(() => amountDigits('1e5', 'INR', 'IN')).toThrow();
    expect(() => amountDigits('12,000', 'INR', 'IN')).toThrow();
  });
});

describe('language basics (M00-06)', () => {
  it('Arabic is right to left, English and Hindi left to right', () => {
    expect(directionOf('ar')).toBe('rtl');
    expect(directionOf('en')).toBe('ltr');
    expect(directionOf('hi')).toBe('ltr');
  });

  it('an unknown or missing language falls back to English', () => {
    expect(resolveLocale('fr')).toBe('en');
    expect(resolveLocale(undefined)).toBe('en');
    expect(resolveLocale('hi')).toBe('hi');
  });

  it('fills placeholders and leaves unknown ones visible', () => {
    expect(fillIn('Show {count} more', { count: 5 })).toBe('Show 5 more');
    expect(fillIn('Hello {name}', {})).toBe('Hello {name}');
  });

  it('t() fills values and shows a missing key as itself', () => {
    const t = translator({ 'ui.showMore': 'Show {count} more' });
    expect(t('ui.showMore', { count: 3 })).toBe('Show 3 more');
    expect(t('ui.close')).toBe('ui.close');
  });
});
