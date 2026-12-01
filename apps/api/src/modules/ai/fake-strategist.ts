// M03-05: the fake provider's Strategist agent (no real model): planning.history, then
// countryPacks.seasons for the period, then a draft built from the request (seasons of the period as
// campaigns, an always-on campaign, amounts in whole units with the last line taking the remainder
// so the lines add up EXACTLY), then the final answer in the person's language. Notes containing
// "test recovery" first send a wrong draft (number amounts, sums off) and correct it only when the
// feedback names the problem — the recovery path is tested without a real model.
import type { ProviderRequest } from './providers.js';

type Lang = 'en' | 'ar' | 'hi';
type Season = { id: string; name: string; startsOn: string; endsOn: string };

const UNIT = 10_000n;
const DAY = 86_400_000;
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const monday = (date: string) => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return shift(date, -((day + 6) % 7));
};
const toUnits = (amount: string) => {
  const [whole = '0', fraction = ''] = amount.split('.');
  return BigInt(whole) * UNIT + BigInt(fraction.padEnd(4, '0').slice(0, 4));
};
const fromUnits = (units: bigint) => {
  const whole = units / UNIT;
  const fraction = (units % UNIT).toString().padStart(4, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : `${whole}`;
};

const MIX: [string, bigint][] = [
  ['ads', 45n],
  ['whatsapp', 25n],
  ['email', 15n],
  ['social', 15n],
];

const WORDS = {
  en: {
    name: (goal: string) => `AI draft: ${goal}`,
    campaign: (season: string) => `${season} push`,
    always: 'Always-on lead generation',
    explanation: 'Most of the budget goes to ads and WhatsApp, which brought the most leads before. Campaigns are timed around the seasons in the period, with an always-on campaign in between.',
    reasons: ['Past plans: ads and WhatsApp gave the lowest cost per lead.', 'Campaigns start two weeks before each season.', 'Expected results are a range around the goal, not a promise.'],
    result: 'Based on past cost per lead and the seasons in the period.',
  },
  ar: {
    name: (goal: string) => `مسودة الخطة: ${goal}`,
    campaign: (season: string) => `حملة ${season}`,
    always: 'حملة دائمة لجذب العملاء المحتملين',
    explanation: 'يذهب معظم الميزانية إلى الإعلانات وواتساب لأنها جلبت أكبر عدد من العملاء المحتملين سابقًا. الحملات موقّتة حول المواسم في الفترة، مع حملة دائمة بينها.',
    reasons: ['الخطط السابقة: الإعلانات وواتساب كانت الأقل تكلفة لكل عميل محتمل.', 'تبدأ الحملات قبل كل موسم بأسبوعين.', 'النتائج المتوقعة نطاق حول الهدف وليست وعدًا.'],
    result: 'بناءً على تكلفة العميل المحتمل السابقة والمواسم في الفترة.',
  },
  hi: {
    name: (goal: string) => `AI ड्राफ़्ट प्लान: ${goal}`,
    campaign: (season: string) => `${season} अभियान`,
    always: 'हमेशा चलने वाला लीड अभियान',
    explanation: 'ज़्यादातर बजट विज्ञापनों और व्हाट्सऐप को जाता है, जिनसे पहले सबसे ज़्यादा लीड मिलीं। अभियान अवधि के त्योहारों और सीज़न के हिसाब से रखे गए हैं, बीच में एक हमेशा चलने वाला अभियान है।',
    reasons: ['पिछले प्लान: विज्ञापन और व्हाट्सऐप से प्रति लीड लागत सबसे कम रही।', 'हर सीज़न से दो हफ़्ते पहले अभियान शुरू होते हैं।', 'अनुमानित नतीजे लक्ष्य के आसपास की सीमा हैं, वादा नहीं।'],
    result: 'पिछली प्रति लीड लागत और अवधि के सीज़न के आधार पर।',
  },
} as const;

function seasonsFrom(request: ProviderRequest): Season[] {
  for (const message of request.messages) {
    if (!message.content.startsWith('Result of countryPacks.seasons')) continue;
    const body = /<data[^>]*>\n([\s\S]*)\n<\/data>/.exec(message.content)?.[1];
    if (!body) continue;
    try {
      const parsed = JSON.parse(body.replace(/&lt;/g, '<')) as { seasons?: Season[] };
      return parsed.seasons ?? [];
    } catch {
      return [];
    }
  }
  return [];
}

/** The draft the fake Strategist proposes for the request in the first message. */
export function fakePlanDraft(text: string, language: Lang, seasons: Season[]) {
  const budget = /budget "([\d.]+)"/.exec(text)?.[1] ?? '0';
  const [, startsOn = '', endsOn = ''] = /Period: (\S+) to (\S+)/.exec(text) ?? [];
  const quarters = [...text.matchAll(/(Q[1-4]|P1) \((\S+) to (\S+)\)/g)].map((match) => ({ label: match[1]!, startsOn: match[2]!, endsOn: match[3]! }));
  const goalLine = /Goal: (.*)/.exec(text)?.[1] ?? '';
  const metric = goalLine.split(' ').at(-1) ?? 'leads';
  const target = /([\d.]+)/.exec(goalLine)?.[1] ?? '0';
  const words = WORDS[language];
  const unique = [...new Map(seasons.map((season) => [season.id, season])).values()].slice(0, 3);
  const campaigns = unique.map((season) => {
    const start = shift(season.startsOn, -14) < startsOn ? startsOn : shift(season.startsOn, -14);
    const seasonEnd = season.endsOn > endsOn ? endsOn : season.endsOn < start ? start : season.endsOn;
    // At least 3 days (planning.draft refuses shorter campaigns), inside the plan period.
    const end = seasonEnd < shift(start, 2) ? (shift(start, 2) > endsOn ? endsOn : shift(start, 2)) : seasonEnd;
    return { name: words.campaign(season.name).slice(0, 120), startsOn: start, endsOn: end, channels: ['ads', 'whatsapp', 'email'], season: season.id };
  });
  campaigns.push({ name: words.always, startsOn, endsOn, channels: ['ads', 'social'], season: null as unknown as string });
  const total = toUnits(budget);
  const lines: { period: string; campaignName: string; channel: string; amount: string }[] = [];
  let allocated = 0n;
  const count = BigInt(Math.max(1, quarters.length));
  for (const quarter of quarters) {
    const campaign = campaigns.find((item) => item.season && item.startsOn <= quarter.endsOn && item.endsOn >= quarter.startsOn) ?? campaigns.at(-1)!;
    for (const [channel, percent] of MIX) {
      const amount = ((total * percent) / (100n * count) / UNIT) * UNIT;
      lines.push({ period: quarter.label, campaignName: channel === 'social' ? words.always : campaign.name, channel, amount: fromUnits(amount) });
      allocated += amount;
    }
  }
  if (lines.length) {
    const last = lines.find((line) => line.channel === 'ads')!;
    last.amount = fromUnits(toUnits(last.amount) + total - allocated);
  }
  const calendar: { weekOf: string; campaigns: string[] }[] = [];
  for (const campaign of campaigns) {
    for (let week = monday(campaign.startsOn), n = 0; week <= campaign.endsOn && n < 4; week = shift(week, 7), n += 1) calendar.push({ weekOf: week, campaigns: [campaign.name] });
  }
  const scale = (percent: bigint) => {
    const value = (toUnits(target) * percent) / 100n;
    return metric === 'revenue' ? fromUnits(value) : fromUnits((value / UNIT) * UNIT);
  };
  return {
    name: words.name(`${target} ${metric}`).slice(0, 120),
    budget,
    startsOn,
    endsOn,
    channelMix: MIX.map(([channel, percent]) => ({ channel, percent: String(percent) })),
    lines,
    campaigns: campaigns.map((campaign) => ({ ...campaign, season: campaign.season ?? null })),
    calendar: calendar.slice(0, 60),
    expectedResults: [{ metric, low: scale(85n), high: scale(110n), reason: words.result }],
    seasonsUsed: unique.map((season) => season.id),
  };
}

export function fakeStrategistStep(request: ProviderRequest, step: number, language: Lang): Record<string, unknown> {
  const text = request.messages[0]?.content ?? '';
  const [, startsOn = '', endsOn = ''] = /Period: (\S+) to (\S+)/.exec(text) ?? [];
  if (step === 1) return { action: 'tool', tool: 'planning.history', input: {} };
  if (step === 2) return { action: 'tool', tool: 'countryPacks.seasons', input: { startsOn, endsOn } };
  const draft = fakePlanDraft(text, language, seasonsFrom(request));
  const recover = /test recovery/i.test(text);
  if (step === 3 || (recover && step === 4)) {
    if (recover && step === 3) {
      // A wrong draft: amounts as numbers and one line short.
      const wrong = { ...draft, lines: draft.lines.slice(1).map((line) => ({ ...line, amount: Number(line.amount) })) };
      return { action: 'tool', tool: 'planning.draft', input: wrong };
    }
    if (recover && step === 4) {
      const last = request.messages.at(-1)?.content ?? '';
      return { action: 'tool', tool: 'planning.draft', input: last.includes('as a string') ? draft : { ...draft, lines: [] } };
    }
    return { action: 'tool', tool: 'planning.draft', input: draft };
  }
  const words = WORDS[language];
  return { action: 'final', answer: { draft, explanation: words.explanation, confidence: 0.78, reasons: [...words.reasons] } };
}
