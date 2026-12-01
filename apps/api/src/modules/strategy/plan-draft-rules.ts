// M03-05: the Strategist agent's plan draft, checked in code (pure, no database). The model gets the
// exact format with a worked example (PLAN_DRAFT_EXAMPLE, itself checked by these rules in a test);
// every problem is handed back with its path, what was expected, what was received and a hint, so
// the model can correct itself. Money is a decimal string (never a float) and the lines must add
// up EXACTLY to the budget; dates stay inside the period; seasons only from the period.
import { inLanguage } from '../ai/content-checks.js';
import { toUnits } from '../identity/decimal-amount.js';
import { CHANNELS, COUNT_METRICS, fromUnits, type GoalMetric, isDate, isMoney, METRICS, type Quarter } from '../planning/plan-rules.js';

export type Season = { id: string; name: string; kind: string; startsOn: string; endsOn: string; approximate: boolean };

export type DraftRequest = {
  goal: { metric: GoalMetric; target: string };
  budget: string;
  currency: string;
  periodType: 'year' | 'quarter' | 'custom';
  startsOn: string;
  endsOn: string;
  quarters: Pick<Quarter, 'label' | 'startsOn' | 'endsOn'>[];
  country: string;
  brandId: string | null;
  brandName: string | null;
  notes: string;
};

export type MixItem = { channel: string; percent: string };
export type DraftLine = { period: string; campaignName: string; channel: string; amount: string };
export type DraftCampaign = { name: string; startsOn: string; endsOn: string; channels: string[]; season: string | null };
export type CalendarWeek = { weekOf: string; campaigns: string[] };
export type ExpectedResult = { metric: GoalMetric; low: string; high: string; reason: string };
export type PlanDraftDoc = {
  name: string;
  budget: string;
  startsOn: string;
  endsOn: string;
  channelMix: MixItem[];
  lines: DraftLine[];
  campaigns: DraftCampaign[];
  calendar: CalendarWeek[];
  expectedResults: ExpectedResult[];
  seasonsUsed: string[];
};

export type DraftIssue = { path: string; expected: string; received: string; hint?: string };
/** `language`: the person's language — campaign names must be written in it (live eval, 2 Dec 2026). */
export type DraftContext = { request: DraftRequest; seasons: Season[]; language?: 'en' | 'ar' | 'hi' };

/** M03 system test (CW6): the shortest campaign a draft may have, in days (start and end included). */
export const MIN_CAMPAIGN_DAYS = 3;
export const campaignDays = (startsOn: string, endsOn: string) => Math.round((Date.parse(`${endsOn}T00:00:00Z`) - Date.parse(`${startsOn}T00:00:00Z`)) / DAY) + 1;

export const LIMITS = { lines: 60, campaigns: 12, calendar: 60, results: 8, mix: CHANNELS.length };

const DAY = 86_400_000;
const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const shown = (value: unknown) => {
  if (value === undefined) return 'nothing';
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
};
const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;
const WHOLE = /^\d{1,12}$/;

/** "12.5" or 12.5 → hundredths of a percent (1250); null when not a percent with at most 2 decimals. */
export function percentHundredths(value: unknown): number | null {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string' || !PERCENT.test(text)) return null;
  const [whole = '0', fraction = ''] = text.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return result <= 10_000 ? result : null;
}

/** The share of `part` in `total` in hundredths of a percent (floored). */
export function shareHundredths(part: string, total: string): number {
  const whole = toUnits(total);
  return whole === 0n ? 0 : Number((toUnits(part) * 10_000n) / whole);
}

function moneyIssue(path: string, value: unknown): DraftIssue | null {
  if (isMoney(value)) return null;
  return {
    path,
    expected: 'an amount as a decimal string with at most 2 decimals, e.g. "15000" or "15000.50"',
    received: shown(value),
    ...(typeof value === 'number' && { hint: `send ${JSON.stringify(String(value))} as a string: money is never a number` }),
  };
}

function resultValueOk(metric: GoalMetric, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (COUNT_METRICS.includes(metric)) return WHOLE.test(value);
  if (metric === 'roi') return PERCENT.test(value) || /^\d{1,6}(\.\d{1,2})?$/.test(value);
  return isMoney(value);
}

/**
 * Every problem of a draft plan document, with paths ("lines[3].amount"); [] when it can be used.
 * Checks the shape, the channel mix (sums to exactly 100 and matches the lines), the lines (periods,
 * channels, campaign names, amounts adding up EXACTLY to the budget), campaigns and calendar inside
 * the period, expected results for the goal, and seasons from the period only.
 */
export function explainPlanDraft(input: unknown, context: DraftContext): DraftIssue[] {
  const { request, seasons } = context;
  const issues: DraftIssue[] = [];
  const add = (path: string, expected: string, value: unknown, hint?: string) => issues.push({ path, expected, received: shown(value), ...(hint && { hint }) });
  const doc = record(input);
  if (!doc) return [{ path: 'draft', expected: 'a plan draft object: {"name":…,"budget":…,"startsOn":…,"endsOn":…,"channelMix":[…],"lines":[…],"campaigns":[…],"calendar":[…],"expectedResults":[…],"seasonsUsed":[…]}', received: shown(input) }];
  const allowed = ['name', 'budget', 'startsOn', 'endsOn', 'channelMix', 'lines', 'campaigns', 'calendar', 'expectedResults', 'seasonsUsed', 'currency'];
  for (const key of Object.keys(doc)) if (!allowed.includes(key)) add(key, `no "${key}"; allowed: ${allowed.join(', ')}`, doc[key]);
  const inPeriod = (date: string) => date >= request.startsOn && date <= request.endsOn;

  if (typeof doc.name !== 'string' || !doc.name.trim() || doc.name.trim().length > 120) add('name', 'a plan name of 1 to 120 characters', doc.name);
  if (doc.budget !== request.budget && !(isMoney(doc.budget) && toUnits(doc.budget) === toUnits(request.budget))) add('budget', `exactly the requested budget "${request.budget}" (a string)`, doc.budget);
  if (doc.startsOn !== request.startsOn) add('startsOn', `the period's first day "${request.startsOn}"`, doc.startsOn);
  if (doc.endsOn !== request.endsOn) add('endsOn', `the period's last day "${request.endsOn}"`, doc.endsOn);

  // Campaigns first: lines and the calendar refer to them by name.
  const campaigns = Array.isArray(doc.campaigns) ? doc.campaigns : null;
  const campaignNames = new Map<string, { startsOn: string; endsOn: string }>();
  const seasonIds = new Set(seasons.map((season) => season.id));
  const seasonHint = seasons.length ? `seasons in this period: ${seasons.map((season) => season.id).join(', ')}` : 'no season of the country pack falls in this period: use []';
  if (!campaigns || !campaigns.length || campaigns.length > LIMITS.campaigns) add('campaigns', `an array of 1 to ${LIMITS.campaigns} campaigns {"name","startsOn","endsOn","channels":[…],"season":<season id or null>}`, doc.campaigns);
  for (const [index, item] of (campaigns ?? []).slice(0, LIMITS.campaigns).entries()) {
    const at = `campaigns[${index}]`;
    const campaign = record(item);
    if (!campaign) {
      add(at, 'a campaign object', item);
      continue;
    }
    const name = typeof campaign.name === 'string' ? campaign.name.trim() : '';
    if (!name || name.length > 120) add(`${at}.name`, 'a campaign name of 1 to 120 characters', campaign.name);
    else if (campaignNames.has(name)) add(`${at}.name`, 'a name not used by another campaign', campaign.name);
    else if (context.language && !inLanguage(name, context.language))
      add(`${at}.name`, `a campaign name written in the person's language (${({ en: 'English', ar: 'Arabic', hi: 'Hindi' })[context.language]})`, campaign.name, 'write every campaign name in the person\'s language, not the country\'s');
    const startOk = isDate(campaign.startsOn) && inPeriod(campaign.startsOn);
    const endOk = isDate(campaign.endsOn) && inPeriod(campaign.endsOn);
    if (!startOk) add(`${at}.startsOn`, `a date "YYYY-MM-DD" from ${request.startsOn} to ${request.endsOn}`, campaign.startsOn);
    if (!endOk) add(`${at}.endsOn`, `a date "YYYY-MM-DD" from ${request.startsOn} to ${request.endsOn}`, campaign.endsOn);
    if (startOk && endOk && (campaign.endsOn as string) < (campaign.startsOn as string)) add(`${at}.endsOn`, `a date on or after startsOn (${campaign.startsOn as string})`, campaign.endsOn);
    // M03 system test (CW6): a campaign of a day or two cannot be planned, run and measured.
    else if (startOk && endOk && campaignDays(campaign.startsOn as string, campaign.endsOn as string) < MIN_CAMPAIGN_DAYS) {
      const until = shiftDate(campaign.startsOn as string, MIN_CAMPAIGN_DAYS - 1);
      add(
        `${at}.endsOn`,
        `a campaign of at least ${MIN_CAMPAIGN_DAYS} days (endsOn on or after ${until})`,
        campaign.endsOn,
        `a one-day sale or holiday is the peak of a longer campaign: start it a few days before (build-up) and end it on or after ${until}, inside the plan period`,
      );
    }
    if (!Array.isArray(campaign.channels) || !campaign.channels.length || campaign.channels.some((channel) => !(CHANNELS as readonly unknown[]).includes(channel))) {
      add(`${at}.channels`, `an array of channels from ${CHANNELS.join(', ')}`, campaign.channels);
    }
    if (campaign.season !== undefined && campaign.season !== null && !seasonIds.has(campaign.season as string)) add(`${at}.season`, 'a season id from countryPacks.seasons for this period, or null', campaign.season, seasonHint);
    if (name && startOk && endOk) campaignNames.set(name, { startsOn: campaign.startsOn as string, endsOn: campaign.endsOn as string });
  }
  const knownCampaigns = () => [...campaignNames.keys()].map((name) => JSON.stringify(name)).join(', ');

  // Lines: periods of the plan, channels, campaigns, exact decimal amounts adding up to the budget.
  const lines = Array.isArray(doc.lines) ? doc.lines : null;
  const periods = request.quarters.map((quarter) => quarter.label);
  const byChannel = new Map<string, bigint>();
  let allocated = 0n;
  let amountsOk = true;
  if (!lines || !lines.length || lines.length > LIMITS.lines) add('lines', `an array of 1 to ${LIMITS.lines} budget lines {"period","campaignName","channel","amount"}`, doc.lines);
  for (const [index, item] of (lines ?? []).slice(0, LIMITS.lines).entries()) {
    const at = `lines[${index}]`;
    const line = record(item);
    if (!line) {
      add(at, 'a budget line object', item);
      amountsOk = false;
      continue;
    }
    if (!periods.includes(line.period as string)) add(`${at}.period`, `one of ${periods.map((period) => JSON.stringify(period)).join(', ')} (the plan's ${periods.length > 1 ? 'quarters' : 'period'})`, line.period);
    if (!(CHANNELS as readonly unknown[]).includes(line.channel)) add(`${at}.channel`, `one of ${CHANNELS.join(', ')}`, line.channel);
    if (typeof line.campaignName !== 'string' || !campaignNames.has(line.campaignName.trim())) add(`${at}.campaignName`, `the name of one of your campaigns: ${knownCampaigns() || '(none valid yet)'}`, line.campaignName);
    const problem = moneyIssue(`${at}.amount`, line.amount);
    if (problem) {
      issues.push(problem);
      amountsOk = false;
      continue;
    }
    const units = toUnits(line.amount as string);
    allocated += units;
    if ((CHANNELS as readonly unknown[]).includes(line.channel)) byChannel.set(line.channel as string, (byChannel.get(line.channel as string) ?? 0n) + units);
  }
  if (lines && amountsOk && isMoney(request.budget) && allocated !== toUnits(request.budget)) {
    const difference = toUnits(request.budget) - allocated;
    add('lines', `amounts adding up to exactly ${request.budget}`, fromUnits(allocated), `the lines add up to ${fromUnits(allocated)}: ${difference > 0n ? `add ${fromUnits(difference)}` : `take away ${fromUnits(-difference)}`} (e.g. on the last line)`);
  }

  // Channel mix: whole or 2-decimal percents adding up to exactly 100, matching the lines (±1 point).
  const mix = Array.isArray(doc.channelMix) ? doc.channelMix : null;
  if (!mix || !mix.length || mix.length > LIMITS.mix) add('channelMix', 'an array of {"channel","percent"} with one entry per channel used, percents adding up to exactly 100', doc.channelMix);
  let mixTotal = 0;
  let mixOk = true;
  const mixChannels = new Set<string>();
  for (const [index, item] of (mix ?? []).slice(0, LIMITS.mix).entries()) {
    const at = `channelMix[${index}]`;
    const entry = record(item);
    const percent = entry ? percentHundredths(entry.percent) : null;
    if (!entry || !(CHANNELS as readonly unknown[]).includes(entry.channel)) {
      add(`${at}.channel`, `one of ${CHANNELS.join(', ')}`, entry?.channel ?? item);
      mixOk = false;
      continue;
    }
    if (mixChannels.has(entry.channel as string)) add(`${at}.channel`, 'each channel once', entry.channel);
    mixChannels.add(entry.channel as string);
    if (percent === null) {
      add(`${at}.percent`, 'a percent from 0 to 100 with at most 2 decimals, e.g. "40" or "12.5"', entry.percent);
      mixOk = false;
      continue;
    }
    mixTotal += percent;
    if (lines && amountsOk && allocated > 0n) {
      const share = shareHundredths(fromUnits(byChannel.get(entry.channel as string) ?? 0n), fromUnits(allocated));
      if (Math.abs(share - percent) > 100) add(`${at}.percent`, `the ${entry.channel as string} lines' share of the budget (${(share / 100).toFixed(2)}), within 1 point`, entry.percent, 'make the mix match the lines, or the lines match the mix');
    }
  }
  if (mix && mixOk && mixTotal !== 10_000) add('channelMix', 'percents adding up to exactly 100', (mixTotal / 100).toFixed(2), `they add up to ${(mixTotal / 100).toFixed(2)}`);
  if (mix && lines && amountsOk) {
    for (const channel of byChannel.keys()) if (!mixChannels.has(channel)) add('channelMix', `an entry for every channel in the lines (missing ${channel})`, [...mixChannels]);
  }

  // Calendar: the campaign weeks, inside the period, naming campaigns that run that week.
  const calendar = Array.isArray(doc.calendar) ? doc.calendar : null;
  if (!calendar || !calendar.length || calendar.length > LIMITS.calendar) add('calendar', `an array of 1 to ${LIMITS.calendar} weeks {"weekOf":"YYYY-MM-DD","campaigns":[names]}`, doc.calendar);
  for (const [index, item] of (calendar ?? []).slice(0, LIMITS.calendar).entries()) {
    const at = `calendar[${index}]`;
    const week = record(item);
    if (!week || !isDate(week.weekOf) || week.weekOf > request.endsOn || week.weekOf < shiftDate(request.startsOn, -6)) {
      add(`${at}.weekOf`, `the first day of a week inside ${request.startsOn} – ${request.endsOn}`, week?.weekOf ?? item);
      continue;
    }
    if (!Array.isArray(week.campaigns) || !week.campaigns.length) {
      add(`${at}.campaigns`, 'an array of campaign names running that week', week.campaigns);
      continue;
    }
    for (const [inner, name] of week.campaigns.entries()) {
      const campaign = typeof name === 'string' ? campaignNames.get(name.trim()) : undefined;
      if (!campaign) add(`${at}.campaigns[${inner}]`, `one of your campaigns: ${knownCampaigns() || '(none valid yet)'}`, name);
      else if (campaign.startsOn > shiftDate(week.weekOf as string, 6) || campaign.endsOn < (week.weekOf as string)) {
        add(`${at}.campaigns[${inner}]`, `a campaign running in the week of ${week.weekOf as string} ("${name as string}" runs ${campaign.startsOn} – ${campaign.endsOn})`, name);
      }
    }
  }

  // Expected results: at least the goal's metric, as a range with a reason.
  const results = Array.isArray(doc.expectedResults) ? doc.expectedResults : null;
  if (!results || !results.length || results.length > LIMITS.results) add('expectedResults', `an array of 1 to ${LIMITS.results} {"metric","low","high","reason"}`, doc.expectedResults);
  for (const [index, item] of (results ?? []).slice(0, LIMITS.results).entries()) {
    const at = `expectedResults[${index}]`;
    const result = record(item);
    if (!result || !(METRICS as readonly unknown[]).includes(result.metric) || result.metric === 'custom') {
      add(`${at}.metric`, `one of ${METRICS.filter((metric) => metric !== 'custom').join(', ')}`, result?.metric ?? item);
      continue;
    }
    const metric = result.metric as GoalMetric;
    const kind = COUNT_METRICS.includes(metric) ? 'a whole number as a string, e.g. "280"' : metric === 'roi' ? 'a percent as a string, e.g. "150"' : 'an amount as a decimal string';
    const lowOk = resultValueOk(metric, result.low);
    const highOk = resultValueOk(metric, result.high);
    if (!lowOk) add(`${at}.low`, kind, result.low, typeof result.low === 'number' ? `send ${JSON.stringify(String(result.low))} as a string` : undefined);
    if (!highOk) add(`${at}.high`, kind, result.high, typeof result.high === 'number' ? `send ${JSON.stringify(String(result.high))} as a string` : undefined);
    if (lowOk && highOk && toUnits(result.low as string) > toUnits(result.high as string)) add(`${at}.high`, `a value at least low (${result.low as string})`, result.high);
    if (typeof result.reason !== 'string' || !result.reason.trim() || result.reason.length > 400) add(`${at}.reason`, 'a short reason in the person\'s language (1 to 400 characters)', result.reason);
  }
  if (results && !results.some((item) => record(item)?.metric === request.goal.metric) && request.goal.metric !== 'custom') {
    add('expectedResults', `an entry for the goal's metric "${request.goal.metric}"`, results.map((item) => record(item)?.metric));
  }

  // Seasons: only those countryPacks.seasons gave for this period.
  if (!Array.isArray(doc.seasonsUsed)) add('seasonsUsed', 'an array of season ids you planned around ([] when none)', doc.seasonsUsed, seasonHint);
  else for (const [index, id] of doc.seasonsUsed.entries()) if (!seasonIds.has(id as string)) add(`seasonsUsed[${index}]`, 'a season id from countryPacks.seasons for this period', id, seasonHint);
  return issues;
}

/** A checked draft in its stored form (trimmed names, normalised amounts). */
export function cleanDraft(input: Record<string, unknown>): PlanDraftDoc {
  const doc = input as unknown as PlanDraftDoc;
  const money = (value: string) => fromUnits(toUnits(value));
  return {
    name: doc.name.trim(),
    budget: money(doc.budget),
    startsOn: doc.startsOn,
    endsOn: doc.endsOn,
    channelMix: doc.channelMix.map((item) => ({ channel: item.channel, percent: (percentHundredths(item.percent)! / 100).toFixed(2).replace(/\.00$/, '') })),
    lines: doc.lines.map((line) => ({ period: line.period, campaignName: line.campaignName.trim(), channel: line.channel, amount: money(line.amount) })),
    campaigns: doc.campaigns.map((campaign) => ({ name: campaign.name.trim(), startsOn: campaign.startsOn, endsOn: campaign.endsOn, channels: [...new Set(campaign.channels)], season: campaign.season ?? null })),
    // One entry per week, in date order (the model may list a week once per campaign).
    calendar: [...doc.calendar.reduce((weeks, week) => weeks.set(week.weekOf, [...new Set([...(weeks.get(week.weekOf) ?? []), ...week.campaigns.map((name) => name.trim())])]), new Map<string, string[]>())]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([weekOf, campaigns]) => ({ weekOf, campaigns })),
    expectedResults: doc.expectedResults.map((result) => ({ metric: result.metric, low: result.low, high: result.high, reason: result.reason.trim() })),
    seasonsUsed: [...new Set(doc.seasonsUsed)],
  };
}

/** The seasons of a pack's holiday list that overlap a period (approximate dates kept as such). */
export function seasonsIn(holidays: readonly { id: string; name: Record<string, string>; kind: string; dates: { start: string; end?: string; approximate: boolean }[] }[], period: { startsOn: string; endsOn: string }, language: string): Season[] {
  const out: Season[] = [];
  for (const holiday of holidays) {
    for (const date of holiday.dates) {
      const end = date.end ?? date.start;
      if (date.start <= period.endsOn && end >= period.startsOn) out.push({ id: holiday.id, name: holiday.name[language] ?? holiday.name.en ?? holiday.id, kind: holiday.kind, startsOn: date.start, endsOn: end, approximate: date.approximate });
    }
  }
  return out.sort((a, b) => a.startsOn.localeCompare(b.startsOn));
}

/** The worked example the model is given (a quarter, AED 60,000, Ramadan in the period). Tested against the rules. */
export const EXAMPLE_REQUEST: DraftRequest = {
  goal: { metric: 'leads', target: '300' },
  budget: '60000',
  currency: 'AED',
  periodType: 'quarter',
  startsOn: '2027-01-01',
  endsOn: '2027-03-31',
  quarters: [{ label: 'Q1', startsOn: '2027-01-01', endsOn: '2027-03-31' }],
  country: 'AE',
  brandId: null,
  brandName: null,
  notes: '',
};
export const EXAMPLE_SEASONS: Season[] = [
  { id: 'dsf', name: 'Dubai Shopping Festival', kind: 'shopping', startsOn: '2026-12-04', endsOn: '2027-01-17', approximate: false },
  { id: 'ramadan', name: 'Ramadan', kind: 'season', startsOn: '2027-02-08', endsOn: '2027-03-09', approximate: true },
];
export const PLAN_DRAFT_EXAMPLE: PlanDraftDoc = {
  name: 'Q1 2027: 300 showroom leads',
  budget: '60000',
  startsOn: '2027-01-01',
  endsOn: '2027-03-31',
  channelMix: [
    { channel: 'ads', percent: '50' },
    { channel: 'whatsapp', percent: '30' },
    { channel: 'email', percent: '20' },
  ],
  lines: [
    { period: 'Q1', campaignName: 'DSF final weeks', channel: 'ads', amount: '12000' },
    { period: 'Q1', campaignName: 'Ramadan evenings', channel: 'ads', amount: '18000' },
    { period: 'Q1', campaignName: 'Ramadan evenings', channel: 'whatsapp', amount: '18000' },
    { period: 'Q1', campaignName: 'DSF final weeks', channel: 'email', amount: '12000' },
  ],
  campaigns: [
    { name: 'DSF final weeks', startsOn: '2027-01-01', endsOn: '2027-01-17', channels: ['ads', 'email'], season: 'dsf' },
    { name: 'Ramadan evenings', startsOn: '2027-02-01', endsOn: '2027-03-09', channels: ['ads', 'whatsapp'], season: 'ramadan' },
  ],
  calendar: [
    { weekOf: '2027-01-04', campaigns: ['DSF final weeks'] },
    { weekOf: '2027-01-11', campaigns: ['DSF final weeks'] },
    { weekOf: '2027-02-01', campaigns: ['Ramadan evenings'] },
    { weekOf: '2027-02-08', campaigns: ['Ramadan evenings'] },
  ],
  expectedResults: [{ metric: 'leads', low: '260', high: '330', reason: 'Last year’s ads brought about 1 lead per AED 190; Ramadan evenings lift WhatsApp replies.' }],
  seasonsUsed: ['dsf', 'ramadan'],
};
