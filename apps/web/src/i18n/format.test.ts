import { describe, expect, it } from 'vitest';
import { amountDigits, formatMoney, formatNumber } from './format';
import { browserLocale } from './locale-basics';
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
    expect(formatMoney('-1500.1', 'AED', 'AE')).toBe('AED -1,500.10');
    expect(formatMoney('1000', 'JPY', 'AE')).toBe('JPY 1,000');
    expect(formatMoney('1000.00', 'JPY', 'AE')).toBe('JPY 1,000');
  });

  it('Gulf currencies with three decimals (KWD, BHD, OMR) keep all three', () => {
    expect(amountDigits('12', 'KWD', 'AE')).toBe('12.000');
    expect(amountDigits('-1234567.891', 'BHD', 'AE')).toBe('-1,234,567.891');
    expect(amountDigits('5.5', 'OMR', 'AE')).toBe('5.500');
  });

  it('never cuts digits off a money value', () => {
    expect(() => amountDigits('-1500.125', 'AED', 'AE')).toThrow(/more decimals/);
    expect(() => amountDigits('1.999', 'INR', 'IN')).toThrow(/more decimals/);
    expect(() => amountDigits('1000.5', 'JPY', 'AE')).toThrow(/more decimals/);
    expect(amountDigits('1.5000', 'INR', 'IN')).toBe('1.50');
  });

  it('zero is never negative', () => {
    expect(amountDigits('-0', 'AED', 'AE')).toBe('0.00');
    expect(amountDigits('-0.000', 'INR', 'IN')).toBe('0.00');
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

  it('follows the company’s number-format setting over its country (M00-04)', () => {
    expect(amountDigits('1234567.5', 'AED', 'lakh')).toBe('12,34,567.50');
    expect(amountDigits('1234567.5', 'INR', 'international')).toBe('1,234,567.50');
    expect(formatNumber(1234567, 'lakh')).toBe('12,34,567');
  });

  it('a first visit opens in the browser’s language when we have it (M00-04)', () => {
    expect(browserLocale('ar-AE,ar;q=0.9,en;q=0.5')).toBe('ar');
    expect(browserLocale('fr-FR,hi;q=0.8,en;q=0.5')).toBe('hi');
    expect(browserLocale('de-DE')).toBe('en');
    expect(browserLocale(null)).toBe('en');
  });
});
