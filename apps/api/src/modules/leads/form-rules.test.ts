// M08-01: the form rules (definition checks, publishing checks, answers, tracking) and the spam
// helpers (start token, proof of work, fingerprint) without a database.
import { describe, expect, it } from 'vitest';
import { checkAnswers, isSafeRedirect, leadDetailsFrom, publishProblems, readDefinition, readTracking, textIn } from './form-rules.js';
import { checkProofOfWork, fingerprint, readStartToken, solveProofOfWork, startToken, TOKEN_MAX_AGE_MS } from './form-spam.js';
import { isSafePattern } from './safe-pattern.js';

const base = () => ({
  languages: ['en', 'ar'],
  defaultLanguage: 'en',
  title: { en: 'Enquiry', ar: 'استفسار' },
  submitLabel: { en: 'Send', ar: 'إرسال' },
  fields: [
    { key: 'name', type: 'text', label: { en: 'Name', ar: 'الاسم' }, required: true, maps: 'name', minLength: 2 },
    { key: 'email', type: 'email', label: { en: 'Email', ar: 'البريد' }, required: true, maps: 'email' },
    { key: 'mobile', type: 'phone', label: { en: 'Mobile', ar: 'الجوال' }, required: false, maps: 'phone' },
    { key: 'size', type: 'select', label: { en: 'Size', ar: 'الحجم' }, required: true, options: [{ value: 's', label: { en: 'Small', ar: 'صغير' } }, { value: 'l', label: { en: 'Large', ar: 'كبير' } }] },
    { key: 'rooms', type: 'multi_select', label: { en: 'Rooms', ar: 'الغرف' }, required: false, options: [{ value: 'kitchen', label: { en: 'Kitchen', ar: 'مطبخ' } }, { value: 'living', label: { en: 'Living', ar: 'معيشة' } }] },
    { key: 'count', type: 'number', label: { en: 'How many', ar: 'كم' }, required: false, min: 1, max: 10 },
    { key: 'when', type: 'date', label: { en: 'When', ar: 'متى' }, required: false },
    { key: 'code', type: 'text', label: { en: 'Code', ar: 'الرمز' }, required: false, pattern: '[A-Z]{3}-[0-9]{2}' },
    { key: 'terms', type: 'checkbox', label: { en: 'I agree', ar: 'أوافق' }, required: true },
    { key: 'source', type: 'hidden', label: {}, required: true, value: 'diwali' },
  ],
  consents: ['email', 'whatsapp'],
  thankYou: { kind: 'message', message: { en: 'Thanks', ar: 'شكرًا' } },
  spam: { minSeconds: 3, challenge: 'proof_of_work', captcha: 'none' },
  doubleOptIn: true,
});

describe('Form definitions (M08-01)', () => {
  it('reads a full definition without problems and publishes it', () => {
    const { definition, problems } = readDefinition(base());
    expect(problems).toEqual([]);
    expect(definition.fields).toHaveLength(10);
    // A hidden field is never required and keeps its fixed value.
    expect(definition.fields[9]).toMatchObject({ type: 'hidden', required: false, value: 'diwali' });
    expect(publishProblems(definition)).toEqual([]);
  });

  it('refuses bad keys, duplicate keys and maps, unsafe patterns and an http redirect', () => {
    const raw = base();
    raw.fields.push({ key: 'email', type: 'email', label: { en: 'Again', ar: 'مرة' }, required: false, maps: 'email' } as never);
    raw.fields.push({ key: 'utm_source', type: 'text', label: { en: 'x', ar: 'x' }, required: false } as never);
    raw.fields.push({ key: 'slow', type: 'text', label: { en: 'x', ar: 'x' }, required: false, pattern: '(a+)+$' } as never);
    (raw as Record<string, unknown>).thankYou = { kind: 'redirect', url: 'http://lotushome.example/thanks' };
    const { problems } = readDefinition(raw);
    const codes = problems.map((problem) => `${problem.field}:${problem.code}`);
    expect(codes).toEqual(
      expect.arrayContaining(['definition.fields.10.key:form_field_key_taken', 'definition.fields.10.maps:form_field_map_taken', 'definition.fields.11.key:field_invalid', 'definition.fields.12.pattern:form_pattern_invalid', 'definition.thankYou.url:form_redirect_not_https']),
    );
    expect(isSafeRedirect('https://lotushome.example/thanks?x=1')).toBe(true);
    expect(isSafeRedirect('https://user:pw@lotushome.example/')).toBe(false);
    expect(isSafeRedirect('javascript:alert(1)')).toBe(false);
  });

  it('publishing needs every text in every language, a way to reach the person and the fields consent needs', () => {
    const raw = base();
    raw.title = { en: 'Enquiry' } as never;
    raw.fields = raw.fields.filter((field) => field.key !== 'mobile' && field.key !== 'email');
    const { definition } = readDefinition(raw);
    const codes = publishProblems(definition).map((problem) => `${problem.field}:${problem.code}`);
    expect(codes).toEqual(expect.arrayContaining(['definition.title.ar:form_text_missing', 'definition.fields:form_needs_contact_field', 'definition.consents:form_consent_needs_email', 'definition.consents:form_consent_needs_phone', 'definition.doubleOptIn:form_double_opt_in_needs_email']));
  });

  it('checks answers: required, email, phone in E.164 with the country code, choices, number range, date, pattern, checkbox', () => {
    const { definition } = readDefinition(base());
    const good = checkAnswers(definition, { name: '  Asha Rao ', email: 'ASHA@Example.IN', mobile: '098765 43210', size: 'l', rooms: ['kitchen'], count: '3', when: '2026-12-24', code: 'ABC-12', terms: true }, 'IN');
    expect(good.problems).toEqual([]);
    expect(good.answers).toMatchObject({ name: 'Asha Rao', email: 'asha@example.in', mobile: '+919876543210', size: 'l', rooms: ['kitchen'], count: '3', when: '2026-12-24', code: 'ABC-12', terms: true, source: 'diwali' });
    expect(good.person).toMatchObject({ name: 'Asha Rao', email: 'asha@example.in', phone: '+919876543210' });
    // A UAE number typed with +971 is read as such whatever the company's country.
    expect(checkAnswers(definition, { name: 'Omar', email: 'o@example.ae', mobile: '+971 50 123 4567', size: 's', terms: true }, 'IN').answers.mobile).toBe('+971501234567');
    const bad = checkAnswers(definition, { name: 'A', email: 'nope', mobile: '12', size: 'xl', rooms: ['garage'], count: '11', when: '2026-02-30', code: 'abc', terms: false }, 'IN');
    expect(Object.fromEntries(bad.problems.map((problem) => [problem.field, problem.code]))).toEqual({
      'answers.name': 'form_too_short',
      'answers.email': 'invalid_email',
      'answers.mobile': 'phone_invalid',
      'answers.size': 'invalid_choice',
      'answers.rooms': 'invalid_choice',
      'answers.count': 'form_number_out_of_range',
      'answers.when': 'field_invalid',
      'answers.code': 'form_pattern_mismatch',
      'answers.terms': 'field_required',
    });
    // A hidden field's value can never be set by the person.
    expect(checkAnswers(definition, { source: 'evil', name: 'Asha', email: 'a@example.in', size: 's', terms: true }, 'IN').answers.source).toBe('diwali');
  });

  it('keeps only UTM tags, ad click ids, the page and the referrer from the tracking data; texts fall back to the default language', () => {
    expect(readTracking({ utm_source: ' google ', utm_campaign: 'diwali-offer', evil: 'x', page: 'https://lotushome.example/diwali?utm_source=google', referrer: 'javascript:alert(1)' })).toEqual({
      utm: { utm_source: 'google', utm_campaign: 'diwali-offer' },
      page: 'https://lotushome.example/diwali?utm_source=google',
      referrer: null,
      via: null,
      clickIds: {},
    });
    // M08-02 / M08-03: the landing page or pop-up variant the form was shown on; anything else is dropped.
    expect(readTracking({ via: 'lp_lotushome_diwali_0001' }).via).toBe('lp_lotushome_diwali_0001');
    expect(readTracking({ via: 'pu_c0f80200-0000-4000-8000-000000000004_b' }).via).toBe('pu_c0f80200-0000-4000-8000-000000000004_b');
    expect(readTracking({ via: 'pu_x_c' }).via).toBeNull();
    expect(readTracking({ via: '<script>' }).via).toBeNull();
    expect(textIn({ en: 'Send' }, 'hi', 'en')).toBe('Send');
  });

  it('accepts simple patterns and refuses ones that could hang the server', () => {
    expect(isSafePattern('[A-Z]{3}-[0-9]{2}')).toBe(true);
    expect(isSafePattern('\\d{6}')).toBe(true);
    expect(isSafePattern('(a+)+$')).toBe(false);
    expect(isSafePattern('(\\w*)*')).toBe(false);
    expect(isSafePattern('(a)\\1')).toBe(false);
    expect(isSafePattern('(?=x)y')).toBe(false);
    expect(isSafePattern('[')).toBe(false);
  });
});

describe('Spam protection helpers (M08-01)', () => {
  const secret = 'x'.repeat(40);
  const now = new Date('2027-01-10T10:00:00Z');

  it('a start token is good only for its form, not forged and not older than a day', () => {
    const token = startToken(secret, 'fm_aaaaaaaaaaaaaaaaaaaa', now);
    expect(readStartToken(secret, 'fm_aaaaaaaaaaaaaaaaaaaa', token, new Date(now.getTime() + 5000))?.getTime()).toBe(now.getTime());
    expect(readStartToken(secret, 'fm_bbbbbbbbbbbbbbbbbbbb', token, now)).toBeNull();
    expect(readStartToken('y'.repeat(40), 'fm_aaaaaaaaaaaaaaaaaaaa', token, now)).toBeNull();
    expect(readStartToken(secret, 'fm_aaaaaaaaaaaaaaaaaaaa', `${token}x`, now)).toBeNull();
    expect(readStartToken(secret, 'fm_aaaaaaaaaaaaaaaaaaaa', token, new Date(now.getTime() + TOKEN_MAX_AGE_MS + 1))).toBeNull();
  });

  it('proof of work: a found nonce passes, another does not', () => {
    const token = startToken(secret, 'fm_aaaaaaaaaaaaaaaaaaaa', now);
    const nonce = solveProofOfWork(token, 10);
    expect(checkProofOfWork(token, nonce, 10)).toBe(true);
    expect(checkProofOfWork(token, 'abc', 10)).toBe(false);
    expect(checkProofOfWork(`${token}z`, nonce, 16)).toBe(false);
  });

  it('the same answers to the same form give the same fingerprint, in any key order', () => {
    expect(fingerprint(secret, 'f1', { a: '1', b: '2' })).toBe(fingerprint(secret, 'f1', { b: '2', a: '1' }));
    expect(fingerprint(secret, 'f1', { a: '1' })).not.toBe(fingerprint(secret, 'f2', { a: '1' }));
  });
});

describe('What the lead asked for, from the form answer (WF review WFB-01)', () => {
  it('budget (option label), message, need and timing land on the lead; contact fields and hidden values do not', () => {
    const definition = {
      languages: ['en'],
      defaultLanguage: 'en',
      fields: [
        { key: 'name', type: 'text', label: { en: 'Name' }, required: true, maps: 'name' },
        { key: 'email', type: 'email', label: { en: 'Email' }, required: true, maps: 'email' },
        { key: 'budget', type: 'select', label: { en: 'Budget' }, required: true, options: [{ value: 'b2', label: { en: '₹5,000–₹20,000' } }] },
        { key: 'occasion', type: 'hidden', label: { en: 'Occasion' }, required: false, value: 'diwali' },
        { key: 'interest', type: 'text', label: { en: 'Looking for' }, required: false },
        { key: 'visit_date', type: 'text', label: { en: 'When' }, required: false },
        { key: 'message', type: 'textarea', label: { en: 'Anything else?' }, required: false },
      ],
    } as unknown as Parameters<typeof leadDetailsFrom>[0];
    const details = leadDetailsFrom(definition, { name: 'Gita', email: 'g@example.test', budget: 'b2', occasion: 'diwali', interest: 'Lamps', visit_date: 'This week', message: 'A gift for my mother' }, 'en');
    expect(details).toEqual({ budget: '₹5,000–₹20,000', need: 'Lamps', urgency: 'This week', message: 'A gift for my mother' });
  });
});
