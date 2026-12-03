// M07-03: message prices are shown exactly as the API gives them (decimal text, never floats).
import { describe, expect, it } from 'vitest';
import { messageMoney } from './broadcasts';

describe('messageMoney', () => {
  it('keeps every decimal the price has, at least two, with the currency code', () => {
    expect(messageMoney('0.8631', 'INR')).toBe('INR 0.8631');
    expect(messageMoney('4.3150', 'INR')).toBe('INR 4.315');
    expect(messageMoney('0.2900', 'AED')).toBe('AED 0.29');
    expect(messageMoney('1234567.5', 'INR')).toBe('INR 1,234,567.50');
    expect(messageMoney('12', 'USD')).toBe('USD 12.00');
  });
});
