// M08-04: the fake provider's answer for "Suggest weights" (no imports from the AI module, so the
// provider can use it without an import cycle). Deterministic: a rule won deals match at least 25
// points more often than lost deals gets 50 % more points (at least +5); one lost deals match more
// often gets half its points.
import type { SuggestionReason } from '../ai/suggestions.service.js';
import { MAX_POINTS } from './scoring-rules.js';

export type Weight = { ruleId: string; points: number };
export type RuleStat = { ruleId: string; label: string; kind: 'fit' | 'behaviour'; points: number; wonShare: number; lostShare: number };

export function fakeScoringWeights(meta: { stats?: RuleStat[]; deals?: { won: number; lost: number } } | undefined): Record<string, unknown> {
  const stats = meta?.stats ?? [];
  const weights: Weight[] = [];
  const reasons: SuggestionReason[] = [];
  for (const stat of stats) {
    const difference = stat.wonShare - stat.lostShare;
    const params = { rule: stat.label, won: Math.round(stat.wonShare * 100), lost: Math.round(stat.lostShare * 100) };
    if (difference >= 0.25 && stat.points > 0) {
      weights.push({ ruleId: stat.ruleId, points: Math.min(MAX_POINTS, Math.max(stat.points + 5, Math.round(stat.points * 1.5))) });
      reasons.push({ code: 'won_more_often', params });
    } else if (difference <= -0.25 && stat.points > 0) {
      weights.push({ ruleId: stat.ruleId, points: Math.max(1, Math.round(stat.points / 2)) });
      reasons.push({ code: 'lost_more_often', params });
    }
  }
  const deals = (meta?.deals?.won ?? 0) + (meta?.deals?.lost ?? 0);
  return { weights, confidence: Math.min(0.9, 0.5 + deals / 40), reasons: reasons.slice(0, 5) };
}
