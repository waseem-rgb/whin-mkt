// M00-07: the rules engine. Rule TYPES are generic checks written once in code; each country pack
// lists which types apply to which sends, with its own parameters (windows, prefixes, registries…).
// A new country is a new JSON file that reuses these types: no code change (R-PACK-1).
import { HH_MM, isValidTimeZone, type Reader } from './data-checks.js';
import { isOpen, localTime, minutesOf, nextOpening, SEARCH_DAYS } from './local-time.js';
import type { CheckResult, LoadedPack, LoadedRule, Outcome, Reason, Send } from './pack-types.js';
import { CATEGORIES, RECIPIENT_ZONE_MODES } from './pack-types.js';
import type { ReasonCode } from './reason-messages.js';

/** A failed check; `outcome` here (set from pack data) wins over the rule's and the type's. */
type Failure = { code: ReasonCode; params?: Record<string, string | number>; outcome?: 'warn' | 'block' };
type RuleContext<P> = { pack: LoadedPack; send: Send; at: Date; params: P };

export type RuleType<P = unknown> = {
  /** What a failure means unless the pack's rule says otherwise. */
  outcome: 'block' | 'warn';
  /** Every reason code the type can give (each needs EN/AR/HI text). */
  codes: readonly ReasonCode[];
  /** Reads and checks the parameters (from the pack, links already resolved). */
  params(reader: Reader, pack: Omit<LoadedPack, 'rules'>): P;
  check(context: RuleContext<P>): Failure[];
};

/** Text fields of `send.sender` a pack may require (e.g. India's DLT ids). */
export const SENDER_TEXT_FIELDS = [
  'smsSenderId',
  'dltEntityId',
  'dltHeaderId',
  'dltTemplateId',
  'emailFrom',
  'whatsappTemplateId',
  'whatsappTemplateLanguage',
] as const;

/** The last record for the purpose counts (records are listed oldest first). */
function lastConsent(send: Send, purpose: string) {
  return (send.recipient.consents ?? []).filter((record) => record.purpose === purpose).at(-1);
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Codes of a list in the pack; empty when the list is broken (the pack check reports that). */
function codesOf(list: unknown, key: 'code' | 'id'): string[] {
  return Array.isArray(list) ? list.map((item) => (item as Record<string, unknown>)?.[key]).filter((c): c is string => typeof c === 'string') : [];
}

function rule<P>(type: RuleType<P>): RuleType<P> {
  return type;
}

export const RULE_TYPES = {
  /** Purpose-wise consent must be given and not withdrawn (DPDP, PDPL). */
  'consent-required': rule({
    outcome: 'block',
    codes: ['consent_missing', 'consent_withdrawn'],
    params: (reader) => ({ purpose: reader.string('purpose') }),
    check: ({ send, params }) => {
      const record = lastConsent(send, params.purpose);
      if (!record) return [{ code: 'consent_missing', params: { purpose: params.purpose } }];
      if (record.status !== 'given') return [{ code: 'consent_withdrawn', params: { purpose: params.purpose } }];
      return [];
    },
  }),

  /** An objection to direct marketing stops it (PDPL right to object). */
  'objection-blocks': rule({
    outcome: 'block',
    codes: ['marketing_objection'],
    params: (reader) => ({ purpose: reader.string('purpose') }),
    check: ({ send, params }) =>
      (send.recipient.consents ?? []).some((record) => record.purpose === params.purpose && record.status === 'objected')
        ? [{ code: 'marketing_objection', params: { purpose: params.purpose } }]
        : [],
  }),

  /** Reminder that a free-zone data law (e.g. DIFC, ADGM) applies to the sending company. */
  'jurisdiction-notice': rule({
    outcome: 'warn',
    codes: ['jurisdiction_rules_apply'],
    params: (reader, pack) => ({
      jurisdictions: reader.strings('jurisdictions', { min: 1, oneOf: codesOf(pack.jurisdictions, 'code') }),
    }),
    check: ({ pack, send, params }) => {
      const code = send.company.jurisdiction;
      if (send.company.country !== pack.code || !code || !params.jurisdictions.includes(code)) return [];
      // The code; the message shows the jurisdiction's name in the reader's language.
      return [{ code: 'jurisdiction_rules_apply', params: { jurisdiction: code } }];
    },
  }),

  /** Registration ids that must be on the send (e.g. India's DLT entity, header and template ids). */
  'registration-ids-required': rule({
    outcome: 'block',
    codes: ['registration_ids_missing'],
    params: (reader) => ({
      registry: reader.string('registry'),
      fields: reader.strings('fields', { min: 1, oneOf: SENDER_TEXT_FIELDS }) as Array<(typeof SENDER_TEXT_FIELDS)[number]>,
    }),
    check: ({ send, params }) => {
      const missing = params.fields.filter((field) => !send.sender?.[field]?.trim());
      return missing.length > 0
        ? [{ code: 'registration_ids_missing', params: { registry: params.registry, missing: missing.join(', ') } }]
        : [];
    },
  }),

  /**
   * Do-not-disturb registry (India NCPR, UAE DNCR): a registered number blocks. What a number that
   * was not checked yet does is pack data: `unknownStatus` pass, warn or block.
   */
  'dnd-registry': rule({
    outcome: 'block',
    codes: ['dnd_registered', 'dnd_status_unknown'],
    params: (reader, pack) => ({
      registry: reader.string('registry', { oneOf: codesOf(pack.dndRegistries, 'id') }),
      unknownStatus: reader.string('unknownStatus', { oneOf: ['pass', 'warn', 'block'] }) as 'pass' | 'warn' | 'block',
    }),
    check: ({ send, params }): Failure[] => {
      if (send.recipient.dndRegistered === true) return [{ code: 'dnd_registered', params: { registry: params.registry } }];
      if (send.recipient.dndRegistered === undefined && params.unknownStatus !== 'pass') {
        return [{ code: 'dnd_status_unknown', params: { registry: params.registry }, outcome: params.unknownStatus }];
      }
      return [];
    },
  }),

  /** SMS sender name: required prefix, counted within the maximum length. */
  'sender-id-format': rule({
    outcome: 'block',
    codes: ['sender_id_missing', 'sender_prefix_missing', 'sender_id_too_long'],
    params: (reader) => ({
      prefix: reader.string('prefix'),
      maxLength: reader.number('maxLength', { min: 1, integer: true }),
    }),
    check: ({ send, params }) => {
      const sender = send.sender?.smsSenderId?.trim();
      if (!sender) return [{ code: 'sender_id_missing' }];
      const failures: Failure[] = [];
      if (!sender.startsWith(params.prefix)) failures.push({ code: 'sender_prefix_missing', params: { prefix: params.prefix } });
      if (sender.length > params.maxLength) {
        failures.push({ code: 'sender_id_too_long', params: { length: sender.length, maxLength: params.maxLength } });
      }
      return failures;
    },
  }),

  /**
   * The message text must say how to opt out (any of the pack's phrases, any case) AND, when the
   * pack names one, carry the opt-out mechanism (e.g. the UAE's "7726"): "to unsubscribe" with no
   * way to do it is not an opt-out (live AI eval, 1 Dec 2026; WD-08).
   */
  'opt-out-text': rule({
    outcome: 'block',
    codes: ['opt_out_text_missing'],
    params: (reader) => ({
      phrases: reader.strings('phrases', { min: 1 }),
      mechanism: reader.strings('mechanism', { optional: true }),
      examples: reader.string('examples'),
    }),
    check: ({ send, params }) => {
      const text = (send.content?.text ?? '').toLowerCase();
      const phrase = params.phrases.some((item) => text.includes(item.toLowerCase()));
      const mechanism = params.mechanism.length === 0 || params.mechanism.some((item) => text.includes(item.toLowerCase()));
      return phrase && mechanism ? [] : [{ code: 'opt_out_text_missing', params: { examples: params.examples } }];
    },
  }),

  /** Only a locally registered company may send (UAE promotional SMS). */
  'local-entity-required': rule({
    outcome: 'block',
    codes: ['local_entity_required'],
    params: () => ({}),
    // M07-06: a set-up that says the local entity is not verified blocks, even for a local company.
    check: ({ pack, send }) =>
      send.company.hasLocalEntity === true || (send.company.hasLocalEntity !== false && send.company.country === pack.code) ? [] : [{ code: 'local_entity_required' }],
  }),

  /**
   * A daily sending window in the country's time. The recipient's own time zone, when known, is
   * checked too as the pack says (`recipientTimeZone`: off, warn or block), with its own reason.
   * The next allowed time is the first instant inside the window on every clock that blocks or
   * warns, or none when there is no such instant within 7 days.
   */
  'time-window': rule({
    outcome: 'block',
    codes: [
      'outside_promotional_window',
      'outside_promotional_window_no_next',
      'outside_recipient_window',
      'outside_recipient_window_no_next',
    ],
    params: (reader, pack) => {
      const window = reader.object('window');
      const start = window?.string('start', { pattern: HH_MM }) ?? '';
      const end = window?.string('end', { pattern: HH_MM }) ?? '';
      const timeZone = window?.string('timeZone', { optional: true }) || pack.timeZone;
      if (window && !isValidTimeZone(timeZone)) window.problem('timeZone', `unknown time zone "${timeZone}"`);
      if (start && start === end) window?.problem('end', 'must differ from start');
      const recipientTimeZone = (window?.string('recipientTimeZone', { optional: true, oneOf: RECIPIENT_ZONE_MODES }) ||
        'warn') as (typeof RECIPIENT_ZONE_MODES)[number];
      return { start, end, timeZone, recipientTimeZone };
    },
    check: ({ send, at, params }) => {
      const start = minutesOf(params.start);
      const end = minutesOf(params.end);
      const recipientZone =
        params.recipientTimeZone !== 'off' && send.recipient.timeZone && send.recipient.timeZone !== params.timeZone
          ? send.recipient.timeZone
          : undefined;
      const countryOpen = isOpen(at, params.timeZone, start, end);
      const recipientOpen = !recipientZone || isOpen(at, recipientZone, start, end);
      if (countryOpen && recipientOpen) return [];

      const window = { start: params.start, end: params.end, timeZone: params.timeZone };
      const failures: Failure[] = [];
      // Waiting for the country's window alone is enough when the recipient's zone only warns.
      const countryZones = recipientZone && params.recipientTimeZone === 'block' ? [params.timeZone, recipientZone] : [params.timeZone];
      const nextFields = (zones: string[]) => {
        const next = nextOpening(at, zones, start, end);
        if (!next) return undefined;
        const country = localTime(next, params.timeZone);
        const fields: Record<string, string> = { nextAllowedAt: next.toISOString(), nextAllowedLocal: `${country.day} ${country.time}` };
        if (recipientZone) {
          const recipient = localTime(next, recipientZone);
          fields.nextAllowedRecipientLocal = `${recipient.day} ${recipient.time}`;
        }
        return fields;
      };
      if (!countryOpen) {
        const local = localTime(at, params.timeZone);
        const next = nextFields(countryZones);
        failures.push({
          code: next ? 'outside_promotional_window' : 'outside_promotional_window_no_next',
          params: { ...window, localTime: `${local.day} ${local.time}`, searchDays: SEARCH_DAYS, ...next },
        });
      }
      if (recipientZone && !recipientOpen) {
        const local = localTime(at, recipientZone);
        const next = nextFields([params.timeZone, recipientZone]);
        failures.push({
          code: next ? 'outside_recipient_window' : 'outside_recipient_window_no_next',
          outcome: params.recipientTimeZone as 'warn' | 'block',
          params: {
            ...window,
            recipientTimeZone: recipientZone,
            recipientLocalTime: `${local.day} ${local.time}`,
            searchDays: SEARCH_DAYS,
            ...next,
          },
        });
      }
      return failures;
    },
  }),

  /** Promotional email carries an unsubscribe link. */
  'unsubscribe-link': rule({
    outcome: 'block',
    codes: ['unsubscribe_link_missing'],
    params: () => ({}),
    check: ({ send }) => (send.sender?.hasUnsubscribeLink === true ? [] : [{ code: 'unsubscribe_link_missing' }]),
  }),

  /**
   * WhatsApp: an approved template of the same category. A missing opt-out button gives the
   * pack's `optOutButtonOutcome` (Meta makes the button optional, so the packs warn).
   */
  'whatsapp-template': rule({
    outcome: 'block',
    codes: ['whatsapp_template_missing', 'whatsapp_category_mismatch', 'whatsapp_opt_out_missing'],
    params: (reader) => ({
      optOutButtonFor: reader.strings('optOutButtonFor', { oneOf: CATEGORIES }),
      optOutButtonOutcome: reader.string('optOutButtonOutcome', { oneOf: ['warn', 'block'] }) as 'warn' | 'block',
    }),
    check: ({ send, params }) => {
      const sender = send.sender ?? {};
      if (!sender.whatsappTemplateId?.trim() || !sender.whatsappTemplateCategory) return [{ code: 'whatsapp_template_missing' }];
      const failures: Failure[] = [];
      if (sender.whatsappTemplateCategory !== send.category) {
        failures.push({
          code: 'whatsapp_category_mismatch',
          params: { templateCategory: sender.whatsappTemplateCategory, category: send.category },
        });
      }
      const needsButton = params.optOutButtonFor.includes(send.category) || params.optOutButtonFor.includes(sender.whatsappTemplateCategory);
      if (needsButton && sender.hasOptOutButton !== true) {
        failures.push({ code: 'whatsapp_opt_out_missing', outcome: params.optOutButtonOutcome });
      }
      return failures;
    },
  }),

  /**
   * Consumer protection: an offer should show the total price with its currency. Simple check:
   * a price word (from the pack, e.g. "only", "price", "سعر") followed by a number that is not a
   * percentage or a time, and no currency word anywhere in the text.
   */
  'price-with-currency': rule({
    outcome: 'warn',
    codes: ['price_without_currency'],
    params: (reader) => ({
      currency: reader.string('currency'),
      currencyWords: reader.strings('currencyWords', { min: 1 }),
      priceWords: reader.strings('priceWords', { min: 1 }),
    }),
    check: ({ send, params }) => {
      const text = send.content?.text ?? '';
      const lower = text.toLowerCase();
      if (params.currencyWords.some((word) => lower.includes(word.toLowerCase()))) return [];
      const words = params.priceWords.map(escapeForRegExp).join('|');
      const priceLike = new RegExp(`(?<!\\p{L})(?:${words})\\s*:?\\s*\\d+(?:[.,]\\d+)?(?![\\d%:]|\\s*%)`, 'iu');
      return priceLike.test(text) ? [{ code: 'price_without_currency', params: { currency: params.currency } }] : [];
    },
  }),

  /** The message (or WhatsApp template) language is one of the country's languages. */
  'language-supported': rule({
    outcome: 'warn',
    codes: ['language_not_in_pack'],
    params: () => ({}),
    check: ({ pack, send }) => {
      const used = [send.content?.language, send.sender?.whatsappTemplateLanguage].filter((l): l is string => !!l);
      const other = used.map((language) => language.slice(0, 2).toLowerCase()).find((l) => !pack.languages.includes(l));
      return other ? [{ code: 'language_not_in_pack', params: { language: other, languages: pack.languages.join(', ') } }] : [];
    },
  }),
  // Each entry has its own parameter type, hence `any` here.
} satisfies Record<string, RuleType<any>>;

export type RuleTypeName = keyof typeof RULE_TYPES;

export function isRuleType(name: string): name is RuleTypeName {
  return Object.hasOwn(RULE_TYPES, name);
}

function applies(rule: LoadedRule, send: Send): boolean {
  if (rule.when?.channels && !rule.when.channels.includes(send.channel)) return false;
  if (rule.when?.categories && !rule.when.categories.includes(send.category)) return false;
  return true;
}

const RANK: Record<Outcome, number> = { pass: 0, warn: 1, block: 2 };

/**
 * Checks one intended send against a country pack. Pure: no database, no clock except `now`
 * (used when the send has no `scheduledAt`). The outcome is the worst of the reasons; only rules
 * that warn or block give a reason, and `checked` lists every rule that looked at the send.
 */
export function checkSend(pack: LoadedPack, send: Send, now: Date): CheckResult {
  const at = send.scheduledAt ? new Date(send.scheduledAt) : now;
  const reasons: Reason[] = [];
  const checked: string[] = [];
  for (const entry of pack.rules) {
    if (!applies(entry, send)) continue;
    checked.push(entry.id);
    const type = RULE_TYPES[entry.type as RuleTypeName] as RuleType<unknown>;
    for (const failure of type.check({ pack, send, at, params: entry.params })) {
      const outcome = failure.outcome ?? entry.outcome ?? type.outcome;
      reasons.push({ rule: entry.id, outcome, code: failure.code, params: failure.params ?? {} });
    }
  }
  const outcome = reasons.reduce<Outcome>((worst, reason) => (RANK[reason.outcome] > RANK[worst] ? reason.outcome : worst), 'pass');
  return { pack: pack.code, outcome, reasons, checked, at: at.toISOString() };
}
