// M08-07 / M08-10 without a database: every site's sample notification email is read by its parser
// (name, phone, email, listing, enquiry id), consent counts only with the site's words naming a
// channel, webhook payloads and CSV rows read the same way; and the ROI arithmetic is exact.
import { describe, expect, it } from 'vitest';
import { moneyText, per, roiOf, share, units } from './lead-roi.service.js';
import { answerOf, questionText, readQuestions } from './qualifying.service.js';
import { parseSiteEmail, parseSitePayload, parseSiteRow, readConsent, SITE_CODES, SITES } from './site-lead-sites.js';

describe('Lead site parsers (M08-07)', () => {
  it.each(SITE_CODES)('%s: the sample notification email is read', (code) => {
    const email = SITES[code].sample('ab12cd');
    const lead = parseSiteEmail(code, email);
    expect(lead).not.toBeNull();
    expect(lead!.fields.name).toBeTruthy();
    expect(lead!.fields.phone ?? lead!.fields.email).toBeTruthy();
    expect(lead!.enquiryId).toContain('ab12cd');
    if (code !== 'justdial') expect(lead!.fields.email).toMatch(/@example\.(in|ae)$/);
    expect(lead!.fields.listing ?? lead!.fields.need).toBeTruthy();
    // The sample is a made-up email in a .example domain, never a real site's address.
    expect(email.from).toMatch(/\.example$/);
  });

  it('IndiaMART: product, company, budget and timeline are kept; no consent line means no consent', () => {
    const lead = parseSiteEmail('indiamart', SITES.indiamart.sample('x1'))!;
    expect(lead.fields).toMatchObject({ name: 'Anil Kumar', company: 'Kumar Interiors', listing: 'Teak Wood Sofa Set', budget: 'Rs. 60,000 to 80,000', urgency: 'Within 2 weeks', city: 'Pune, Maharashtra' });
    expect(lead.consent).toBeNull();
  });

  it('Bayut: the site states email consent in its own words (email only)', () => {
    const lead = parseSiteEmail('bayut', SITES.bayut.sample('x2'))!;
    expect(lead.consent).toEqual({ wording: 'The enquirer agreed to be contacted by email about this property.', purposes: ['email'] });
  });

  it('consent: a "no", or words naming no channel, is never consent', () => {
    expect(readConsent('The buyer did not agree to marketing by email')).toBeNull();
    expect(readConsent('Agreed to the terms')).toBeNull();
    expect(readConsent('Agreed to be contacted by WhatsApp, SMS and phone calls')!.purposes).toEqual(['whatsapp', 'sms', 'calls']);
  });

  it('an email with no phone or email address is not a lead; the same email twice gets the same id', () => {
    expect(parseSiteEmail('sulekha', { from: 'x@sulekha.example', subject: 'Hi', text: 'Name: Nobody\nService: Painting' })).toBeNull();
    const text = { from: 'x@y.example', subject: 'New', text: 'Name: A B\nPhone: 9911000001\nService: Painting' };
    expect(parseSiteEmail('sulekha', text)!.enquiryId).toBe(parseSiteEmail('sulekha', text)!.enquiryId);
    expect(parseSiteEmail('sulekha', text)!.enquiryId).toMatch(/^fp-/);
  });

  it('webhook payloads and CSV rows', () => {
    expect(parseSitePayload('housing', { enquiryId: 'H-1', name: 'P M', phone: '9911000002', listing: '2 BHK', consent: { wording: 'Happy to get email updates' } })).toMatchObject({ enquiryId: 'H-1', fields: { name: 'P M', phone: '9911000002', listing: '2 BHK' }, consent: { purposes: ['email'] } });
    expect(parseSitePayload('housing', { type: 'email', ...SITES.housing.sample('q9') })!.enquiryId).toBe('HC-q9');
    expect(parseSitePayload('housing', { name: 'No contact' })).toBeNull();
    const row = { name: 'R S', email: 'r.s@example.in', listing: 'Villa' } as Record<string, string>;
    expect(parseSiteRow('acres99', (field) => row[field], 2, 'export.csv')).toMatchObject({ fields: { name: 'R S', email: 'r.s@example.in', listing: 'Villa' }, consent: null });
  });
});

describe('ROI arithmetic (M08-10)', () => {
  it('exact money: units, rounding to the currency, cost per item, ROI', () => {
    expect(units('1500.5')).toBe(15_005_000n);
    expect(moneyText(units('10'), 'INR')).toBe('10.00');
    expect(moneyText(units('1.005'), 'AED')).toBe('1.01');
    expect(moneyText(units('1.0005'), 'KWD')).toBe('1.001');
    expect(per(units('15000'), 3, 'INR')).toBe('5000.00');
    expect(per(units('100'), 3, 'INR')).toBe('33.33');
    expect(per(units('100'), 0, 'INR')).toBeNull();
    expect(roiOf(units('72000'), units('15000'))).toBe('380.00');
    // M10 fix round 1 (CW-10): rounded half up (away from zero), as WD-87 says.
    expect(roiOf(units('5000'), units('15000'))).toBe('-66.67');
    expect(roiOf(units('82500'), units('25004.32'))).toBe('229.94');
    expect(roiOf(0n, units('15000'))).toBeNull();
    expect(roiOf(units('10'), 0n)).toBeNull();
  });

  it('shares a campaign\'s spend among sources exactly (nothing lost or made up)', () => {
    const parts = share(units('100'), [1, 2]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(units('100'));
    expect(parts[0]).toBe(333_333n);
    expect(share(units('10'), [0, 0])).toEqual([0n, 0n]);
  });
});

describe('Qualifying questions (M08-08)', () => {
  it('checks questions: at most 5, buttons with 2–3 short choices, one field each', () => {
    expect(readQuestions([{ kind: 'buttons', text: 'Budget?', options: ['Low', 'High'], field: 'budget' }])).toEqual([{ id: 'q1', kind: 'buttons', text: 'Budget?', options: ['Low', 'High'], field: 'budget' }]);
    expect(() => readQuestions(Array.from({ length: 6 }, () => ({ kind: 'text', text: 'Q', field: 'city' })))).toThrow();
    expect(() => readQuestions([{ kind: 'buttons', text: 'B', options: ['Only one'], field: 'budget' }])).toThrow();
    expect(() => readQuestions([{ kind: 'buttons', text: 'B', options: ['a', 'b', 'c', 'd'], field: 'budget' }])).toThrow();
    expect(() => readQuestions([{ kind: 'text', text: 'A', field: 'city' }, { kind: 'text', text: 'B', field: 'city' }])).toThrow();
    expect(() => readQuestions([{ kind: 'text', text: 'A', field: 'email' }])).toThrow();
  });

  it('buttons go as numbered choices; the number or the words answer them', () => {
    const question = { id: 'q1', kind: 'buttons' as const, text: 'When?', options: ['This week', 'This month'], field: 'timeline' as const };
    expect(questionText(question)).toBe('When?\n1. This week\n2. This month');
    expect(answerOf(question, '2')).toBe('This month');
    expect(answerOf(question, 'this week')).toBe('This week');
    expect(answerOf(question, 'maybe later')).toBeNull();
    expect(answerOf({ ...question, kind: 'text', options: [] }, ' Pune ')).toBe('Pune');
  });
});
