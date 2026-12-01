// M00-07: pack data is checked when it is loaded, and a new country is added as data only (R-PACK-1).
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { loadPacks, PackError, PACKS_DIRECTORY, validatePack } from './pack-schema.js';
import type { CountryPack, Send } from './pack-types.js';
import { checkSend } from './rules.js';

const rawPack = (code: 'in' | 'ae'): CountryPack =>
  JSON.parse(readFileSync(new URL(`${code}.json`, PACKS_DIRECTORY), 'utf8')) as CountryPack;

function problemsOf(raw: unknown): string[] {
  try {
    validatePack(raw, 'test.json');
  } catch (error) {
    expect(error).toBeInstanceOf(PackError);
    return (error as PackError).problems;
  }
  throw new Error('expected the pack to be refused');
}

describe('country pack data (M00-07)', () => {
  it('the India and UAE packs load and hold laws, channel rules, quiet hours, sender rules, holidays, languages and tax', () => {
    const packs = loadPacks(PACKS_DIRECTORY);
    expect([...packs.keys()]).toEqual(['AE', 'IN']);
    const india = packs.get('IN')!;
    const uae = packs.get('AE')!;
    expect(india).toMatchObject({ currency: 'INR', timeZone: 'Asia/Kolkata', languages: ['en', 'hi'], numberGrouping: 'lakh', fiscalYearStartMonth: 4, tax: { label: 'GST' } });
    expect(uae).toMatchObject({ currency: 'AED', timeZone: 'Asia/Dubai', languages: ['en', 'ar'], numberGrouping: 'international', tax: { label: 'VAT' } });
    expect(india.quietHours.promotional).toMatchObject({ start: '10:00', end: '21:00' });
    expect(uae.quietHours.promotional).toMatchObject({ start: '09:00', end: '18:00', recipientTimeZone: 'warn' });
    expect(uae.channels.sms?.senderId).toMatchObject({ prefix: 'AD-', maxLength: 11 });
    expect(uae.jurisdictions.map((j) => j.code)).toEqual(['mainland', 'difc', 'adgm']);
    expect(india.laws.map((law) => law.id)).toEqual(expect.arrayContaining(['dpdp', 'tccpr']));
    expect(uae.laws.map((law) => law.id)).toEqual(expect.arrayContaining(['pdpl', 'tdra-sms', 'telemarketing', 'difc-dpl', 'adgm-dpr']));
    expect(india.laws.find((law) => law.id === 'dpdp')?.phases?.map((phase) => phase.from)).toEqual(['2025-11-14', '2026-11-14', '2027-05-14']);
    expect(india.channels.sms?.categories).toEqual(['promotional', 'service-explicit', 'service-implicit', 'transactional']);
    for (const pack of [india, uae]) {
      for (const law of pack.laws) expect(law.source.name, law.id).toBeTruthy();
      for (const rule of pack.rules) {
        // Each rule names exactly one basis: a law of the pack, or a policy (product or Meta).
        expect(rule.law === undefined ? !!rule.policy : pack.laws.some((law) => law.id === rule.law) && !rule.policy, rule.id).toBe(true);
      }
    }
  });

  it('rule links are resolved: the UAE sender rule reads its prefix from the channel section', () => {
    const uae = loadPacks(PACKS_DIRECTORY).get('AE')!;
    expect(uae.rules.find((rule) => rule.id === 'ae.sms.ad-prefix')?.params).toEqual({ prefix: 'AD-', maxLength: 11 });
  });

  it('only dates fixed by law or officially announced are exact; every other holiday is approximate', () => {
    const fixed = ['republic-day', 'independence-day', 'christmas', 'new-year', 'national-day'];
    const exact: string[] = [];
    for (const code of ['in', 'ae'] as const) {
      for (const holiday of rawPack(code).holidays) {
        for (const date of holiday.dates) {
          const known = fixed.includes(holiday.id) || !!date.confirmedBy;
          expect(date.approximate, `${code} ${holiday.id} ${date.year}`).toBe(!known);
          if (date.confirmedBy) exact.push(`${code} ${holiday.id} ${date.start}`);
        }
        expect(holiday.dates.map((date) => date.year)).toEqual([2026, 2027]);
      }
    }
    expect(exact).toEqual(['ae ramadan 2026-02-18', 'ae eid-al-fitr 2026-03-20', 'ae dsf 2026-12-04']);
  });

  it('a WhatsApp rate card holds only its shape and source; a price is allowed only in a marked sample', () => {
    const india = rawPack('in');
    expect(india.rateCards.whatsapp).toMatchObject({ sample: { sample: true } });
    const unmarked = rawPack('in');
    (unmarked.rateCards.whatsapp as { sample: Record<string, unknown> }).sample.sample = false;
    expect(problemsOf(unmarked)).toEqual(['rateCards.whatsapp.sample.sample: must be true: rate card prices in a pack are examples only']);
  });

  it('a broken pack is refused with every problem named', () => {
    const broken = rawPack('ae') as unknown as Record<string, unknown> & CountryPack;
    broken.timeZone = 'Mars/Olympus';
    broken.languages = ['en', 'arabic'];
    delete (broken as Partial<CountryPack>).tax;
    broken.quietHours.promotional!.end = '25:00';
    broken.rules[0]!.type = 'no-such-rule';
    broken.rules[1]!.law = 'no-such-law';
    broken.rules[3]!.params = '@channels.sms.nothing';
    broken.rules.push({ ...broken.rules[2]!, id: 'in.wrong-country' });
    broken.rules[4]!.policy = 'product-policy'; // has a law too
    (broken.quietHours.promotional as Record<string, unknown>).channels = ['sms'];
    const problems = problemsOf(broken);
    expect(problems).toEqual(
      expect.arrayContaining([
        'timeZone: unknown time zone "Mars/Olympus"',
        'languages: use two-letter codes such as en, ar, hi',
        'tax: must be an object',
        'quietHours.promotional.end: must match /^([01]\\d|2[0-3]):[0-5]\\d$/',
        expect.stringMatching(/^rules\[0\]\.type: unknown rule type "no-such-rule"; known: consent-required, /),
        expect.stringMatching(/^rules\[1\]\.law: must be one of pdpl, /),
        'rules[3].params: link @channels.sms.nothing points to nothing in the pack',
        expect.stringMatching(/^rules\[13\]\.id: must match/),
        'rules[4].law: give exactly one of law (a law id) or policy (product-policy, meta-whatsapp-policy)',
        "quietHours.promotional.channels: remove it: a window's channels are set only by the rules that link to it",
      ]),
    );
    expect(() => validatePack(broken, 'ae.json')).toThrow(/Country pack ae\.json is not valid:\n- /);
  });

  it('missing or broken lists are named, not a crash', () => {
    const pack = rawPack('ae') as unknown as Record<string, unknown>;
    delete pack.jurisdictions;
    pack.dndRegistries = 'DNCR';
    const problems = problemsOf(pack);
    expect(problems).toEqual(expect.arrayContaining(['jurisdictions: must be a list', 'dndRegistries: must be a list']));
    expect(problems.join('\n')).not.toMatch(/TypeError|undefined/);
  });

  it('a rule with wrong parameters is refused', () => {
    const pack = rawPack('ae');
    pack.channels.sms!.senderId = { prefix: 'AD-', maxLength: 'eleven' };
    expect(problemsOf(pack)).toEqual(['rules[3].params.maxLength: must be a number']);
  });

  it('a file that is not JSON, or is named after another country, is refused', () => {
    const directory = mkdtempSync(join(tmpdir(), 'packs-'));
    try {
      writeFileSync(join(directory, 'xx.json'), '{ not json');
      expect(() => loadPacks(pathToFileURL(`${directory}/`))).toThrow(/xx\.json is not valid:\n- not valid JSON/);
      rmSync(join(directory, 'xx.json'));
      copyFileSync(new URL('in.json', PACKS_DIRECTORY), join(directory, 'xx.json'));
      expect(() => loadPacks(pathToFileURL(`${directory}/`))).toThrow(/file name must be in\.json/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('a new country added as data only (R-PACK-1)', () => {
  // A made-up country "ZZ": its own window, sender prefix, registry and languages, reusing the
  // generic rule types. Nothing in the code knows about it.
  const directory = mkdtempSync(join(tmpdir(), 'packs-'));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  const zz = {
    code: 'ZZ',
    name: { en: 'Testland', ar: 'أرض الاختبار', hi: 'टेस्टलैंड' },
    currency: 'EUR',
    timeZone: 'Europe/London',
    languages: ['en', 'fr'],
    defaultLanguage: 'en',
    numberGrouping: 'international',
    fiscalYearStartMonth: 1,
    tax: { label: 'VAT', note: 'Through Finance.' },
    laws: [{ id: 'zz-privacy', name: 'Testland Privacy Act', notes: 'Consent for marketing.', source: { name: 'Testland Gazette' } }],
    jurisdictions: [{ code: 'national', name: { en: 'Testland', ar: 'أرض الاختبار', hi: 'टेस्टलैंड' }, lawIds: ['zz-privacy'] }],
    consent: { purposes: [{ purpose: 'marketing', label: { en: 'offers', ar: 'العروض', hi: 'ऑफ़र' }, basis: 'consent', note: 'Opt-in.' }] },
    quietHours: { promotional: { start: '08:00', end: '20:00', recipientTimeZone: 'off' } },
    dndRegistries: [{ id: 'TPS', name: 'Telephone Preference Service' }],
    channels: { sms: { senderId: { prefix: 'PR-', maxLength: 9 } } },
    rateCards: {},
    holidays: [{ id: 'founders-day', name: { en: "Founders' Day", ar: 'يوم المؤسسين', hi: 'संस्थापक दिवस' }, kind: 'holiday', dates: [{ year: 2027, start: '2027-05-01', approximate: false }] }],
    rules: [
      { id: 'zz.privacy.consent', type: 'consent-required', law: 'zz-privacy', when: { categories: ['promotional'] }, params: { purpose: 'marketing' } },
      { id: 'zz.sms.sender', type: 'sender-id-format', law: 'zz-privacy', when: { channels: ['sms'], categories: ['promotional'] }, params: '@channels.sms.senderId' },
      { id: 'zz.sms.tps', type: 'dnd-registry', law: 'zz-privacy', when: { channels: ['sms'], categories: ['promotional'] }, params: { registry: 'TPS', unknownStatus: 'warn' } },
      // Same rule type as India and the UAE, but only a warning here.
      { id: 'zz.promo.window', type: 'time-window', policy: 'product-policy', outcome: 'warn', when: { channels: ['sms'] }, params: { window: '@quietHours.promotional' } },
      { id: 'zz.content.language', type: 'language-supported', policy: 'product-policy' },
    ],
  };
  copyFileSync(new URL('in.json', PACKS_DIRECTORY), join(directory, 'in.json'));
  copyFileSync(new URL('ae.json', PACKS_DIRECTORY), join(directory, 'ae.json'));
  writeFileSync(join(directory, 'zz.json'), JSON.stringify(zz));

  const send: Send = {
    channel: 'sms',
    category: 'promotional',
    scheduledAt: '2026-12-01T12:00:00Z', // 12:00 in London (winter)
    recipient: { country: 'ZZ', consents: [{ purpose: 'marketing', status: 'given' }], dndRegistered: false },
    sender: { smsSenderId: 'PR-SHOP' },
    content: { text: 'Bonjour', language: 'fr' },
    company: { country: 'ZZ' },
  };

  it('loads next to India and the UAE', () => {
    expect([...loadPacks(pathToFileURL(`${directory}/`)).keys()]).toEqual(['AE', 'IN', 'ZZ']);
  });

  it('its rules run with its own parameters', () => {
    const pack = loadPacks(pathToFileURL(`${directory}/`)).get('ZZ')!;
    expect(checkSend(pack, send, new Date())).toMatchObject({ pack: 'ZZ', outcome: 'pass', reasons: [] });

    const late = checkSend(pack, { ...send, scheduledAt: '2026-12-01T20:00:00Z', sender: { smsSenderId: 'AD-SHOP' } }, new Date());
    expect(late.outcome).toBe('block');
    expect(late.reasons).toEqual([
      { rule: 'zz.sms.sender', outcome: 'block', code: 'sender_prefix_missing', params: { prefix: 'PR-' } },
      expect.objectContaining({ rule: 'zz.promo.window', outcome: 'warn', code: 'outside_promotional_window', params: expect.objectContaining({ start: '08:00', end: '20:00', timeZone: 'Europe/London' }) }),
    ]);
    expect(checkSend(pack, { ...send, sender: { smsSenderId: 'PR-TOOLONG' } }, new Date()).reasons[0]?.code).toBe('sender_id_too_long');
  });
});
