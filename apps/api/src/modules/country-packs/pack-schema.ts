// M00-07: reads a country pack from data and refuses it, naming every problem, when it is not
// complete or consistent. Rules' `@` links are resolved and their parameters checked here, so the
// engine only ever runs on a valid pack.
import { readdirSync, readFileSync } from 'node:fs';
import { HH_MM, isObject, isValidTimeZone, Reader } from './data-checks.js';
import { BANNER_TEXT_KEYS, CATEGORIES, CHANNELS, type LoadedPack, type LoadedRule, POLICIES, RECIPIENT_ZONE_MODES } from './pack-types.js';
import { isRuleType, RULE_TYPES, type RuleType } from './rules.js';

export class PackError extends Error {
  override name = 'PackError';

  constructor(
    readonly source: string,
    readonly problems: string[],
  ) {
    super(`Country pack ${source} is not valid:\n- ${problems.join('\n- ')}`);
  }
}

/** Follows `@a.b.c` into the pack. */
function resolveLink(pack: Record<string, unknown>, link: string): unknown {
  let value: unknown = pack;
  for (const key of link.slice(1).split('.')) {
    if (!isObject(value) || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

/** Params may be one `@` link, or an object whose top-level values may be `@` links. */
function resolveParams(pack: Record<string, unknown>, raw: unknown, path: string, problems: string[]): unknown {
  const resolveOne = (value: unknown, at: string): unknown => {
    if (typeof value !== 'string' || !value.startsWith('@')) return value;
    const found = resolveLink(pack, value);
    if (found === undefined) problems.push(`${at}: link ${value} points to nothing in the pack`);
    return found;
  };
  if (raw === undefined) return {};
  const resolved = resolveOne(raw, path);
  if (!isObject(resolved)) return resolved;
  return Object.fromEntries(Object.entries(resolved).map(([key, value]) => [key, resolveOne(value, `${path}.${key}`)]));
}

function checkLocalText(reader: Reader | undefined): void {
  for (const language of ['en', 'ar', 'hi']) reader?.string(language);
}

/** A valid pack from raw data, or a PackError listing every problem. */
export function validatePack(raw: unknown, source = 'pack'): LoadedPack {
  const problems: string[] = [];
  const pack = Reader.of(raw, '', problems);
  if (!pack) throw new PackError(source, problems);

  const code = pack.string('code', { pattern: /^[A-Z]{2}$/ });
  checkLocalText(pack.object('name'));
  pack.string('currency', { pattern: /^[A-Z]{3}$/ });
  const timeZone = pack.string('timeZone');
  if (timeZone && !isValidTimeZone(timeZone)) pack.problem('timeZone', `unknown time zone "${timeZone}"`);
  const languages = pack.strings('languages', { min: 1 });
  if (languages.some((l) => !/^[a-z]{2}$/.test(l))) pack.problem('languages', 'use two-letter codes such as en, ar, hi');
  pack.string('defaultLanguage', { oneOf: languages });
  pack.string('numberGrouping', { oneOf: ['lakh', 'international'] });
  // M00-11: the month a new company's fiscal year starts (1 = January … 12 = December).
  if (pack.number('fiscalYearStartMonth', { integer: true, min: 1 }) > 12) pack.problem('fiscalYearStartMonth', 'use 1 to 12');
  const tax = pack.object('tax');
  tax?.string('label');
  tax?.string('note');
  // M14-02: what a ticket receipt shows (the registration number's name, the rate inside ticket prices).
  tax?.string('registrationLabel', { optional: true });
  const tickets = tax?.object('eventTickets', { optional: true });
  if (tickets) {
    tickets.string('rate', { pattern: /^\d{1,2}(\.\d{1,3})?$/ });
    tickets.boolean('pricesIncludeTax');
    tickets.string('source');
    tickets.string('note');
  }

  // M01-05, M01-08: rights-request response time and the opt-out / opt-in keywords with their replies.
  const privacy = pack.object('privacy', { optional: true });
  if (privacy) {
    if (privacy.number('rightsResponseDays', { integer: true, min: 1 }) > 90) privacy.problem('rightsResponseDays', 'use 1 to 90');
    privacy.string('rightsResponseNote');
    // M19-03: the event log's retention.
    privacy.number('eventRetentionDays', { integer: true, min: 30 });
    privacy.string('eventRetentionNote');
    const keywords = privacy.object('optOutKeywords');
    keywords?.strings('stop', { min: 1 });
    keywords?.strings('start', { min: 1 });
    privacy.boolean('reOptInByKeyword');
    const replies = privacy.object('keywordReplies');
    checkLocalText(replies?.object('optOut'));
    checkLocalText(replies?.object('optIn'));
  }

  const lawIds = new Set<string>();
  for (const law of pack.list('laws', { min: 1 })) {
    const id = law.string('id');
    if (lawIds.has(id)) law.problem('id', `"${id}" is used twice`);
    lawIds.add(id);
    law.string('name');
    law.string('notes');
    law.object('source')?.string('name');
    if (law.value.moreSources !== undefined) for (const source of law.list('moreSources')) source.string('name');
    if (law.value.inForceFrom !== undefined) law.string('inForceFrom', { day: true });
    if (law.value.phases !== undefined) {
      for (const phase of law.list('phases')) {
        phase.string('from', { day: true });
        phase.string('description');
      }
    }
    if (law.value.pending !== undefined) law.boolean('pending');
  }

  for (const jurisdiction of pack.list('jurisdictions', { min: 1 })) {
    jurisdiction.string('code', { pattern: /^[a-z][a-z0-9-]*$/ });
    checkLocalText(jurisdiction.object('name'));
    jurisdiction.strings('lawIds', { oneOf: [...lawIds] });
  }

  for (const purpose of pack.object('consent')?.list('purposes', { min: 1 }) ?? []) {
    purpose.string('purpose');
    checkLocalText(purpose.object('label'));
    purpose.string('basis');
    purpose.string('note');
  }

  // M08-01: the words of form consent boxes and the notice link.
  const forms = pack.object('forms', { optional: true });
  if (forms) {
    checkLocalText(forms.object('consentText'));
    checkLocalText(forms.object('noticeLinkText'));
    const names = forms.object('channelNames');
    for (const channel of ['email', 'whatsapp', 'sms', 'calls']) checkLocalText(names?.object(channel));
    forms.boolean('doubleOptInDefault');
    forms.string('note');
  }

  // M08-03: the site script (analytics consent before page views are reported).
  const tracking = pack.object('tracking', { optional: true });
  if (tracking) {
    tracking.boolean('analyticsConsentRequired');
    tracking.string('note');
    // M11-01 / M11-02: anonymous counting, retention and the banner's default words.
    if (tracking.value.anonymousCountWithoutConsent !== undefined) tracking.boolean('anonymousCountWithoutConsent');
    if (tracking.value.retentionDays !== undefined && tracking.number('retentionDays', { integer: true, min: 1 }) > 3650) tracking.problem('retentionDays', 'use 1 to 3650');
    if (tracking.value.consentProofDays !== undefined && tracking.number('consentProofDays', { integer: true, min: 1 }) > 3650) tracking.problem('consentProofDays', 'use 1 to 3650');
    if (tracking.value.banner !== undefined) {
      const banner = tracking.object('banner');
      for (const key of BANNER_TEXT_KEYS) checkLocalText(banner?.object(key));
    }
  }

  // M12-02: social posting — the default best times per network (when a brand has too few posts of its
  // own) and whether the promotional window applies to public posts.
  const social = pack.object('social', { optional: true });
  if (social) {
    social.boolean('promotionalWindowApplies');
    social.string('note');
    const times = social.object('bestTimes');
    for (const network of ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok']) {
      // M20-07: TikTok times are optional (a pack without them offers none until the brand has history).
      if (network === 'tiktok' && times?.value?.tiktok === undefined) continue;
      for (const slot of times?.list(network, { min: 1 }) ?? []) {
        const days = slot.value.days;
        if (!Array.isArray(days) || days.length === 0 || days.some((day) => !Number.isInteger(day) || (day as number) < 1 || (day as number) > 7)) slot.problem('days', 'use ISO weekdays 1 (Monday) to 7 (Sunday)');
        slot.string('time', { pattern: HH_MM });
      }
    }
    for (const key of Object.keys(times?.value ?? {})) if (!['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok'].includes(key)) times?.problem(key, 'unknown network');
  }

  // M13-02: ad audiences — the consent purposes a contact needs to be sent to an ad platform.
  const ads = pack.object('ads', { optional: true });
  if (ads) {
    ads.string('note');
    const audiences = ads.object('audiences');
    const purposes = ['email', 'whatsapp', 'sms', 'calls', 'profiling'];
    const listOf = (holder: typeof audiences, key: string, min: number) => {
      const value = holder?.value[key];
      if (!Array.isArray(value) || value.length < min || value.some((item) => typeof item !== 'string' || !purposes.includes(item))) holder?.problem(key, `a list of purposes (${purposes.join(', ')})`);
    };
    listOf(audiences, 'requires', 1);
    const identifiers = audiences?.object('identifiers');
    listOf(identifiers, 'email', 1);
    listOf(identifiers, 'phone', 1);
    // M13-03: offline conversions — the same shape, optional (a pack without it gets the strictest rule).
    if (ads.value.conversions !== undefined) {
      const conversions = ads.object('conversions');
      listOf(conversions, 'requires', 1);
      const ids = conversions?.object('identifiers');
      listOf(ids, 'email', 1);
      listOf(ids, 'phone', 1);
    }
  }

  const quietHours = pack.object('quietHours');
  for (const key of Object.keys(quietHours?.value ?? {})) {
    const window = quietHours?.object(key);
    window?.string('start', { pattern: HH_MM });
    window?.string('end', { pattern: HH_MM });
    if (window?.value.channels !== undefined) {
      window.problem('channels', "remove it: a window's channels are set only by the rules that link to it");
    }
    if (window?.value.recipientTimeZone !== undefined) window.string('recipientTimeZone', { oneOf: RECIPIENT_ZONE_MODES });
    if (window?.value.timeZone !== undefined) {
      const zone = window.string('timeZone');
      if (zone && !isValidTimeZone(zone)) window.problem('timeZone', `unknown time zone "${zone}"`);
    }
  }

  for (const registry of pack.list('dndRegistries')) {
    registry.string('id');
    registry.string('name');
  }

  const channels = pack.object('channels');
  for (const key of Object.keys(channels?.value ?? {})) {
    if (!(CHANNELS as readonly string[]).includes(key)) channels?.problem(key, `unknown channel; allowed: ${CHANNELS.join(', ')}`);
    else {
      const channel = channels?.object(key);
      if (channel?.value.categories !== undefined) channel.strings('categories', { oneOf: CATEGORIES, min: 1 });
    }
  }

  // Rate cards: only their shape and source. A price may appear only in a sample marked as such;
  // the engine never reads prices (they are synced from the provider, e.g. Meta).
  const rateCards = pack.object('rateCards');
  for (const key of Object.keys(rateCards?.value ?? {})) {
    const card = rateCards?.object(key);
    card?.string('source');
    card?.string('syncedBy');
    card?.strings('dimensions', { min: 1 });
    const sample = card?.object('sample', { optional: true });
    if (sample) {
      if (sample.value.sample !== true) sample.problem('sample', 'must be true: rate card prices in a pack are examples only');
      sample.string('effectiveFrom', { day: true });
    }
  }

  for (const holiday of pack.list('holidays')) {
    holiday.string('id');
    checkLocalText(holiday.object('name'));
    holiday.string('kind', { oneOf: ['holiday', 'festival', 'season', 'shopping'] });
    for (const date of holiday.list('dates', { min: 1 })) {
      date.number('year', { integer: true, min: 2000 });
      const start = date.string('start', { day: true });
      if (date.value.end !== undefined) {
        const end = date.string('end', { day: true });
        if (start && end && end < start) date.problem('end', 'is before start');
      }
      date.boolean('approximate');
      if (date.value.confirmedBy !== undefined) date.string('confirmedBy');
    }
  }

  const rules: LoadedRule[] = [];
  const ruleIds = new Set<string>();
  const description = { ...(raw as Record<string, unknown>) } as unknown as Omit<LoadedPack, 'rules'>;
  for (const entry of pack.list('rules', { min: 1 })) {
    const id = entry.string('id', { pattern: new RegExp(`^${code.toLowerCase()}\\.[a-z0-9-]+(\\.[a-z0-9-]+)*$`) });
    if (ruleIds.has(id)) entry.problem('id', `"${id}" is used twice`);
    ruleIds.add(id);
    const typeName = entry.string('type');
    if (typeName && !isRuleType(typeName)) {
      entry.problem('type', `unknown rule type "${typeName}"; known: ${Object.keys(RULE_TYPES).join(', ')}`);
    }
    if (entry.value.law !== undefined) entry.string('law', { oneOf: [...lawIds] });
    if (entry.value.policy !== undefined) entry.string('policy', { oneOf: POLICIES });
    if ((entry.value.law === undefined) === (entry.value.policy === undefined)) {
      entry.problem('law', 'give exactly one of law (a law id) or policy (product-policy, meta-whatsapp-policy)');
    }
    if (entry.value.outcome !== undefined) entry.string('outcome', { oneOf: ['warn', 'block'] });
    const when = entry.object('when', { optional: true });
    if (when?.value.channels !== undefined) when.strings('channels', { oneOf: CHANNELS, min: 1 });
    if (when?.value.categories !== undefined) when.strings('categories', { oneOf: CATEGORIES, min: 1 });
    if (!isRuleType(typeName)) continue;
    const paramsPath = entry.at('params');
    const resolved = resolveParams(raw as Record<string, unknown>, entry.value.params, paramsPath, problems);
    const paramsReader = Reader.of(resolved, paramsPath, problems);
    if (!paramsReader) continue;
    const params = (RULE_TYPES[typeName] as RuleType<unknown>).params(paramsReader, description);
    rules.push({ ...(entry.value as Omit<LoadedRule, 'params'>), params });
  }

  if (problems.length > 0) throw new PackError(source, problems);
  return { ...description, rules } as LoadedPack;
}

/**
 * Every `<code>.json` in `directory` as a pack. The file name must be the country code in lower
 * case. Any broken pack stops the load (the API then refuses to start, naming the problems).
 */
export function loadPacks(directory: URL): Map<string, LoadedPack> {
  const packs = new Map<string, LoadedPack>();
  const files = readdirSync(directory)
    .filter((file) => file.endsWith('.json'))
    .sort();
  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(new URL(file, directory), 'utf8'));
    } catch (error) {
      throw new PackError(file, [`not valid JSON (${(error as Error).message})`]);
    }
    const pack = validatePack(raw, file);
    if (`${pack.code.toLowerCase()}.json` !== file) throw new PackError(file, [`file name must be ${pack.code.toLowerCase()}.json`]);
    packs.set(pack.code, pack);
  }
  return packs;
}

/** Where the packs shipped with the API live (copied next to the compiled code by nest build). */
export const PACKS_DIRECTORY = new URL('./packs/', import.meta.url);
