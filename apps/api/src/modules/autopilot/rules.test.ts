// M17-01, M17-02, M17-03: the pure rules — the weekly plan's catalogue and the agent's answer,
// send-time planning (own hour, audience fallback, control group, quiet hours, lift), and the
// score model (training, reasons, starter model, drift).
import { describe, expect, it } from 'vitest';
import { catalogue, type PlanFacts, readEdit, readPlanAnswer, weekOfDate } from './autopilot-rules.js';
import { auc, driftOf, type Example, FEATURES_OF, type FeatureValues, scoreOf, starterModel, train } from './predict-rules.js';
import { bestHour, emptyHours, inControl, liftPoints, nextLocalHour, planOne, rateText, respectQuietHours } from './send-time-rules.js';

const facts = (over: Partial<PlanFacts> = {}): PlanFacts => ({ contacts: 100, emailMarketable: 80, churnHigh: 0, conversionHigh: 0, churnSegment: null, conversionSegment: null, inactiveCustomers: 0, detractors30: 0, sendsWithoutSto30: 0, upcoming: [], today: '2026-12-07', ...over });

describe('the weekly plan catalogue (M17-01)', () => {
  it('builds actions from the figures only, and always offers at least one campaign draft', () => {
    expect(catalogue(facts()).map((c) => c.action)).toEqual(['newsletter']);
    const many = catalogue(facts({ churnHigh: 4, conversionHigh: 2, inactiveCustomers: 9, detractors30: 3, sendsWithoutSto30: 2, upcoming: [{ id: 'eid', name: 'Eid', start: '2026-12-20', days: 13 }] }));
    expect(many.map((c) => c.action)).toEqual(['churn_segment', 'churn_winback', 'hot_leads_segment', 'season_campaign', 'inactive_segment', 'detractor_calls', 'use_send_time']);
    // A campaign is a draft with no budget field at all: approving can never spend.
    for (const c of many.filter((one) => one.kind === 'campaign')) expect(c.detail).not.toHaveProperty('budget');
    // An existing score segment is not proposed again.
    expect(catalogue(facts({ churnHigh: 4, churnSegment: 'x' })).map((c) => c.action)).toEqual(['churn_winback']);
    // CW-3: the win-back draft carries the rules of its audience (linked by rules, never by name alone).
    expect(many.find((c) => c.action === 'churn_winback')!.detail.segmentRules).toEqual(many.find((c) => c.action === 'churn_segment')!.detail.rules);
  });

  it('keeps only catalogue actions from the agent, at most N, no duplicates', () => {
    const candidates = catalogue(facts({ churnHigh: 4, detractors30: 1 }));
    const answer = readPlanAnswer({ summary: 'ok', items: [{ action: 'send_everyone_now', title: 'x' }, { action: 'churn_winback', title: 'Win back' }, { action: 'churn_winback' }, { action: 'detractor_calls', confidence: 7 }, { action: 'churn_segment' }], confidence: 0.7 }, candidates, 2);
    expect(answer!.picks.map((p) => p.action)).toEqual(['churn_winback', 'detractor_calls']);
    expect(answer!.picks[1]!.confidence).toBe(0.6);
    expect(readPlanAnswer({ items: [] }, candidates, 3)).toBeNull();
  });

  it('checks edits per kind and the week runs Monday to Sunday', () => {
    const problems: { field: string; code: string }[] = [];
    const edit = readEdit('campaign', { name: 'A', channels: ['email'] }, { name: ' B ', channels: ['email', 'fax'], startsOn: '2026-12-10', endsOn: '2026-12-01' }, problems as never);
    expect(edit.detail.name).toBe('B');
    expect(problems.map((p) => p.field)).toEqual(['channels', 'endsOn']);
    expect(weekOfDate('2026-12-05')).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    expect(weekOfDate('2026-11-30')).toEqual({ start: '2026-11-30', end: '2026-12-06' });
  });
});

describe('send-time planning (M17-02)', () => {
  const at = new Date('2026-12-10T04:30:00Z'); // 10:00 in India
  const hours = (pairs: Record<number, number>) => Object.assign(emptyHours(), pairs) as number[];
  const india = { start: '10:00', end: '21:00', timeZone: 'Asia/Kolkata' };

  it('own best hour, else the audience best hour, else the chosen time', () => {
    const audience = { hours: hours({ 19: 12 }), samples: 12 };
    const own = planOne({ sendId: 's', contactId: 'own', at, profile: { hours: hours({ 18: 3 }), samples: 3 }, audience, controlPercent: 0, windows: [], timeZone: 'Asia/Kolkata' });
    expect(own).toMatchObject({ group: 'contact', moved: false });
    expect(own.due.toISOString()).toBe('2026-12-10T12:30:00.000Z'); // 18:00 IST
    const fallback = planOne({ sendId: 's', contactId: 'new', at, profile: undefined, audience, controlPercent: 0, windows: [], timeZone: 'Asia/Kolkata' });
    expect(fallback.group).toBe('segment');
    expect(fallback.due.toISOString()).toBe('2026-12-10T13:30:00.000Z');
    const none = planOne({ sendId: 's', contactId: 'new', at, profile: undefined, audience: { hours: hours({ 19: 2 }), samples: 2 }, controlPercent: 0, windows: [], timeZone: 'Asia/Kolkata' });
    expect(none).toMatchObject({ group: 'default', due: at });
  });

  it('an hour earlier in the day than the chosen time goes the next day (within 24 hours)', () => {
    expect(nextLocalHour(at, 8, 'Asia/Kolkata').toISOString()).toBe('2026-12-11T02:30:00.000Z');
    expect(nextLocalHour(at, 10, 'Asia/Kolkata').toISOString()).toBe(at.toISOString());
  });

  it('quiet hours from the pack always win', () => {
    const late = planOne({ sendId: 's', contactId: 'x', at, profile: { hours: hours({ 23: 5 }), samples: 5 }, audience: { hours: emptyHours(), samples: 0 }, controlPercent: 0, windows: [india], timeZone: 'Asia/Kolkata' });
    expect(late.group).toBe('contact');
    expect(late.moved).toBe(true);
    expect(late.due.toISOString()).toBe('2026-12-11T04:30:00.000Z'); // 10:00 IST the next day
    expect(respectQuietHours(at, null)).toEqual({ at, moved: false });
  });

  it('CW-5: with several windows the time sits inside all of them (the strictest wins)', () => {
    const policy = { start: '11:00', end: '20:00', timeZone: 'Asia/Kolkata' };
    // 10:00 IST is open for the law (10–21) but not for the policy (11–20): moved to 11:00 IST.
    expect(respectQuietHours(at, [india, policy]).at.toISOString()).toBe('2026-12-10T05:30:00.000Z');
    expect(respectQuietHours(at, [policy, india]).at.toISOString()).toBe('2026-12-10T05:30:00.000Z');
    // 20:30 IST: open for the law, closed for the policy → 11:00 IST the next day.
    const evening = new Date('2026-12-10T15:00:00Z');
    expect(respectQuietHours(evening, [india, policy])).toEqual({ at: new Date('2026-12-11T05:30:00.000Z'), moved: true });
    expect(respectQuietHours(evening, [india])).toEqual({ at: evening, moved: false });
  });

  it('the control group is stable per send and person and about the chosen share', () => {
    expect(inControl('send-1', 'c-1', 30)).toBe(inControl('send-1', 'c-1', 30));
    const share = Array.from({ length: 2000 }, (_, i) => inControl('send-1', `c-${i}`, 10)).filter(Boolean).length;
    expect(share).toBeGreaterThan(140);
    expect(share).toBeLessThan(260);
    expect(inControl('send-1', 'c-1', 0)).toBe(false);
  });

  it('rates and lift in points with one decimal, only with big enough groups', () => {
    expect(bestHour(hours({ 3: 2, 9: 2 }))).toBe(3);
    expect(bestHour(emptyHours())).toBeNull();
    expect(rateText(1, 3)).toBe('33.3');
    expect(rateText(0, 0)).toBeNull();
    expect(liftPoints({ sent: 100, opened: 30 }, { sent: 40, opened: 8 })).toBe('10.0');
    expect(liftPoints({ sent: 100, opened: 10 }, { sent: 40, opened: 8 })).toBe('-10.0');
    expect(liftPoints({ sent: 100, opened: 30 }, { sent: 10, opened: 1 })).toBeNull();
  });
});

describe('scores (M17-03)', () => {
  const zero = (): FeatureValues => ({ recencyDays: 0, emailOpens90: 0, clicks90: 0, visits30: 0, forms90: 0, replies90: 0, purchases365: 0, daysSincePurchase: 0, eventsAttended365: 0, detractor: 0, promoter: 0 });
  // Churners: long since the last purchase, no engagement. Stayers: recent purchases, opens.
  const churnExamples = (n: number): Example[] =>
    Array.from({ length: n }, (_, i) => {
      const churned = i % 2 === 0;
      return { id: `c${i}`, label: churned ? 1 : 0, values: { ...zero(), daysSincePurchase: churned ? 300 + (i % 7) * 20 : 20 + (i % 5) * 5, purchases365: churned ? 1 : 3 + (i % 3), emailOpens90: churned ? i % 2 : 4 + (i % 4), recencyDays: churned ? 200 : 10 } };
    });

  it('trains on the company’s outcomes, with a holdout check, and explains each score', () => {
    const model = train('churn', churnExamples(60));
    expect(model.method).toBe('trained');
    expect(model.metrics).toMatchObject({ examples: 60, positives: 30, negatives: 30, aucOn: 'holdout' });
    expect(Number(model.metrics.auc)).toBeGreaterThan(0.9);
    // Only behaviour features: nothing about who the person is.
    expect(model.params.features).toEqual([...FEATURES_OF.churn]);
    for (const banned of ['country', 'city', 'language', 'gender', 'age', 'tags']) expect(model.params.features).not.toContain(banned);
    const risky = scoreOf(model.params, { ...zero(), daysSincePurchase: 400, purchases365: 1, recencyDays: 250 });
    expect(risky.band).toBe('high');
    expect(risky.reasons.length).toBeGreaterThan(0);
    expect(risky.reasons.length).toBeLessThanOrEqual(3);
    expect(risky.reasons.some((r) => r.feature === 'daysSincePurchase' && r.direction === 'up')).toBe(true);
    const loyal = scoreOf(model.params, { ...zero(), daysSincePurchase: 10, purchases365: 5, emailOpens90: 6, recencyDays: 2 });
    expect(loyal.band).toBe('low');
    // Same data, same model.
    expect(train('churn', churnExamples(60)).params.weights).toEqual(model.params.weights);
  });

  it('too few outcomes: the starter model, said so', () => {
    const model = train('conversion', churnExamples(10));
    expect(model.method).toBe('starter');
    expect(model.params.weights).toEqual(starterModel('conversion').weights);
    expect(scoreOf(model.params, { ...zero(), clicks90: 5, forms90: 2, visits30: 4 }).score).toBeGreaterThan(scoreOf(model.params, { ...zero(), recencyDays: 300 }).score);
  });

  it('drift: the same people show none, very different people show high', () => {
    const examples = churnExamples(60);
    const model = train('churn', examples);
    expect(driftOf(model.params, examples.map((e) => e.values)).level).toBe('none');
    const shifted = driftOf(model.params, examples.map(() => ({ ...zero(), daysSincePurchase: 700, recencyDays: 365, purchases365: 0 })));
    expect(shifted.level).toBe('high');
    expect(shifted.worst).not.toBeNull();
    expect(driftOf(starterModel('churn'), []).level).toBe('unknown');
    expect(auc([{ p: 0.9, label: 1 }, { p: 0.1, label: 0 }])).toBe(1);
  });
});
