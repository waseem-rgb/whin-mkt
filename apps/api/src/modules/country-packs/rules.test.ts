// M00-07: every India and UAE rule, with passing, failing and boundary cases.
import { describe, expect, it } from 'vitest';
import { loadPacks, PACKS_DIRECTORY } from './pack-schema.js';
import type { CheckResult, LoadedPack, Send } from './pack-types.js';
import { ALL_REASON_MESSAGES, reasonMessage, type ReasonCode } from './reason-messages.js';
import { checkSend, RULE_TYPES } from './rules.js';

const packs = loadPacks(PACKS_DIRECTORY);
const IN = packs.get('IN') as LoadedPack;
const AE = packs.get('AE') as LoadedPack;
const NOW = new Date('2026-12-01T08:00:00Z'); // 13:30 IST, 12:00 Dubai

type Patch = {
  [K in keyof Send]?: Send[K] extends object | undefined ? Partial<NonNullable<Send[K]>> : Send[K];
};

function merge(base: Send, patch: Patch): Send {
  return {
    ...base,
    ...patch,
    recipient: { ...base.recipient, ...patch.recipient },
    sender: { ...base.sender, ...patch.sender },
    content: { ...base.content, ...patch.content },
    company: { ...base.company, ...patch.company },
  } as Send;
}

/** An Indian promotional SMS that passes every rule; each test changes one thing. */
function inSms(patch: Patch = {}): Send {
  return merge(
    {
      channel: 'sms',
      category: 'promotional',
      scheduledAt: '2026-12-01T12:00:00+05:30',
      recipient: { country: 'IN', consents: [{ purpose: 'marketing', status: 'given' }], dndRegistered: false },
      sender: { smsSenderId: '123456', dltEntityId: '1101000000001', dltHeaderId: '1105000000002', dltTemplateId: '1107000000003' },
      content: { text: 'Diwali sale: 20% off everything this week.', language: 'en' },
      company: { country: 'IN', jurisdiction: 'national' },
    },
    patch,
  );
}

/** A UAE promotional SMS that passes every rule. */
function aeSms(patch: Patch = {}): Send {
  return merge(
    {
      channel: 'sms',
      category: 'promotional',
      scheduledAt: '2026-12-01T10:00:00+04:00',
      recipient: { country: 'AE', consents: [{ purpose: 'marketing', status: 'given' }], dndRegistered: false },
      sender: { smsSenderId: 'AD-WHIN' },
      content: { text: 'National Day sale: 30% off. Reply STOP to opt out', language: 'en' },
      company: { country: 'AE', jurisdiction: 'mainland' },
    },
    patch,
  );
}

function whatsapp(country: 'IN' | 'AE', patch: Patch = {}): Send {
  const base = country === 'IN' ? inSms() : aeSms();
  return merge(
    {
      ...base,
      channel: 'whatsapp',
      category: 'marketing',
      sender: { whatsappTemplateId: 'winter_sale', whatsappTemplateCategory: 'marketing', whatsappTemplateLanguage: 'en', hasOptOutButton: true },
    },
    patch,
  );
}

function email(country: 'IN' | 'AE', patch: Patch = {}): Send {
  const base = country === 'IN' ? inSms() : aeSms();
  return merge({ ...base, channel: 'email', sender: { emailFrom: 'news@example.com', hasUnsubscribeLink: true } }, patch);
}

const check = (pack: LoadedPack, send: Send, now = NOW) => checkSend(pack, send, now);
const codes = (result: CheckResult) => result.reasons.map((reason) => `${reason.rule}:${reason.code}`);

describe('the base sends pass (M00-07)', () => {
  it('an Indian promotional SMS with consent, DLT ids, no DND, at noon IST passes', () => {
    const result = check(IN, inSms());
    expect(result).toMatchObject({ pack: 'IN', outcome: 'pass', reasons: [] });
    expect(result.checked).toEqual(['in.privacy.dpdp-consent', 'in.sms.dlt-template', 'in.sms.dnd', 'in.promo.window', 'in.content.language']);
  });

  it('a UAE promotional SMS from AD-WHIN with opt-out text at 10:00 Dubai passes', () => {
    expect(check(AE, aeSms())).toMatchObject({ pack: 'AE', outcome: 'pass', reasons: [] });
  });

  it('uses `now` when the send has no scheduled time', () => {
    const result = check(AE, aeSms({ scheduledAt: undefined }));
    expect(result.at).toBe(NOW.toISOString());
    expect(result.outcome).toBe('pass');
  });
});

describe('India: in.privacy.dpdp-consent (DPDP purpose-wise consent)', () => {
  it('blocks marketing without consent', () => {
    const result = check(IN, inSms({ recipient: { consents: [] } }));
    expect(result.outcome).toBe('block');
    expect(codes(result)).toEqual(['in.privacy.dpdp-consent:consent_missing']);
    expect(result.reasons[0]?.params).toEqual({ purpose: 'marketing' });
  });
  it('blocks when consent was withdrawn', () => {
    const consents = [
      { purpose: 'marketing', status: 'given' as const },
      { purpose: 'marketing', status: 'withdrawn' as const },
    ];
    expect(codes(check(IN, inSms({ recipient: { consents } })))).toEqual(['in.privacy.dpdp-consent:consent_withdrawn']);
  });
  it('passes when consent was given again after a withdrawal (the last record counts)', () => {
    const consents = [
      { purpose: 'marketing', status: 'withdrawn' as const },
      { purpose: 'marketing', status: 'given' as const },
    ];
    expect(check(IN, inSms({ recipient: { consents } })).outcome).toBe('pass');
  });
  it('consent for another purpose does not count', () => {
    expect(codes(check(IN, inSms({ recipient: { consents: [{ purpose: 'service', status: 'given' }] } })))).toEqual([
      'in.privacy.dpdp-consent:consent_missing',
    ]);
  });
  it('does not apply to a transactional message', () => {
    expect(check(IN, inSms({ category: 'transactional', recipient: { consents: [] } })).outcome).toBe('pass');
  });
});

describe('India: in.sms.dlt-template (TRAI DLT ids)', () => {
  it('blocks an SMS without its DLT content template id, naming it', () => {
    const result = check(IN, inSms({ sender: { dltTemplateId: '' } }));
    expect(codes(result)).toEqual(['in.sms.dlt-template:registration_ids_missing']);
    expect(result.reasons[0]?.params).toEqual({ registry: 'DLT', missing: 'dltTemplateId' });
  });
  it('names every missing id', () => {
    const result = check(IN, inSms({ sender: { dltEntityId: undefined, dltHeaderId: '  ', dltTemplateId: undefined } }));
    expect(result.reasons[0]?.params.missing).toBe('dltEntityId, dltHeaderId, dltTemplateId');
  });
  it('applies to transactional SMS too, and passes with all ids', () => {
    expect(check(IN, inSms({ category: 'transactional', sender: { dltHeaderId: undefined } })).outcome).toBe('block');
    expect(check(IN, inSms({ category: 'transactional' })).outcome).toBe('pass');
  });
});

describe('India: in.sms.dnd (NCPR / DND)', () => {
  it('blocks a promotional SMS to a DND-registered number', () => {
    const result = check(IN, inSms({ recipient: { dndRegistered: true } }));
    expect(codes(result)).toEqual(['in.sms.dnd:dnd_registered']);
    expect(result.reasons[0]?.params).toEqual({ registry: 'NCPR' });
  });
  it('blocks when the number was not checked against DND', () => {
    expect(codes(check(IN, inSms({ recipient: { dndRegistered: undefined } })))).toEqual(['in.sms.dnd:dnd_status_unknown']);
  });
  it('lets a transactional SMS reach a DND-registered number', () => {
    expect(check(IN, inSms({ category: 'transactional', recipient: { dndRegistered: true } })).outcome).toBe('pass');
  });
});

describe('India: in.promo.window (10:00–21:00 IST)', () => {
  const at = (scheduledAt: string, patch: Patch = {}) => check(IN, inSms({ scheduledAt, ...patch }));

  it('10:00 IST exactly is allowed, 09:59 is not', () => {
    expect(at('2026-12-01T10:00:00+05:30').outcome).toBe('pass');
    expect(codes(at('2026-12-01T09:59:00+05:30'))).toEqual(['in.promo.window:outside_promotional_window']);
  });
  it('20:59 IST is allowed, 21:00 exactly is not', () => {
    expect(at('2026-12-01T20:59:00+05:30').outcome).toBe('pass');
    expect(at('2026-12-01T21:00:00+05:30').outcome).toBe('block');
  });
  it('a time given in UTC is read in Asia/Kolkata', () => {
    expect(at('2026-12-01T04:30:00Z').outcome).toBe('pass'); // 10:00 IST
    expect(at('2026-12-01T04:29:00Z').outcome).toBe('block'); // 09:59 IST
  });
  it('gives the next allowed time', () => {
    const reason = at('2026-12-01T15:30:00Z').reasons[0]; // 21:00 IST
    expect(reason?.params).toMatchObject({
      start: '10:00',
      end: '21:00',
      timeZone: 'Asia/Kolkata',
      localTime: '2026-12-01 21:00',
      nextAllowedLocal: '2026-12-02 10:00',
      nextAllowedAt: '2026-12-02T04:30:00.000Z',
    });
  });
  it('also covers WhatsApp marketing and promotional push, not email', () => {
    expect(check(IN, whatsapp('IN', { scheduledAt: '2026-12-01T22:00:00+05:30' })).outcome).toBe('block');
    expect(check(IN, { ...inSms({ scheduledAt: '2026-12-01T22:00:00+05:30' }), channel: 'push' }).outcome).toBe('block');
    expect(check(IN, email('IN', { scheduledAt: '2026-12-01T22:00:00+05:30' })).outcome).toBe('pass');
  });
  it('a transactional SMS may go at night', () => {
    expect(at('2026-12-01T23:30:00+05:30', { category: 'transactional' }).outcome).toBe('pass');
  });
});

describe('India: in.email.unsubscribe', () => {
  it('passes with an unsubscribe link and blocks without', () => {
    expect(check(IN, email('IN')).outcome).toBe('pass');
    expect(codes(check(IN, email('IN', { sender: { hasUnsubscribeLink: false } })))).toEqual([
      'in.email.unsubscribe:unsubscribe_link_missing',
    ]);
  });
  it('a transactional email needs no unsubscribe link', () => {
    expect(check(IN, email('IN', { category: 'transactional', sender: { hasUnsubscribeLink: false } })).outcome).toBe('pass');
  });
});

describe('India: in.whatsapp.template (category and opt-out)', () => {
  it('passes a marketing template with an opt-out button', () => {
    expect(check(IN, whatsapp('IN')).outcome).toBe('pass');
  });
  it('blocks a marketing template without an opt-out button', () => {
    expect(codes(check(IN, whatsapp('IN', { sender: { hasOptOutButton: false } })))).toEqual([
      'in.whatsapp.template:whatsapp_opt_out_missing',
    ]);
  });
  it('blocks marketing sent on a utility template', () => {
    const result = check(IN, whatsapp('IN', { sender: { whatsappTemplateCategory: 'utility' } }));
    expect(codes(result)).toEqual(['in.whatsapp.template:whatsapp_category_mismatch']);
    expect(result.reasons[0]?.params).toEqual({ templateCategory: 'utility', category: 'marketing' });
  });
  it('blocks without a template', () => {
    expect(codes(check(IN, whatsapp('IN', { sender: { whatsappTemplateId: undefined } })))).toEqual([
      'in.whatsapp.template:whatsapp_template_missing',
    ]);
  });
  it('a utility template needs no opt-out button or marketing consent', () => {
    const send = whatsapp('IN', {
      category: 'utility',
      recipient: { consents: [] },
      sender: { whatsappTemplateCategory: 'utility', hasOptOutButton: false },
    });
    expect(check(IN, send).outcome).toBe('pass');
  });
});

describe('India: in.content.language', () => {
  it('Hindi passes; Arabic warns', () => {
    expect(check(IN, inSms({ content: { language: 'hi' } })).outcome).toBe('pass');
    const result = check(IN, inSms({ content: { language: 'ar' } }));
    expect(result.outcome).toBe('warn');
    expect(result.reasons[0]).toMatchObject({ rule: 'in.content.language', code: 'language_not_in_pack', params: { language: 'ar', languages: 'en, hi' } });
  });
});

describe('UAE: ae.privacy.pdpl-consent and ae.privacy.right-to-object (PDPL)', () => {
  it('blocks marketing without consent, and after withdrawal', () => {
    expect(codes(check(AE, aeSms({ recipient: { consents: undefined } })))).toEqual(['ae.privacy.pdpl-consent:consent_missing']);
    expect(codes(check(AE, aeSms({ recipient: { consents: [{ purpose: 'marketing', status: 'withdrawn' }] } })))).toEqual([
      'ae.privacy.pdpl-consent:consent_withdrawn',
    ]);
  });
  it('an objection to direct marketing blocks', () => {
    const consents = [
      { purpose: 'marketing', status: 'given' as const },
      { purpose: 'marketing', status: 'objected' as const },
    ];
    const result = check(AE, aeSms({ recipient: { consents } }));
    expect(result.outcome).toBe('block');
    expect(codes(result)).toContain('ae.privacy.right-to-object:marketing_objection');
  });
  it('no objection: passes', () => {
    expect(codes(check(AE, aeSms()))).not.toContain('ae.privacy.right-to-object:marketing_objection');
  });
});

describe('UAE: ae.privacy.free-zone (DIFC / ADGM)', () => {
  it('a DIFC company gets a warning, not a block', () => {
    const result = check(AE, aeSms({ company: { jurisdiction: 'difc' } }));
    expect(result.outcome).toBe('warn');
    expect(result.reasons).toEqual([
      { rule: 'ae.privacy.free-zone', outcome: 'warn', code: 'jurisdiction_rules_apply', params: { jurisdiction: 'DIFC (Dubai International Financial Centre)' } },
    ]);
  });
  it('ADGM warns too; mainland does not', () => {
    expect(check(AE, aeSms({ company: { jurisdiction: 'adgm' } })).outcome).toBe('warn');
    expect(check(AE, aeSms({ company: { jurisdiction: 'mainland' } })).outcome).toBe('pass');
  });
});

describe('UAE: ae.sms.ad-prefix (TDRA sender name)', () => {
  const sender = (smsSenderId: string | undefined) => check(AE, aeSms({ sender: { smsSenderId } }));

  it('AD-WHIN passes; SALE is blocked for the missing prefix', () => {
    expect(sender('AD-WHIN').outcome).toBe('pass');
    const result = sender('SALE');
    expect(codes(result)).toEqual(['ae.sms.ad-prefix:sender_prefix_missing']);
    expect(result.reasons[0]?.params).toEqual({ prefix: 'AD-' });
  });
  it('11 characters including AD- pass; 12 are blocked', () => {
    expect(sender('AD-WHINORAM').outcome).toBe('pass'); // 11
    const result = sender('AD-WHINORAMK'); // 12
    expect(codes(result)).toEqual(['ae.sms.ad-prefix:sender_id_too_long']);
    expect(result.reasons[0]?.params).toEqual({ length: 12, maxLength: 11 });
  });
  it('a long name without the prefix gets both reasons; no name at all is blocked', () => {
    expect(codes(sender('WHINORASALES'))).toEqual(['ae.sms.ad-prefix:sender_prefix_missing', 'ae.sms.ad-prefix:sender_id_too_long']);
    expect(codes(sender(undefined))).toEqual(['ae.sms.ad-prefix:sender_id_missing']);
  });
  it('the prefix is upper case', () => {
    expect(sender('ad-whin').outcome).toBe('block');
  });
  it('a transactional SMS keeps its own sender name', () => {
    expect(check(AE, aeSms({ category: 'transactional', sender: { smsSenderId: 'WHINORA' } })).outcome).toBe('pass');
  });
});

describe('UAE: ae.sms.opt-out-text', () => {
  it('blocks a promotional SMS without opt-out text', () => {
    expect(codes(check(AE, aeSms({ content: { text: 'National Day sale: 30% off.' } })))).toEqual([
      'ae.sms.opt-out-text:opt_out_text_missing',
    ]);
  });
  it('accepts English or Arabic opt-out text', () => {
    expect(check(AE, aeSms({ content: { text: 'Sale now on. To unsubscribe send STOP to 3434' } })).outcome).toBe('pass');
    expect(check(AE, aeSms({ content: { text: 'تخفيضات اليوم الوطني. أرسل STOP لإلغاء الاشتراك', language: 'ar' } })).outcome).toBe('pass');
  });
});

describe('UAE: ae.sms.dncr', () => {
  it('blocks a DNCR-registered number and an unchecked one', () => {
    const result = check(AE, aeSms({ recipient: { dndRegistered: true } }));
    expect(codes(result)).toEqual(['ae.sms.dncr:dnd_registered']);
    expect(result.reasons[0]?.params).toEqual({ registry: 'DNCR' });
    expect(codes(check(AE, aeSms({ recipient: { dndRegistered: undefined } })))).toEqual(['ae.sms.dncr:dnd_status_unknown']);
  });
  it('passes when the number is not registered', () => {
    expect(check(AE, aeSms({ recipient: { dndRegistered: false } })).outcome).toBe('pass');
  });
});

describe('UAE: ae.sms.local-entity', () => {
  it('blocks promotional SMS from a company abroad without a UAE entity', () => {
    const result = check(AE, aeSms({ company: { country: 'IN', jurisdiction: undefined } }));
    expect(codes(result)).toEqual(['ae.sms.local-entity:local_entity_required']);
  });
  it('passes for a UAE company, or a foreign one with a UAE entity', () => {
    expect(check(AE, aeSms()).outcome).toBe('pass');
    expect(check(AE, aeSms({ company: { country: 'IN', jurisdiction: undefined, hasLocalEntity: true } })).outcome).toBe('pass');
  });
});

describe('UAE: ae.promo.window (07:00–21:00 Dubai)', () => {
  const at = (scheduledAt: string, patch: Patch = {}) => check(AE, aeSms({ scheduledAt, ...patch }));

  it('07:00 exactly is allowed, 06:59 is not', () => {
    expect(at('2026-12-01T07:00:00+04:00').outcome).toBe('pass');
    expect(codes(at('2026-12-01T06:59:00+04:00'))).toEqual(['ae.promo.window:outside_promotional_window']);
  });
  it('20:59 is allowed, 21:00 exactly is not', () => {
    expect(at('2026-12-01T20:59:00+04:00').outcome).toBe('pass');
    expect(at('2026-12-01T21:00:00+04:00').outcome).toBe('block');
  });
  it('a time given in UTC is read in Asia/Dubai', () => {
    expect(at('2026-12-01T03:00:00Z').outcome).toBe('pass'); // 07:00 Dubai
    expect(at('2026-12-01T17:00:00Z').outcome).toBe('block'); // 21:00 Dubai
    expect(at('2026-12-01T02:59:59Z').outcome).toBe('block'); // 06:59:59 Dubai
  });
  it('the same UTC time can be inside in Dubai and outside in Kolkata', () => {
    // 03:00Z = 07:00 Dubai = 08:30 IST: allowed in the UAE, too early for India's 10:00 start.
    expect(check(AE, aeSms({ scheduledAt: '2026-12-01T03:00:00Z' })).outcome).toBe('pass');
    expect(check(IN, inSms({ scheduledAt: '2026-12-01T03:00:00Z' })).outcome).toBe('block');
  });
  it('SALE at 22:30 Dubai: blocked for the prefix and the time, next allowed 07:00', () => {
    const result = at('2026-12-01T22:30:00+04:00', { sender: { smsSenderId: 'SALE' } });
    expect(codes(result)).toEqual(['ae.sms.ad-prefix:sender_prefix_missing', 'ae.promo.window:outside_promotional_window']);
    expect(result.reasons[1]?.params).toMatchObject({ nextAllowedLocal: '2026-12-02 07:00', nextAllowedAt: '2026-12-02T03:00:00.000Z' });
  });
  it("must also be inside the window in the recipient's own time zone when known", () => {
    // 07:30 Dubai is 22:30 the day before in New York; both are open from 16:00 Dubai (07:00 New York).
    const result = at('2026-12-01T07:30:00+04:00', { recipient: { timeZone: 'America/New_York' } });
    expect(result.outcome).toBe('block');
    expect(result.reasons[0]?.params.nextAllowedAt).toBe('2026-12-01T12:00:00.000Z');
    expect(at('2026-12-01T17:00:00+04:00', { recipient: { timeZone: 'America/New_York' } }).outcome).toBe('pass');
  });
  it('when the two zones never share an open minute there is no next time', () => {
    // India 10:00–21:00 IST is 04:30–15:30 UTC; Chicago 10:00–21:00 CST is 16:00–03:00 UTC.
    const result = check(IN, inSms({ scheduledAt: '2026-12-01T12:00:00+05:30', recipient: { timeZone: 'America/Chicago' } }));
    expect(result.outcome).toBe('block');
    expect(result.reasons[0]?.params.nextAllowedLocal).toBe('—');
    expect(result.reasons[0]?.params.nextAllowedAt).toBeUndefined();
  });
  it('covers WhatsApp marketing and push; a WhatsApp utility message may go at night', () => {
    expect(check(AE, whatsapp('AE', { scheduledAt: '2026-12-01T23:00:00+04:00' })).outcome).toBe('block');
    expect(check(AE, { ...aeSms({ scheduledAt: '2026-12-01T06:00:00+04:00' }), channel: 'push' }).outcome).toBe('block');
    const utility = whatsapp('AE', {
      category: 'utility',
      scheduledAt: '2026-12-01T23:00:00+04:00',
      sender: { whatsappTemplateCategory: 'utility', hasOptOutButton: false },
    });
    expect(check(AE, utility).outcome).toBe('pass');
  });
});

describe('UAE: ae.email.unsubscribe and ae.whatsapp.template', () => {
  it('promotional email needs an unsubscribe link', () => {
    expect(check(AE, email('AE')).outcome).toBe('pass');
    expect(codes(check(AE, email('AE', { sender: { hasUnsubscribeLink: undefined } })))).toEqual([
      'ae.email.unsubscribe:unsubscribe_link_missing',
    ]);
  });
  it('WhatsApp marketing needs a marketing template with an opt-out button', () => {
    expect(check(AE, whatsapp('AE')).outcome).toBe('pass');
    expect(codes(check(AE, whatsapp('AE', { sender: { hasOptOutButton: false } })))).toEqual([
      'ae.whatsapp.template:whatsapp_opt_out_missing',
    ]);
    expect(codes(check(AE, whatsapp('AE', { sender: { whatsappTemplateCategory: 'authentication' } })))).toEqual([
      'ae.whatsapp.template:whatsapp_category_mismatch',
    ]);
  });
});

describe('UAE: ae.consumer.total-price (warn)', () => {
  const text = (value: string, language = 'en') => check(AE, aeSms({ content: { text: `${value} Reply STOP to opt out`, language } }));

  it('warns when a price has no currency', () => {
    const result = text('Abayas now only 199!');
    expect(result.outcome).toBe('warn');
    expect(result.reasons).toEqual([
      { rule: 'ae.consumer.total-price', outcome: 'warn', code: 'price_without_currency', params: { currency: 'AED' } },
    ]);
    expect(text('عبايات بسعر 199 فقط', 'ar').outcome).toBe('warn');
  });
  it('passes when the currency is shown, or for percentages and times', () => {
    expect(text('Abayas now only AED 199!').outcome).toBe('pass');
    expect(text('عبايات بسعر 199 درهم', 'ar').outcome).toBe('pass');
    expect(text('Now 50% off everything').outcome).toBe('pass');
    expect(text('Open now 10:00 to 22:00').outcome).toBe('pass');
  });
  it('a transactional message is not checked', () => {
    expect(check(AE, aeSms({ category: 'transactional', content: { text: 'Paid: only 199' } })).outcome).toBe('pass');
  });
});

describe('UAE: ae.content.language', () => {
  it('Arabic passes; Hindi warns', () => {
    expect(check(AE, aeSms({ content: { language: 'ar' } })).outcome).toBe('pass');
    expect(codes(check(AE, aeSms({ content: { language: 'hi' } })))).toEqual(['ae.content.language:language_not_in_pack']);
  });
  it('checks the WhatsApp template language too', () => {
    expect(check(AE, whatsapp('AE', { sender: { whatsappTemplateLanguage: 'hi' } })).outcome).toBe('warn');
  });
});

describe('outcome and reasons', () => {
  it('the outcome is the worst reason: a block beats a warning', () => {
    const result = check(AE, aeSms({ company: { jurisdiction: 'difc' }, recipient: { dndRegistered: true } }));
    expect(result.outcome).toBe('block');
    expect(result.reasons.map((reason) => reason.outcome).sort()).toEqual(['block', 'warn']);
  });

  it('every IN and AE rule has at least one test above', () => {
    // Keeps this file honest when a rule is added to a pack.
    const ids = [...IN.rules, ...AE.rules].map((rule) => rule.id).sort();
    expect(ids).toEqual(
      [
        'in.privacy.dpdp-consent', 'in.sms.dlt-template', 'in.sms.dnd', 'in.promo.window', 'in.email.unsubscribe',
        'in.whatsapp.template', 'in.content.language', 'ae.privacy.pdpl-consent', 'ae.privacy.right-to-object',
        'ae.privacy.free-zone', 'ae.sms.ad-prefix', 'ae.sms.opt-out-text', 'ae.sms.dncr', 'ae.sms.local-entity',
        'ae.promo.window', 'ae.email.unsubscribe', 'ae.whatsapp.template', 'ae.consumer.total-price', 'ae.content.language',
      ].sort(),
    );
  });
});

describe('reason messages', () => {
  const allCodes = Object.values(RULE_TYPES).flatMap((type) => type.codes as readonly ReasonCode[]);

  it('every code any rule can give has English, Arabic and Hindi text', () => {
    for (const code of allCodes) {
      for (const language of ['en', 'ar', 'hi'] as const) {
        expect(ALL_REASON_MESSAGES[code]?.[language], `${code}.${language}`).toBeTruthy();
      }
    }
    expect(Object.keys(ALL_REASON_MESSAGES).sort()).toEqual([...new Set(allCodes)].sort());
  });

  it('each translation uses the same placeholders as the English text', () => {
    for (const [code, texts] of Object.entries(ALL_REASON_MESSAGES)) {
      const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(names(texts.ar), `${code}.ar`).toEqual(names(texts.en));
      expect(names(texts.hi), `${code}.hi`).toEqual(names(texts.en));
    }
  });

  it('fills the parameters in', () => {
    expect(reasonMessage('sender_prefix_missing', { prefix: 'AD-' }, 'en')).toBe('Promotional SMS sender names must start with "AD-".');
    expect(reasonMessage('sender_prefix_missing', { prefix: 'AD-' }, 'ar')).toBe('يجب أن يبدأ اسم مرسل الرسائل النصية الترويجية بـ "AD-".');
  });
});
