// M00-07: every India and UAE rule, with passing, failing and boundary cases.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { instantOf } from './local-time.js';
import { loadPacks, PACKS_DIRECTORY, validatePack } from './pack-schema.js';
import type { CheckResult, CountryPack, LoadedPack, Send } from './pack-types.js';
import { ALL_REASON_MESSAGES, reasonMessage, type ReasonCode } from './reason-messages.js';
import { checkSend, RULE_TYPES } from './rules.js';

const packs = loadPacks(PACKS_DIRECTORY);
const IN = packs.get('IN') as LoadedPack;
const AE = packs.get('AE') as LoadedPack;
const NOW = new Date('2026-12-01T08:00:00Z'); // 13:30 IST, 12:00 Dubai

/** A copy of a shipped pack with one change made to its data (as an admin would edit the JSON). */
function packWith(code: 'in' | 'ae', change: (pack: CountryPack) => void): LoadedPack {
  const raw = JSON.parse(readFileSync(new URL(`${code}.json`, PACKS_DIRECTORY), 'utf8')) as CountryPack;
  change(raw);
  return validatePack(raw, `${code}.json`);
}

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
    expect(result.checked).toEqual(['in.privacy.dpdp-consent', 'in.sms.dlt-template', 'in.sms.dnd', 'in.sms.promo-window', 'in.content.language']);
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
  it('what an unchecked number does is pack data (unknownStatus)', () => {
    const unknown = inSms({ recipient: { dndRegistered: undefined } });
    const warns = packWith('in', (pack) => {
      pack.rules.find((rule) => rule.id === 'in.sms.dnd')!.params = { registry: 'NCPR', unknownStatus: 'warn' };
    });
    expect(check(warns, unknown).reasons).toEqual([
      { rule: 'in.sms.dnd', outcome: 'warn', code: 'dnd_status_unknown', params: { registry: 'NCPR' } },
    ]);
    const passes = packWith('in', (pack) => {
      pack.rules.find((rule) => rule.id === 'in.sms.dnd')!.params = { registry: 'NCPR', unknownStatus: 'pass' };
    });
    expect(check(passes, unknown).outcome).toBe('pass');
    expect(check(passes, inSms({ recipient: { dndRegistered: true } })).outcome).toBe('block');
  });
});

describe('India: TRAI DLT SMS categories (TCCCPR amendment 2025)', () => {
  const night = '2026-12-01T23:00:00+05:30';
  it('service-explicit follows the promotional rules: DND and the time band block', () => {
    const result = check(IN, inSms({ category: 'service-explicit', scheduledAt: night, recipient: { dndRegistered: true } }));
    expect(codes(result)).toEqual(['in.sms.dnd:dnd_registered', 'in.sms.promo-window:outside_promotional_window']);
  });
  it('service-explicit also needs consent', () => {
    expect(codes(check(IN, inSms({ category: 'service-explicit', recipient: { consents: [] } })))).toEqual([
      'in.privacy.dpdp-consent:consent_missing',
    ]);
  });
  it('service-implicit and transactional SMS may reach a DND number at night, still on DLT ids', () => {
    for (const category of ['service-implicit', 'transactional'] as const) {
      const send = inSms({ category, scheduledAt: night, recipient: { dndRegistered: true, consents: [] } });
      expect(check(IN, send).outcome, category).toBe('pass');
      expect(codes(check(IN, { ...send, sender: { ...send.sender, dltTemplateId: undefined } }))).toEqual([
        'in.sms.dlt-template:registration_ids_missing',
      ]);
    }
  });
});

describe('India: in.sms.promo-window and in.app.promo-window (10:00–21:00 IST)', () => {
  const at = (scheduledAt: string, patch: Patch = {}) => check(IN, inSms({ scheduledAt, ...patch }));

  it('10:00 IST exactly is allowed, 09:59 is not', () => {
    expect(at('2026-12-01T10:00:00+05:30').outcome).toBe('pass');
    expect(codes(at('2026-12-01T09:59:00+05:30'))).toEqual(['in.sms.promo-window:outside_promotional_window']);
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
  it('WhatsApp marketing and promotional push follow the same window (product policy), email does not', () => {
    expect(codes(check(IN, whatsapp('IN', { scheduledAt: '2026-12-01T22:00:00+05:30' })))).toEqual([
      'in.app.promo-window:outside_promotional_window',
    ]);
    expect(check(IN, { ...inSms({ scheduledAt: '2026-12-01T22:00:00+05:30' }), channel: 'push' }).outcome).toBe('block');
    expect(check(IN, email('IN', { scheduledAt: '2026-12-01T22:00:00+05:30' })).outcome).toBe('pass');
  });
  it('a transactional SMS may go at night', () => {
    expect(at('2026-12-01T23:30:00+05:30', { category: 'transactional' }).outcome).toBe('pass');
  });
  it('a recipient in a zone that never shares the window gets a warning with no next time', () => {
    // India 10:00–21:00 IST is 04:30–15:30 UTC; Chicago 10:00–21:00 CST is 16:00–03:00 UTC.
    const result = at('2026-12-01T12:00:00+05:30', { recipient: { timeZone: 'America/Chicago' } });
    expect(result.outcome).toBe('warn');
    expect(result.reasons).toEqual([
      {
        rule: 'in.sms.promo-window',
        outcome: 'warn',
        code: 'outside_recipient_window_no_next',
        params: { start: '10:00', end: '21:00', timeZone: 'Asia/Kolkata', recipientTimeZone: 'America/Chicago', recipientLocalTime: '2026-12-01 00:30', searchDays: 7 },
      },
    ]);
    expect(reasonMessage('outside_recipient_window_no_next', result.reasons[0]!.params, 'en')).toBe(
      'For the recipient it will be 2026-12-01 00:30 (America/Chicago), outside 10:00–21:00 in their own time zone. In the next 7 days there is no time inside the window both in Asia/Kolkata and for the recipient.',
    );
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
  it("warns (Meta's button is optional) when a marketing template has no opt-out button", () => {
    const result = check(IN, whatsapp('IN', { sender: { hasOptOutButton: false } }));
    expect(result.outcome).toBe('warn');
    expect(codes(result)).toEqual(['in.whatsapp.template:whatsapp_opt_out_missing']);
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
      { rule: 'ae.privacy.free-zone', outcome: 'warn', code: 'jurisdiction_rules_apply', params: { jurisdiction: 'difc' } },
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
  it('accepts English or Arabic opt-out text, including the standard "send B to 7726"', () => {
    expect(check(AE, aeSms({ content: { text: 'Sale now on. To unsubscribe send STOP to 3434' } })).outcome).toBe('pass');
    expect(check(AE, aeSms({ content: { text: 'Sale now on. To stop, send B to 7726' } })).outcome).toBe('pass');
    expect(check(AE, aeSms({ content: { text: 'تخفيضات الآن. للإلغاء أرسل B إلى 7726', language: 'ar' } })).outcome).toBe('pass');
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

describe('UAE: ae.sms.promo-window and ae.app.promo-window (09:00–18:00 Dubai, Res. 56/2024)', () => {
  const at = (scheduledAt: string, patch: Patch = {}) => check(AE, aeSms({ scheduledAt, ...patch }));

  it('09:00 exactly is allowed, 08:59 is not', () => {
    expect(at('2026-12-01T09:00:00+04:00').outcome).toBe('pass');
    expect(codes(at('2026-12-01T08:59:00+04:00'))).toEqual(['ae.sms.promo-window:outside_promotional_window']);
  });
  it('17:59 is allowed, 18:00 exactly is not', () => {
    expect(at('2026-12-01T17:59:00+04:00').outcome).toBe('pass');
    expect(at('2026-12-01T18:00:00+04:00').outcome).toBe('block');
  });
  it('the old TDRA times 07:00 and 20:00 are now outside', () => {
    expect(at('2026-12-01T07:00:00+04:00').outcome).toBe('block');
    expect(at('2026-12-01T20:00:00+04:00').outcome).toBe('block');
  });
  it('a time given in UTC is read in Asia/Dubai', () => {
    expect(at('2026-12-01T05:00:00Z').outcome).toBe('pass'); // 09:00 Dubai
    expect(at('2026-12-01T14:00:00Z').outcome).toBe('block'); // 18:00 Dubai
    expect(at('2026-12-01T04:59:59Z').outcome).toBe('block'); // 08:59:59 Dubai
  });
  it('the same UTC time can be inside in Kolkata and outside in Dubai', () => {
    // 04:45Z = 10:15 IST (inside 10:00–21:00) = 08:45 Dubai (before 09:00).
    expect(check(IN, inSms({ scheduledAt: '2026-12-01T04:45:00Z' })).outcome).toBe('pass');
    expect(check(AE, aeSms({ scheduledAt: '2026-12-01T04:45:00Z' })).outcome).toBe('block');
  });
  it('SALE at 22:30 Dubai: blocked for the prefix and the time, next allowed 09:00', () => {
    const result = at('2026-12-01T22:30:00+04:00', { sender: { smsSenderId: 'SALE' } });
    expect(codes(result)).toEqual(['ae.sms.ad-prefix:sender_prefix_missing', 'ae.sms.promo-window:outside_promotional_window']);
    expect(result.reasons[1]?.params).toMatchObject({ nextAllowedLocal: '2026-12-02 09:00', nextAllowedAt: '2026-12-02T05:00:00.000Z' });
  });
  it('WhatsApp marketing and push follow the window (product policy); a WhatsApp utility message may go at night', () => {
    expect(codes(check(AE, whatsapp('AE', { scheduledAt: '2026-12-01T23:00:00+04:00' })))).toEqual([
      'ae.app.promo-window:outside_promotional_window',
    ]);
    expect(check(AE, { ...aeSms({ scheduledAt: '2026-12-01T06:00:00+04:00' }), channel: 'push' }).outcome).toBe('block');
    const utility = whatsapp('AE', {
      category: 'utility',
      scheduledAt: '2026-12-01T23:00:00+04:00',
      sender: { whatsappTemplateCategory: 'utility', hasOptOutButton: false },
    });
    expect(check(AE, utility).outcome).toBe('pass');
  });
});

describe("the recipient's own time zone (pack data: recipientTimeZone off | warn | block)", () => {
  const london = (scheduledAt: string) => aeSms({ scheduledAt, recipient: { timeZone: 'Europe/London' } });

  it('inside in Dubai but outside for the recipient: a warning of its own, naming their zone and time', () => {
    // 09:30 Dubai = 05:30 London; both are inside from 09:00 London = 13:00 Dubai.
    const result = check(AE, london('2026-12-01T09:30:00+04:00'));
    expect(result.outcome).toBe('warn');
    expect(result.reasons).toEqual([
      {
        rule: 'ae.sms.promo-window',
        outcome: 'warn',
        code: 'outside_recipient_window',
        params: {
          start: '09:00',
          end: '18:00',
          timeZone: 'Asia/Dubai',
          recipientTimeZone: 'Europe/London',
          recipientLocalTime: '2026-12-01 05:30',
          searchDays: 7,
          nextAllowedAt: '2026-12-01T09:00:00.000Z',
          nextAllowedLocal: '2026-12-01 13:00',
          nextAllowedRecipientLocal: '2026-12-01 09:00',
        },
      },
    ]);
    expect(reasonMessage('outside_recipient_window', result.reasons[0]!.params, 'en')).toBe(
      'For the recipient it will be 2026-12-01 05:30 (Europe/London), outside 09:00–18:00 in their own time zone. Next time inside the window both in Asia/Dubai and for the recipient: 2026-12-01 13:00 (Asia/Dubai), which is 2026-12-01 09:00 for the recipient.',
    );
  });

  it('with the mode set to block, both clocks must be inside and the next time is inside on both', () => {
    const strict = packWith('ae', (pack) => {
      pack.quietHours.promotional!.recipientTimeZone = 'block';
    });
    const inside = check(strict, london('2026-12-01T09:30:00+04:00'));
    expect(inside.outcome).toBe('block');
    expect(codes(inside)).toEqual(['ae.sms.promo-window:outside_recipient_window']);
    // 08:00 Dubai = 04:00 London: both closed; both reasons point at 09:00Z (13:00 Dubai, 09:00 London).
    const both = check(strict, london('2026-12-01T08:00:00+04:00'));
    expect(both.reasons.map((r) => [r.code, r.outcome, r.params.nextAllowedAt])).toEqual([
      ['outside_promotional_window', 'block', '2026-12-01T09:00:00.000Z'],
      ['outside_recipient_window', 'block', '2026-12-01T09:00:00.000Z'],
    ]);
  });

  it('with block and no shared time, the country reason says so instead of giving a time', () => {
    const strict = packWith('in', (pack) => {
      pack.quietHours.promotional!.recipientTimeZone = 'block';
    });
    const result = check(strict, inSms({ scheduledAt: '2026-12-01T09:00:00+05:30', recipient: { timeZone: 'America/Chicago' } }));
    expect(result.reasons.map((r) => r.code)).toEqual(['outside_promotional_window_no_next', 'outside_recipient_window_no_next']);
    expect(result.reasons[0]?.params.nextAllowedAt).toBeUndefined();
    expect(reasonMessage('outside_promotional_window_no_next', result.reasons[0]!.params, 'en')).toBe(
      'Promotional messages may only go out between 10:00 and 21:00 (Asia/Kolkata); this one is set for 2026-12-01 09:00. In the next 7 days there is no time that is inside this window for the recipient too.',
    );
  });

  it('with the mode off, only the country clock counts', () => {
    const off = packWith('ae', (pack) => {
      pack.quietHours.promotional!.recipientTimeZone = 'off';
    });
    expect(check(off, london('2026-12-01T09:30:00+04:00')).outcome).toBe('pass');
  });

  it('a recipient in the country time zone adds nothing', () => {
    expect(check(AE, aeSms({ recipient: { timeZone: 'Asia/Dubai' } })).outcome).toBe('pass');
  });
});

describe('daylight saving: next allowed times are exact instants', () => {
  it('converts local wall times to instants on both sides of a clock change', () => {
    expect(instantOf('2027-03-13', 9 * 60, 'America/New_York').toISOString()).toBe('2027-03-13T14:00:00.000Z'); // EST
    expect(instantOf('2027-03-14', 9 * 60, 'America/New_York').toISOString()).toBe('2027-03-14T13:00:00.000Z'); // EDT
    expect(instantOf('2027-11-07', 10 * 60, 'America/New_York').toISOString()).toBe('2027-11-07T15:00:00.000Z'); // EST again
  });

  it('spring forward: 09:00 EDT on 14 Mar 2027 is 13:00 UTC, not an hour later', () => {
    // 05:30Z = 09:30 Dubai (inside) = 01:30 EST in New York; clocks jump 02:00 → 03:00.
    const result = check(AE, aeSms({ scheduledAt: '2027-03-14T05:30:00Z', recipient: { timeZone: 'America/New_York' } }));
    expect(result.reasons[0]?.params).toMatchObject({
      nextAllowedAt: '2027-03-14T13:00:00.000Z',
      nextAllowedLocal: '2027-03-14 17:00',
      nextAllowedRecipientLocal: '2027-03-14 09:00',
    });
  });

  it('fall back: 10:00 EST on 7 Nov 2027 is 15:00 UTC, not an hour earlier', () => {
    // 06:00Z = 11:30 IST (inside) = 01:00 EST/EDT in New York; clocks go back 02:00 → 01:00.
    const result = check(IN, inSms({ scheduledAt: '2027-11-07T06:00:00Z', recipient: { timeZone: 'America/New_York' } }));
    expect(result.reasons[0]?.params).toMatchObject({
      nextAllowedAt: '2027-11-07T15:00:00.000Z',
      nextAllowedLocal: '2027-11-07 20:30',
      nextAllowedRecipientLocal: '2027-11-07 10:00',
    });
  });
});

describe('UAE: ae.email.unsubscribe and ae.whatsapp.template', () => {
  it('promotional email needs an unsubscribe link', () => {
    expect(check(AE, email('AE')).outcome).toBe('pass');
    expect(codes(check(AE, email('AE', { sender: { hasUnsubscribeLink: undefined } })))).toEqual([
      'ae.email.unsubscribe:unsubscribe_link_missing',
    ]);
  });
  it('WhatsApp marketing needs a marketing template; a missing opt-out button warns', () => {
    expect(check(AE, whatsapp('AE')).outcome).toBe('pass');
    const noButton = check(AE, whatsapp('AE', { sender: { hasOptOutButton: false } }));
    expect(noButton.outcome).toBe('warn');
    expect(codes(noButton)).toEqual(['ae.whatsapp.template:whatsapp_opt_out_missing']);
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

describe('voice calls (M20-09)', () => {
  const call = (base: Send, patch: Patch = {}) => merge({ ...base, channel: 'voice' as Send['channel'], sender: {}, content: { text: 'Hello', language: 'en' } } as Send, patch);
  it('India: a promotional call is checked against NCPR and 10:00–21:00 IST', () => {
    expect(check(IN, call(inSms())).checked).toEqual(expect.arrayContaining(['in.voice.dnd', 'in.voice.window']));
    expect(codes(check(IN, call(inSms(), { recipient: { dndRegistered: true } })))).toContain('in.voice.dnd:dnd_registered');
    expect(check(IN, call(inSms(), { scheduledAt: '2026-12-01T21:30:00+05:30' })).outcome).toBe('block');
    expect(check(IN, call(inSms(), { category: 'transactional', recipient: { dndRegistered: true } })).checked).not.toContain('in.voice.dnd');
  });
  it('UAE: a promotional call is checked against the DNCR and 09:00–18:00 Dubai time', () => {
    expect(codes(check(AE, call(aeSms(), { recipient: { dndRegistered: true } })))).toContain('ae.voice.dncr:dnd_registered');
    expect(check(AE, call(aeSms(), { scheduledAt: '2026-12-01T18:30:00+04:00' })).outcome).toBe('block');
    expect(check(AE, call(aeSms(), { scheduledAt: '2026-12-01T10:00:00+04:00' })).checked).toEqual(expect.arrayContaining(['ae.voice.dncr', 'ae.voice.window']));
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
        'in.privacy.dpdp-consent', 'in.sms.dlt-template', 'in.sms.dnd', 'in.sms.promo-window', 'in.app.promo-window',
        'in.email.unsubscribe', 'in.whatsapp.template', 'in.content.language', 'ae.privacy.pdpl-consent',
        'ae.privacy.right-to-object', 'ae.privacy.free-zone', 'ae.sms.ad-prefix', 'ae.sms.opt-out-text', 'ae.sms.dncr',
        'ae.sms.local-entity', 'ae.sms.promo-window', 'ae.app.promo-window', 'ae.email.unsubscribe', 'ae.whatsapp.template',
        'ae.consumer.total-price', 'ae.content.language', 'in.voice.dnd', 'in.voice.window', 'ae.voice.dncr', 'ae.voice.window',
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

  it('the Arabic length message reads correctly for any number', () => {
    for (const length of [3, 12, 100]) {
      expect(reasonMessage('sender_id_too_long', { length, maxLength: 11 }, 'ar')).toBe(
        `اسم مرسل الرسالة النصية طويل جدًا (عدد الأحرف: ${length})؛ الحد الأقصى المسموح به مع البادئة: 11.`,
      );
    }
  });

  it('message categories are shown as words in the reader\'s language', () => {
    const params = { templateCategory: 'utility', category: 'marketing' };
    expect(reasonMessage('whatsapp_category_mismatch', params, 'ar')).toBe('قالب واتساب من فئة «خدمية»، بينما هذه الرسالة من فئة «تسويق».');
    expect(reasonMessage('whatsapp_category_mismatch', params, 'hi')).toBe(
      'WhatsApp टेम्पलेट "यूटिलिटी" श्रेणी का है, लेकिन यह संदेश "मार्केटिंग" श्रेणी का है।',
    );
  });
});
