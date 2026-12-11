import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { MIN_CLASS_EXAMPLES } from '../autopilot/predict-rules.js';
import type { CompanyContext } from '../identity/session-context.js';
import { ForecastService } from './forecast.service.js';
import { MIN_MONTHS, HOLDOUT_MONTHS } from './forecast-rules.js';
import { PredictiveService } from './predictive.service.js';

/** One row of the Accuracy tab: a model's holdout figure next to its baseline, or why it refused. */
export type AccuracyRow = {
  model: 'conversion' | 'churn' | 'clv' | 'next_purchase' | 'affinity' | 'discount' | 'best_channel' | 'forecast' | 'lookalike';
  name: string | null;
  outcome: 'fitted' | 'refused' | 'none';
  measure: 'auc' | 'mae' | 'hit_rate' | 'error_pct' | 'lift';
  value: number | null;
  baseline: number | null;
  baselineKind: 'chance' | 'past_rate' | 'typical_gap' | 'best_sellers' | 'company_best' | 'naive' | null;
  checkedOn: 'holdout' | 'training' | null;
  data: { label: 'outcomes' | 'customers' | 'judged' | 'months' | 'held_out'; n: number } | null;
  fittedAt: string | null;
  refusal: { code: string; have: number; need: number } | null;
};

const LOOKALIKES_SHOWN = 10;

@Injectable()
export class AccuracyService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(PredictiveService) private readonly predictive: PredictiveService,
    @Inject(ForecastService) private readonly forecast: ForecastService,
  ) {}

  /** GET /v1/predictions/accuracy (scores:view): every model, never a number it did not measure. */
  async list(company: CompanyContext, now = new Date()): Promise<{ items: AccuracyRow[] }> {
    const items: AccuracyRow[] = [];
    await this.database.inTenant(company.tenantId, async (client) => {
      // M17 conversion and churn scores (AUC against chance, 0.5).
      const scores = (
        await client.query<{ kind: 'conversion' | 'churn'; method: string; metrics: { examples: number; positives: number; negatives: number; auc: string | null; aucOn: 'holdout' | 'training' | null }; trained_at: Date }>(
          `SELECT kind, method, metrics, trained_at FROM predict.models WHERE status = 'active' AND kind IN ('conversion', 'churn')`,
        )
      ).rows;
      for (const kind of ['conversion', 'churn'] as const) {
        const row = scores.find((one) => one.kind === kind);
        if (!row) {
          items.push(none(kind, 'auc'));
          continue;
        }
        const data = { label: 'outcomes' as const, n: row.metrics.examples };
        if (row.method === 'starter' || row.metrics.auc === null) {
          items.push({ ...none(kind, 'auc'), outcome: 'refused', data, fittedAt: row.trained_at.toISOString(), refusal: { code: 'too_few_outcomes', have: Math.min(row.metrics.positives, row.metrics.negatives), need: MIN_CLASS_EXAMPLES } });
        } else {
          items.push({ model: kind, name: null, outcome: 'fitted', measure: 'auc', value: Number(row.metrics.auc), baseline: 0.5, baselineKind: 'chance', checkedOn: row.metrics.aucOn, data, fittedAt: row.trained_at.toISOString(), refusal: null });
        }
      }

      // M24 value models.
      const models = await this.predictive.activeModels(client);
      const value = (kind: 'clv' | 'next_purchase' | 'affinity' | 'discount' | 'best_channel', measure: AccuracyRow['measure'], read: (holdout: Record<string, number>) => Pick<AccuracyRow, 'value' | 'baseline' | 'baselineKind' | 'data'>) => {
        const model = models.get(kind as never);
        if (!model) return items.push(none(kind, measure));
        const fittedAt = model.trained_at.toISOString();
        if (model.outcome === 'refused' || !model.metrics) {
          const refusal = (model.refusal ?? {}) as { code?: string; have?: number; need?: number };
          return items.push({ ...none(kind, measure), outcome: 'refused', fittedAt, refusal: { code: refusal.code ?? 'model_did_not_fit', have: refusal.have ?? 0, need: refusal.need ?? 0 } });
        }
        return items.push({ model: kind, name: null, outcome: 'fitted', measure, checkedOn: 'holdout', fittedAt, refusal: null, ...read((model.metrics as { holdout: Record<string, number> }).holdout) });
      };
      value('clv', 'mae', (h) => ({ value: h.mae!, baseline: h.baselineMae!, baselineKind: 'past_rate', data: { label: 'customers', n: h.customers! } }));
      value('next_purchase', 'hit_rate', (h) => ({ value: h.hitRate!, baseline: h.baselineHitRate!, baselineKind: 'typical_gap', data: { label: 'judged', n: h.judged! } }));
      value('affinity', 'hit_rate', (h) => ({ value: h.hitRate!, baseline: h.baselineHitRate!, baselineKind: 'best_sellers', data: { label: 'judged', n: h.judged! } }));
      value('discount', 'auc', (h) => ({ value: h.auc ?? null, baseline: h.auc == null ? null : 0.5, baselineKind: 'chance', data: { label: 'judged', n: h.judged! } }));
      value('best_channel', 'hit_rate', (h) => ({ value: h.rate!, baseline: h.baselineRate!, baselineKind: 'company_best', data: { label: 'judged', n: h.judged! } }));

      // Lookalikes: each one checked itself on a held-out quarter of its seed (lift over chance).
      const lookalikes = (
        await client.query<{ name: string; metrics: { heldOut: number; recall: number; chance: number; lift: number | null }; refreshed_at: Date }>(
          `SELECT s.name, l.metrics, l.refreshed_at FROM predict.lookalikes l JOIN segments.segments s ON s.id = l.list_id WHERE s.status = 'active' ORDER BY l.refreshed_at DESC LIMIT ${LOOKALIKES_SHOWN}`,
        )
      ).rows;
      if (lookalikes.length === 0) items.push(none('lookalike', 'lift'));
      for (const one of lookalikes) {
        items.push({ model: 'lookalike', name: one.name, outcome: 'fitted', measure: 'lift', value: one.metrics.lift, baseline: one.metrics.lift === null ? null : 1, baselineKind: 'chance', checkedOn: 'holdout', data: { label: 'held_out', n: one.metrics.heldOut }, fittedAt: one.refreshed_at.toISOString(), refusal: null });
      }
    });

    // Revenue forecast: error on the last months held out, against "same as last month".
    const forecast = await this.forecast.revenue(company, now);
    if (forecast.outcome === 'refused') {
      items.push({ ...none('forecast', 'error_pct'), outcome: 'refused', fittedAt: forecast.computedAt, refusal: forecast.refusal });
    } else if (!forecast.holdout) {
      items.push({ ...none('forecast', 'error_pct'), outcome: 'refused', fittedAt: forecast.computedAt, refusal: { code: 'too_few_months_to_check', have: forecast.params?.months ?? 0, need: MIN_MONTHS + HOLDOUT_MONTHS } });
    } else {
      items.push({ model: 'forecast', name: null, outcome: 'fitted', measure: 'error_pct', value: forecast.holdout.mape, baseline: forecast.holdout.naiveMape, baselineKind: 'naive', checkedOn: 'holdout', data: { label: 'months', n: forecast.holdout.months }, fittedAt: forecast.computedAt, refusal: null });
    }
    return { items };
  }
}

function none(model: AccuracyRow['model'], measure: AccuracyRow['measure']): AccuracyRow {
  return { model, name: null, outcome: 'none', measure, value: null, baseline: null, baselineKind: null, checkedOn: null, data: null, fittedAt: null, refusal: null };
}
