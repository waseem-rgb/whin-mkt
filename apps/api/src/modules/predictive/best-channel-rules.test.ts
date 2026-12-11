// M24-05: per-channel response rates shrunk to the company's, the best reachable channel (or the
// company's best when a person has too few messages), the 30-day holdout and the refusals.
import { describe, expect, it } from 'vitest';
import { bestChannelOf, type Channel, type ChannelHistory, countsOf, fitBestChannel, paramsOf, type Touch } from './best-channel-rules.js';
import { random } from './simulate.js';

const END = 20_000;

/** People who each answer one channel far more than the others; messages spread over 200 days. */
function people(count: number, seed: number): ChannelHistory[] {
  const rand = random(seed);
  const channels: Channel[] = ['email', 'whatsapp', 'sms'];
  return Array.from({ length: count }, (_, i) => {
    const favourite = channels[i % 3]!;
    const touches: Touch[] = [];
    for (const channel of channels) {
      const rate = channel === favourite ? 0.6 : 0.05;
      for (let n = 0; n < 8; n += 1) {
        const day = END - Math.floor(rand() * 200);
        touches.push({ day, channel, kind: 'sent' });
        if (rand() < rate) touches.push({ day, channel, kind: 'response' });
      }
    }
    return { id: `p${i}`, touches, reachable: channels };
  });
}

describe('Best channel (M24-05)', () => {
  it('counts per channel in a window, responses capped at messages', () => {
    const history: ChannelHistory = { id: 'a', reachable: ['email'], touches: [{ day: END - 1, channel: 'email', kind: 'sent' }, { day: END - 1, channel: 'email', kind: 'response' }, { day: END - 1, channel: 'email', kind: 'response' }, { day: END - 300, channel: 'sms', kind: 'sent' }] };
    expect(countsOf(history, END - 180, END)).toEqual({ email: { sent: 1, responses: 1 } });
  });

  it('a person’s own rates pick their channel; too few messages or no reach falls back to the company', () => {
    const histories = people(150, 2);
    const { params } = paramsOf(histories, END - 180, END);
    expect(params!.order).toHaveLength(3);
    const fan: ChannelHistory = { id: 'x', reachable: ['email', 'whatsapp', 'sms'], touches: [0, 1, 2, 3].flatMap((n) => [{ day: END - n, channel: 'sms' as const, kind: 'sent' as const }, { day: END - n, channel: 'sms' as const, kind: 'response' as const }, { day: END - n, channel: 'email' as const, kind: 'sent' as const }]) };
    const best = bestChannelOf(params!, fan, END - 180, END)!;
    expect(best).toMatchObject({ channel: 'sms', basis: 'person' });
    // Shrunk: 4 of 4 is pulled towards the company rate.
    expect(best.rates.sms!.rate).toBeLessThan(1);
    expect(best.rates.sms!.rate).toBeGreaterThan(params!.rates.sms!);
    const quiet: ChannelHistory = { id: 'q', reachable: ['sms', 'email'], touches: [{ day: END - 3, channel: 'sms', kind: 'sent' }] };
    expect(bestChannelOf(params!, quiet, END - 180, END)).toMatchObject({ basis: 'company', channel: params!.order.find((one) => ['sms', 'email'].includes(one)) });
    // Answers SMS most but cannot be reached on it: the best reachable one.
    expect(bestChannelOf(params!, { ...fan, reachable: ['email'] }, END - 180, END)?.channel).toBe('email');
    expect(bestChannelOf(params!, { ...fan, reachable: ['push'] }, END - 180, END)).toBeNull();
  });

  it('on the holdout the picked channels answer more than always using the company’s best', () => {
    const fit = fitBestChannel(people(300, 4), END);
    expect(fit.outcome).toBe('fitted');
    if (fit.outcome !== 'fitted') return;
    expect(fit.metrics.holdout.judged).toBeGreaterThanOrEqual(20);
    expect(fit.metrics.holdout.rate).toBeGreaterThan(fit.metrics.holdout.baselineRate * 2);
    expect(fit.metrics.people).toBe(300);
    expect(Object.keys(fit.metrics.channels).sort()).toEqual(['email', 'sms', 'whatsapp']);
  });

  it('refuses with too few messages, or too few to check', () => {
    expect(fitBestChannel(people(3, 1), END)).toEqual({ outcome: 'refused', refusal: { code: 'too_few_messages', have: expect.any(Number), need: 50 } });
    // Enough messages, but all of them more than 30 days ago: nothing to check on.
    const old = people(150, 5).map((history) => ({ ...history, touches: history.touches.map((touch) => ({ ...touch, day: Math.min(touch.day, END - 31) })) }));
    expect(fitBestChannel(old, END)).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_to_check', need: 20 } });
  });
});
