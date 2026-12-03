// M08-04: the scoring rules and the score itself, with a fixed clock (no database).
import { describe, expect, it } from 'vitest';
import { fakeScoringWeights } from './scoring-weights-fake.js';
import { changesBetween, computeScore, type ContactFacts, decayed, readRules, type ScoringRule, starterRules } from './scoring-rules.js';

const NOW = new Date('2027-03-01T00:00:00Z');
const daysBefore = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const facts = (over: Partial<ContactFacts> = {}): ContactFacts => ({ country: 'AE', city: 'Dubai', language: 'ar', companyName: null, source: 'form', email: 'sara@desertbloom.example', tags: ['vip'], custom: { job_title: 'Store Manager' }, ...over });

const RULES: ScoringRule[] = [
  { id: 'uae', kind: 'fit', label: 'In the UAE', field: 'country', operator: 'equals', value: 'AE', points: 10 },
  { id: 'manager', kind: 'fit', label: '', field: 'custom:job_title', operator: 'contains', value: 'manager', points: 5 },
  { id: 'gmail', kind: 'fit', label: '', field: 'email_domain', operator: 'in', value: ['gmail.example'], points: -5 },
  { id: 'form', kind: 'behaviour', label: 'Form', event: 'form_submitted', points: 20, cap: 30, windowDays: 90, decay: { kind: 'half_life', days: 30 } },
  { id: 'open', kind: 'behaviour', label: '', event: 'email_opened', points: 4, cap: 100, windowDays: 90, decay: { kind: 'step', lose: 1, everyDays: 10 } },
];

describe('Lead scoring rules (M08-04)', () => {
  it('fit rules: equals, contains on a custom field, in, is_set, not_equals (case does not matter)', () => {
    const result = computeScore(RULES, facts(), [], NOW);
    expect(result).toEqual({ score: 15, parts: { uae: 10, manager: 5 } });
    expect(computeScore(RULES, facts({ email: 'x@Gmail.Example', country: 'IN' }), [], NOW).parts).toEqual({ manager: 5, gmail: -5 });
    expect(computeScore([{ id: 'co', kind: 'fit', label: '', field: 'company_name', operator: 'is_set', value: null, points: 5 }], facts({ companyName: 'Bloom LLC' }), [], NOW).score).toBe(5);
    expect(computeScore([{ id: 'not', kind: 'fit', label: '', field: 'city', operator: 'not_equals', value: 'dubai', points: 5 }], facts(), [], NOW).score).toBe(0);
    expect(computeScore([{ id: 'tag', kind: 'fit', label: '', field: 'tags', operator: 'equals', value: 'VIP', points: 7 }], facts(), [], NOW).score).toBe(7);
  });

  it('behaviour rules: points per event, less with age (half-life, step), capped, only inside the window, never in the future', () => {
    expect(decayed(20, 30, { kind: 'half_life', days: 30 })).toBe(10);
    expect(decayed(4, 25, { kind: 'step', lose: 1, everyDays: 10 })).toBe(2);
    expect(decayed(4, 100, { kind: 'step', lose: 1, everyDays: 10 })).toBe(0);
    expect(decayed(-6, 100, { kind: 'step', lose: 1, everyDays: 10 })).toBe(0);
    const events = [
      { type: 'form_submitted' as const, at: daysBefore(0) },
      { type: 'form_submitted' as const, at: daysBefore(30) },
      { type: 'form_submitted' as const, at: daysBefore(100) }, // outside the 90-day window
      { type: 'form_submitted' as const, at: new Date(NOW.getTime() + 86_400_000) }, // after "now": not yet
      { type: 'email_opened' as const, at: daysBefore(25) },
    ];
    const result = computeScore(RULES, facts({ country: null, custom: {} }), events, NOW);
    // Form: 20 + 10 = 30 (cap 30); open: 4 − 2 = 2.
    expect(result.parts).toEqual({ form: 30, open: 2 });
    expect(result.score).toBe(32);
    // A month later the same events are worth less: the score decays on its own.
    const later = computeScore(RULES, facts({ country: null, custom: {} }), events, new Date(NOW.getTime() + 30 * 86_400_000));
    // Form: 10 (60 days) + 5 (90 days)… the 100-day one is out, the "tomorrow" one now counts (29 days: 10.2) → 25; the open is worth 0.
    expect(later.parts).toEqual({ form: 25 });
    expect(later.score).toBe(25);
  });

  it('the score never goes below zero; changes name the rules that moved it', () => {
    const negative: ScoringRule[] = [{ id: 'gmail', kind: 'fit', label: 'Free email', field: 'email_domain', operator: 'equals', value: 'gmail.example', points: -20 }];
    expect(computeScore(negative, facts({ email: 'a@gmail.example' }), [], NOW).score).toBe(0);
    expect(changesBetween(RULES, { uae: 10, form: 20 }, { uae: 10, form: 12, open: 4 })).toEqual([
      { ruleId: 'form', label: 'Form', before: 20, after: 12 },
      { ruleId: 'open', label: 'email_opened', before: 0, after: 4 },
    ]);
  });

  it('reads rules, refusing every problem at once', () => {
    const { problems } = readRules([
      { id: 'a', kind: 'fit', field: 'shoe_size', operator: 'equals', value: '9', points: 5 },
      { id: 'a', kind: 'behaviour', event: 'tweeted', points: 0, cap: 5000, decay: { kind: 'half_life', days: 0 } },
      { id: 'B!', kind: 'fit', field: 'country', operator: 'in', value: [], points: 500 },
    ]);
    expect(problems.map((problem) => `${problem.field}:${problem.code}`)).toEqual(
      expect.arrayContaining(['rules.0.field:invalid_choice', 'rules.1.id:field_invalid', 'rules.1.event:invalid_choice', 'rules.1.points:scoring_points_invalid', 'rules.1.cap:field_invalid', 'rules.1.decay.days:field_invalid', 'rules.2.id:field_invalid', 'rules.2.value:field_required', 'rules.2.points:scoring_points_invalid']),
    );
    expect(readRules(starterRules('IN')).problems).toEqual([]);
    expect(readRules(RULES).problems).toEqual([]);
  });

  it('the fake Lead agent raises rules won deals match more often and lowers ones lost deals match more often', () => {
    const answer = fakeScoringWeights({
      stats: [
        { ruleId: 'co', label: 'Has a company', kind: 'fit', points: 5, wonShare: 1, lostShare: 0 },
        { ruleId: 'open', label: 'Opened', kind: 'behaviour', points: 4, wonShare: 0, lostShare: 0.5 },
        { ruleId: 'same', label: 'Same', kind: 'fit', points: 10, wonShare: 0.5, lostShare: 0.5 },
      ],
      deals: { won: 2, lost: 2 },
    }) as { weights: unknown; confidence: number; reasons: { code: string }[] };
    expect(answer.weights).toEqual([
      { ruleId: 'co', points: 10 },
      { ruleId: 'open', points: 2 },
    ]);
    expect(answer.reasons.map((reason) => reason.code)).toEqual(['won_more_often', 'lost_more_often']);
    expect(answer.confidence).toBeCloseTo(0.6);
  });
});
