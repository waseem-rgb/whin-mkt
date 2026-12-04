// M14-02: money, ticket types, promo codes, refunds and signed links as pure functions.
import { describe, expect, it } from 'vitest';
import { receiptBlock, moneyText, receiptPage, type ReceiptData } from './receipt.js';
import {
  cleanCode,
  fromMinor,
  linkToken,
  normalised,
  priceAfter,
  promoRefusal,
  readLinkToken,
  readPromo,
  readRefundAmount,
  readTicketType,
  receiptNumber,
  taxInside,
  ticketSaleState,
  toMinor,
} from './payment-rules.js';
import { followUpContent } from './followups.service.js';

const TYPE_A = '11111111-1111-4111-8111-111111111111';
const TYPE_B = '22222222-2222-4222-8222-222222222222';
const TENANT = '33333333-3333-4333-8333-333333333333';
const RECORD = '44444444-4444-4444-8444-444444444444';

describe('money in minor units (no floating point)', () => {
  it('reads and writes amounts in the currency’s decimals', () => {
    expect(toMinor('1499', 'INR')).toBe(149_900n);
    expect(toMinor('1499.5', 'INR')).toBe(149_950n);
    expect(toMinor('0.10', 'AED')).toBe(10n);
    expect(toMinor('1499.505', 'INR')).toBeNull();
    expect(toMinor('1499.500', 'INR')).toBe(149_950n);
    expect(toMinor('-5', 'INR')).toBeNull();
    expect(toMinor('1e3', 'INR')).toBeNull();
    expect(fromMinor(149_950n, 'INR')).toBe('1499.50');
    expect(fromMinor(5n, 'AED')).toBe('0.05');
    expect(normalised('1499.500', 'INR')).toBe('1499.50');
    expect(normalised('0', 'INR')).toBe('0.00');
  });

  it('the tax inside a price that includes it (GST 18%, VAT 5%), half up', () => {
    // 1499.00 incl. 18%: 1499 × 18 / 118 = 228.661 → 228.66
    expect(fromMinor(taxInside(149_900n, '18'), 'INR')).toBe('228.66');
    // 1349.10 incl. 18%: 205.7949 → 205.79
    expect(fromMinor(taxInside(134_910n, '18'), 'INR')).toBe('205.79');
    // 105.00 incl. 5% = 5.00
    expect(fromMinor(taxInside(10_500n, '5'), 'AED')).toBe('5.00');
    expect(taxInside(10_000n, '0')).toBe(0n);
    expect(taxInside(10_000n, 'abc')).toBe(0n);
  });
});

describe('ticket types', () => {
  const ctx = { currency: 'INR', timeZone: 'Asia/Kolkata', defaultLanguage: 'en' as const };

  it('a paid type with a price, its own capacity and a sales window in the event’s zone', () => {
    const read = readTicketType({ name: { en: 'VIP', hi: 'वीआईपी' }, kind: 'paid', price: '1499', capacity: '10', salesStartLocal: '2026-11-01T09:00', salesEndLocal: '2026-11-10T18:00' }, ctx);
    expect(read.problems).toEqual([]);
    expect(read.input).toMatchObject({ kind: 'paid', price: '1499.00', capacity: 10, status: 'active' });
    expect(read.input.salesStartAt?.toISOString()).toBe('2026-11-01T03:30:00.000Z');
  });

  it('refuses a paid type without a price, a name in the default language, or a window that ends first', () => {
    const read = readTicketType({ name: { hi: 'वीआईपी' }, kind: 'paid', price: '0', capacity: 0, salesStartLocal: '2026-11-10T09:00', salesEndLocal: '2026-11-01T09:00' }, ctx);
    expect(read.problems.map((problem) => `${problem.field}:${problem.code}`)).toEqual(['name.en:field_required', 'price:event_ticket_price_invalid', 'capacity:event_capacity_invalid', 'salesEndLocal:event_window_invalid']);
    expect(readTicketType({ name: { en: 'X' }, kind: 'paid', price: '10.005' }, ctx).problems[0]).toMatchObject({ field: 'price' });
    expect(readTicketType({ name: { en: 'Free' }, kind: 'free', price: '99' }, ctx).input.price).toBe('0');
    expect(readTicketType({ name: { en: 'X' }, kind: 'gift' }, ctx).problems[0]).toMatchObject({ field: 'kind', code: 'invalid_choice' });
  });

  it('whether a type can be bought now', () => {
    const now = new Date('2026-11-05T00:00:00Z');
    const base = { status: 'active', capacity: 10, salesStartAt: null, salesEndAt: null };
    expect(ticketSaleState(base, 3, now)).toBe('on_sale');
    expect(ticketSaleState(base, 10, now)).toBe('sold_out');
    expect(ticketSaleState({ ...base, status: 'hidden' }, 0, now)).toBe('hidden');
    expect(ticketSaleState({ ...base, salesStartAt: new Date('2026-11-06T00:00:00Z') }, 0, now)).toBe('not_yet');
    expect(ticketSaleState({ ...base, salesEndAt: now }, 0, now)).toBe('ended');
  });
});

describe('promo codes', () => {
  const ctx = { currency: 'INR', timeZone: 'Asia/Kolkata', ticketTypeIds: [TYPE_A, TYPE_B] };

  it('codes are kept in capitals; percent 1–100 or a fixed amount; only the event’s types', () => {
    expect(cleanCode(' diwali10 ')).toBe('DIWALI10');
    expect(cleanCode('ab')).toBeNull();
    expect(cleanCode('no spaces')).toBeNull();
    const read = readPromo({ code: 'diwali10', kind: 'percent', value: 10, ticketTypeIds: [TYPE_A], maxUses: '20' }, ctx);
    expect(read.problems).toEqual([]);
    expect(read.input).toMatchObject({ code: 'DIWALI10', kind: 'percent', value: '10', ticketTypeIds: [TYPE_A], maxUses: 20, active: true });
    expect(readPromo({ code: 'X1', kind: 'percent', value: 150 }, ctx).problems.map((problem) => problem.code)).toEqual(['event_promo_code_invalid', 'event_promo_value_invalid']);
    expect(readPromo({ code: 'FLAT200', kind: 'fixed', value: '200' }, ctx).input.value).toBe('200.00');
    expect(readPromo({ code: 'FLAT200', kind: 'fixed', value: '200', ticketTypeIds: [RECORD] }, ctx).problems[0]).toMatchObject({ field: 'ticketTypeIds' });
  });

  it('why a code does not apply now', () => {
    const now = new Date('2026-11-05T00:00:00Z');
    const promo = { kind: 'percent' as const, value: '10', ticketTypeIds: [TYPE_A], maxUses: 2, validFrom: null, validUntil: null, active: true };
    expect(promoRefusal(promo, { id: TYPE_A, kind: 'paid' }, 1, now)).toBeNull();
    expect(promoRefusal(promo, { id: TYPE_A, kind: 'paid' }, 2, now)).toBe('event_promo_used_up');
    expect(promoRefusal(promo, { id: TYPE_B, kind: 'paid' }, 0, now)).toBe('event_promo_not_for_ticket');
    expect(promoRefusal({ ...promo, ticketTypeIds: [] }, { id: TYPE_B, kind: 'free' }, 0, now)).toBe('event_promo_not_for_ticket');
    expect(promoRefusal({ ...promo, active: false }, { id: TYPE_A, kind: 'paid' }, 0, now)).toBe('event_promo_not_valid');
    expect(promoRefusal({ ...promo, validUntil: now }, { id: TYPE_A, kind: 'paid' }, 0, now)).toBe('event_promo_not_valid');
    expect(promoRefusal({ ...promo, validFrom: new Date('2026-11-06T00:00:00Z') }, { id: TYPE_A, kind: 'paid' }, 0, now)).toBe('event_promo_not_valid');
  });

  it('the price after a code never goes below zero', () => {
    expect(priceAfter('1499.00', 'INR', { kind: 'percent', value: '10' })).toEqual({ list: '1499.00', discount: '149.90', total: '1349.10' });
    expect(priceAfter('999.99', 'INR', { kind: 'percent', value: '15' })).toEqual({ list: '999.99', discount: '150.00', total: '849.99' });
    expect(priceAfter('100.00', 'AED', { kind: 'fixed', value: '250.00' })).toEqual({ list: '100.00', discount: '100.00', total: '0.00' });
    expect(priceAfter('100.00', 'AED', null)).toEqual({ list: '100.00', discount: '0.00', total: '100.00' });
  });
});

describe('refund amounts', () => {
  it('full by default; partial up to what is left', () => {
    const order = { total: '1499.00', refunded: '0.00', currency: 'INR' };
    expect(readRefundAmount(undefined, order)).toEqual({ amount: '1499.00', full: true });
    expect(readRefundAmount('500', order)).toEqual({ amount: '500.00', full: false });
    expect(readRefundAmount('999', { ...order, refunded: '500.00' })).toEqual({ amount: '999.00', full: true });
    expect(readRefundAmount('1000', { ...order, refunded: '500.00' })).toBeNull();
    expect(readRefundAmount('0', order)).toBeNull();
    expect(readRefundAmount(12, order)).toBeNull();
    expect(readRefundAmount(undefined, { ...order, refunded: '1499.00' })).toBeNull();
  });
});

describe('signed links and receipt numbers', () => {
  it('a link token names one record of one company and cannot be changed or reused for another purpose', () => {
    const token = linkToken('secret-secret-secret-secret-secret', 'mock-checkout', TENANT, RECORD);
    expect(readLinkToken('secret-secret-secret-secret-secret', 'mock-checkout', token)).toEqual({ tenantId: TENANT, id: RECORD });
    expect(readLinkToken('secret-secret-secret-secret-secret', 'receipt', token)).toBeNull();
    expect(readLinkToken('another-secret-another-secret-xx', 'mock-checkout', token)).toBeNull();
    expect(readLinkToken('secret-secret-secret-secret-secret', 'mock-checkout', `${token}x`)).toBeNull();
    expect(readLinkToken('secret-secret-secret-secret-secret', 'mock-checkout', 42)).toBeNull();
    expect(receiptNumber('2026', 123)).toBe('R-2026-000123');
  });
});

describe('the receipt', () => {
  const data: ReceiptData = {
    number: 'R-2026-000007',
    paidAt: new Date('2026-11-02T10:00:00Z'),
    timeZone: 'Asia/Kolkata',
    status: 'paid',
    company: { legalName: 'Lotus Retail Pvt Ltd', address: '14 Hill Road, Mumbai', taxRegistrationLabel: 'GSTIN', taxRegistration: '27AAACL1234F1Z5' },
    brand: 'Lotus Home',
    event: 'Diwali showroom evening',
    eventWhen: '5 Nov 2026, 6:00 pm',
    ticket: 'VIP preview',
    buyer: { name: 'Asha Rao', email: 'asha@example.test' },
    currency: 'INR',
    listPrice: '1499.00',
    discount: '149.90',
    promoCode: 'DIWALI10',
    total: '1349.10',
    tax: { label: 'GST', rate: '18', amount: '205.80' },
    provider: 'mock_gateway',
    invoiceNumber: null,
    refunds: [],
  };

  it('money in the reader’s locale with Latin digits, the GST part inside and the company details', () => {
    expect(moneyText('1349.10', 'INR', 'en')).toBe('₹1,349.10');
    expect(moneyText('123456.50', 'AED', 'ar')).toMatch(/123,456\.50/);
    const block = receiptBlock(data, 'en');
    expect(block.text).toContain('GSTIN: 27AAACL1234F1Z5');
    expect(block.text).toContain('Includes GST at 18% (₹205.80)');
    expect(block.text).toContain('Discount (DIWALI10): −₹149.90');
    expect(block.text).toContain('not a tax invoice');
    const page = receiptPage(data, 'ar');
    expect(page).toContain('dir="rtl"');
    expect(page).toContain('إيصال دفع');
    expect(receiptPage({ ...data, buyer: { name: '<script>', email: null } }, 'en')).not.toContain('<script>');
  });
});

describe('follow-up content (WD-198)', () => {
  it('a recording link alone is transactional; a survey (or a plain thank-you) is marketing', () => {
    const online = { type: 'online', recording_url: 'https://video.example/r', survey_url: null };
    expect(followUpContent(online, 'en')).toMatchObject({ marketing: false });
    expect(followUpContent(online, 'en').block?.text).toContain('https://video.example/r');
    expect(followUpContent({ ...online, survey_url: 'https://forms.example/s' }, 'en').marketing).toBe(true);
    expect(followUpContent({ ...online, recording_url: null }, 'en')).toMatchObject({ marketing: true, block: undefined });
    // In person: a recording link is never offered.
    expect(followUpContent({ ...online, type: 'in_person' }, 'en')).toMatchObject({ marketing: true, block: undefined });
    expect(followUpContent(online, 'ar').block?.html).toContain('https://video.example/r');
  });
});
