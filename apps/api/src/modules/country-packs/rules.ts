// M00-07: the rules engine. Rule TYPES are generic checks written once in code; each country pack
// lists which types apply to which sends, with its own parameters (windows, prefixes, registries…).
// A new country is a new JSON file that reuses these types: no code change (R-PACK-1).
import { HH_MM, isValidTimeZone, type Reader } from './data-checks.js';
import { localTime, minutesOf, nextOpening } from './local-time.js';
import type { CheckResult, LoadedPack, LoadedRule, Outcome, Reason, Send } from './pack-types.js';
import { CATEGORIES } from './pack-types.js';
import type { ReasonCode } from './reason-messages.js';

type Failure = { code: ReasonCode; params?: Record<string, string | number> };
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
      jurisdictions: reader.strings('jurisdictions', { min: 1, oneOf: pack.jurisdictions.map((j) => j.code) }),
    }),
    check: ({ pack, send, params }) => {
      const code = send.company.jurisdiction;
      if (send.company.country !== pack.code || !code || !params.jurisdictions.includes(code)) return [];
      const name = pack.jurisdictions.find((j) => j.code === code)?.name ?? code;
      return [{ code: 'jurisdiction_rules_apply', params: { jurisdiction: name } }];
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

  /** Do-not-disturb registry (India NCPR, UAE DNCR): registered or not yet checked = no promotion. */
  'dnd-registry': rule({
    outcome: 'block',
    codes: ['dnd_registered', 'dnd_status_unknown'],
    params: (reader, pack) => ({ registry: reader.string('registry', { oneOf: pack.dndRegistries.map((r) => r.id) }) }),
    check: ({ send, params }) => {
      if (send.recipient.dndRegistered === true) return [{ code: 'dnd_registered', params: { registry: params.registry } }];
      if (send.recipient.dndRegistered === undefined) return [{ code: 'dnd_status_unknown', params: { registry: params.registry } }];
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

  /** The message text must say how to opt out (any of the pack's phrases, any case). */
  'opt-out-text': rule({
    outcome: 'block',
    codes: ['opt_out_text_missing'],
    params: (reader) => ({ phrases: reader.strings('phrases', { min: 1 }), examples: reader.string('examples') }),
    check: ({ send, params }) => {
      const text = (send.content?.text ?? '').toLowerCase();
      return params.phrases.some((phrase) => text.includes(phrase.toLowerCase()))
        ? []
        : [{ code: 'opt_out_text_missing', params: { examples: params.examples } }];
    },
  }),

  /** Only a locally registered company may send (UAE promotional SMS). */
  'local-entity-required': rule({
    outcome: 'block',
    codes: ['local_entity_required'],
    params: () => ({}),
    check: ({ pack, send }) =>
      send.company.country === pack.code || send.company.hasLocalEntity === true ? [] : [{ code: 'local_entity_required' }],
  }),

  /** A daily sending window in the country's time (and the recipient's, when known). */
  'time-window': rule({
    outcome: 'block',
    codes: ['outside_promotional_window'],
    params: (reader, pack) => {
      const window = reader.object('window');
      const start = window?.string('start', { pattern: HH_MM }) ?? '';
      const end = window?.string('end', { pattern: HH_MM }) ?? '';
      const timeZone = window?.string('timeZone', { optional: true }) || pack.timeZone;
      if (window && !isValidTimeZone(timeZone)) window.problem('timeZone', `unknown time zone "${timeZone}"`);
      if (start && start === end) window?.problem('end', 'must differ from start');
      return { start, end, timeZone };
    },
    check: ({ send, at, params }) => {
      const zones = [params.timeZone];
      const recipientZone = send.recipient.timeZone;
      if (recipientZone && recipientZone !== params.timeZone) zones.push(recipientZone);
      const start = minutesOf(params.start);
      const end = minutesOf(params.end);
      const next = nextOpening(at, zones, start, end);
      if (next && next.getTime() === at.getTime()) return [];
      const local = localTime(at, params.timeZone);
      const nextLocal = next ? localTime(next, params.timeZone) : undefined;
      return [
        {
          code: 'outside_promotional_window',
          params: {
            start: params.start,
            end: params.end,
            timeZone: params.timeZone,
            localTime: `${local.day} ${local.time}`,
            nextAllowedLocal: nextLocal ? `${nextLocal.day} ${nextLocal.time}` : '—',
            ...(next && { nextAllowedAt: next.toISOString() }),
          },
        },
      ];
    },
  }),

  /** Promotional email carries an unsubscribe link. */
  'unsubscribe-link': rule({
    outcome: 'block',
    codes: ['unsubscribe_link_missing'],
    params: () => ({}),
    check: ({ send }) => (send.sender?.hasUnsubscribeLink === true ? [] : [{ code: 'unsubscribe_link_missing' }]),
  }),

  /** WhatsApp: an approved template of the same category; opt-out button where the pack asks for it. */
  'whatsapp-template': rule({
    outcome: 'block',
    codes: ['whatsapp_template_missing', 'whatsapp_category_mismatch', 'whatsapp_opt_out_missing'],
    params: (reader) => ({ optOutButtonFor: reader.strings('optOutButtonFor', { oneOf: CATEGORIES }) }),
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
      if (needsButton && sender.hasOptOutButton !== true) failures.push({ code: 'whatsapp_opt_out_missing' });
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
      reasons.push({ rule: entry.id, outcome: entry.outcome ?? type.outcome, code: failure.code, params: failure.params ?? {} });
    }
  }
  const outcome = reasons.reduce<Outcome>((worst, reason) => (RANK[reason.outcome] > RANK[worst] ? reason.outcome : worst), 'pass');
  return { pack: pack.code, outcome, reasons, checked, at: at.toISOString() };
}
