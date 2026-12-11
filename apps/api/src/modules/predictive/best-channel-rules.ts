// M24-05: best channel per person, the pure part (WD-277).
//  - Messages: "message sent" on the timeline per channel (email, WhatsApp, SMS, push) in the last
//    180 days. Responses: clicks on that channel, and WhatsApp / SMS replies. A person's responses
//    on a channel count at most once per message (capped at the messages).
//  - A channel is rated when the company sent it at least 50 messages in the window; its company
//    rate = responses / messages.
//  - A person's rate on a channel is shrunk to the company rate: (responses + 5 × company rate) /
//    (messages + 5). Best = the highest among the rated channels they can be reached on (consent
//    and an address, or an active push subscription). With fewer than 3 messages on rated channels
//    the company's best reachable channel is used, marked as such.
//  - Holdout: rates up to 30 days ago pick each person's channel; in the 30 days after, the
//    response rate on the picked channels is compared with always using the company's best.
import { round } from './numeric.js';

export const CHANNELS = ['email', 'whatsapp', 'sms', 'push'] as const;
export type Channel = (typeof CHANNELS)[number];
export const WINDOW_DAYS = 180;
export const HOLDOUT_DAYS = 30;
export const SHRINK = 5;
export const MIN_CHANNEL_MESSAGES = 50;
export const MIN_PERSON_MESSAGES = 3;
export const MIN_JUDGED = 20;

export type Touch = { day: number; channel: Channel; kind: 'sent' | 'response' };
export type ChannelHistory = { id: string; touches: Touch[]; reachable: Channel[] };
export type ChannelParams = { rates: Partial<Record<Channel, number>>; companyBest: Channel; order: Channel[] };
export type ChannelCounts = Partial<Record<Channel, { sent: number; responses: number }>>;
export type BestChannel = { channel: Channel; basis: 'person' | 'company'; rates: Partial<Record<Channel, { sent: number; responses: number; rate: number }>> };
export type BestChannelMetrics = {
  people: number;
  channels: Partial<Record<Channel, { sent: number; responses: number; rate: number }>>;
  holdout: { cutoff: number; days: number; judged: number; rate: number; baselineRate: number; baseline: Channel };
};
export type BestChannelFit = { outcome: 'fitted'; params: ChannelParams; metrics: BestChannelMetrics } | { outcome: 'refused'; refusal: { code: string; have: number; need: number } };

/** A person's messages and responses per channel in (from, to]; responses capped at messages. */
export function countsOf(history: ChannelHistory, from: number, to: number): ChannelCounts {
  const counts: ChannelCounts = {};
  for (const touch of history.touches) {
    if (touch.day <= from || touch.day > to) continue;
    const one = (counts[touch.channel] ??= { sent: 0, responses: 0 });
    if (touch.kind === 'sent') one.sent += 1;
    else one.responses += 1;
  }
  for (const one of Object.values(counts)) one!.responses = Math.min(one!.responses, one!.sent);
  return counts;
}

function companyRates(histories: ChannelHistory[], from: number, to: number) {
  const totals: Partial<Record<Channel, { sent: number; responses: number }>> = {};
  for (const history of histories)
    for (const [channel, one] of Object.entries(countsOf(history, from, to)) as [Channel, { sent: number; responses: number }][]) {
      const total = (totals[channel] ??= { sent: 0, responses: 0 });
      total.sent += one.sent;
      total.responses += one.responses;
    }
  return totals;
}

/** The rated channels and their company rates in (from, to]; null when none has enough messages. */
export function paramsOf(histories: ChannelHistory[], from: number, to: number): { params: ChannelParams | null; totals: ReturnType<typeof companyRates> } {
  const totals = companyRates(histories, from, to);
  const rates: Partial<Record<Channel, number>> = {};
  for (const channel of CHANNELS) {
    const one = totals[channel];
    if (one && one.sent >= MIN_CHANNEL_MESSAGES) rates[channel] = one.responses / one.sent;
  }
  const order = CHANNELS.filter((channel) => rates[channel] !== undefined).sort((a, b) => rates[b]! - rates[a]! || CHANNELS.indexOf(a) - CHANNELS.indexOf(b));
  return { params: order.length ? { rates, companyBest: order[0]!, order } : null, totals };
}

/** A person's best channel from their own messages in (from, to], or null when none can reach them. */
export function bestChannelOf(params: ChannelParams, history: ChannelHistory, from: number, to: number): BestChannel | null {
  const reachable = params.order.filter((channel) => history.reachable.includes(channel));
  if (!reachable.length) return null;
  const counts = countsOf(history, from, to);
  const rates: BestChannel['rates'] = {};
  let total = 0;
  for (const channel of params.order) {
    const one = counts[channel] ?? { sent: 0, responses: 0 };
    total += one.sent;
    if (one.sent) rates[channel] = { ...one, rate: round((one.responses + SHRINK * params.rates[channel]!) / (one.sent + SHRINK), 4) };
  }
  if (total < MIN_PERSON_MESSAGES) return { channel: reachable[0]!, basis: 'company', rates };
  const shrunk = (channel: Channel) => rates[channel]?.rate ?? params.rates[channel]!;
  const best = [...reachable].sort((a, b) => shrunk(b) - shrunk(a) || params.order.indexOf(a) - params.order.indexOf(b))[0]!;
  return { channel: best, basis: 'person', rates };
}

/** Fits on the last 180 days; the holdout picks channels from the 180 days before the last 30. */
export function fitBestChannel(histories: ChannelHistory[], endDay: number): BestChannelFit {
  const { params, totals } = paramsOf(histories, endDay - WINDOW_DAYS, endDay);
  if (!params) return { outcome: 'refused', refusal: { code: 'too_few_messages', have: Math.max(0, ...Object.values(totals).map((one) => one!.sent)), need: MIN_CHANNEL_MESSAGES } };
  const cutoff = endDay - HOLDOUT_DAYS;
  const earlier = paramsOf(histories, cutoff - WINDOW_DAYS, cutoff).params;
  if (!earlier) return { outcome: 'refused', refusal: { code: 'too_few_to_check', have: 0, need: MIN_JUDGED } };
  let judged = 0;
  const model = { sent: 0, responses: 0 };
  const baseline = { sent: 0, responses: 0 };
  for (const history of histories) {
    const picked = bestChannelOf(earlier, history, cutoff - WINDOW_DAYS, cutoff);
    if (!picked) continue;
    const after = countsOf(history, cutoff, endDay);
    const onPicked = after[picked.channel];
    if (onPicked?.sent) {
      judged += 1;
      model.sent += onPicked.sent;
      model.responses += onPicked.responses;
    }
    const onBaseline = history.reachable.includes(earlier.companyBest) ? after[earlier.companyBest] : undefined;
    if (onBaseline?.sent) {
      baseline.sent += onBaseline.sent;
      baseline.responses += onBaseline.responses;
    }
  }
  if (judged < MIN_JUDGED || !baseline.sent) return { outcome: 'refused', refusal: { code: 'too_few_to_check', have: judged, need: MIN_JUDGED } };
  const channels: BestChannelMetrics['channels'] = {};
  for (const channel of CHANNELS) {
    const one = totals[channel];
    if (one) channels[channel] = { ...one, rate: round(one.sent ? one.responses / one.sent : 0, 4) };
  }
  const people = histories.filter((history) => bestChannelOf(params, history, endDay - WINDOW_DAYS, endDay) !== null).length;
  return {
    outcome: 'fitted',
    params,
    metrics: {
      people,
      channels,
      holdout: { cutoff, days: HOLDOUT_DAYS, judged, rate: round(model.responses / model.sent, 4), baselineRate: round(baseline.responses / baseline.sent, 4), baseline: earlier.companyBest },
    },
  };
}
