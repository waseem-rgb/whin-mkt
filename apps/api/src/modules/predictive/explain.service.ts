// M24-06 Plain-language explanations (WD-278): why a person's conversion / churn score, lifetime
// value and next purchase are what they are — exact Shapley shares against the average person (scores)
// or the typical customer (lifetime value, next purchase), which add up to the difference. Profiling
// consent only; nothing for a refused model or a person without a value.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { ModelParams, ScoreKind } from '../autopilot/predict-rules.js';
import { ScoresService } from '../autopilot/scores.service.js';
import { isUuid } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import { type ClvParams, dayOf } from './clv-rules.js';
import { type ClvReference, explainClv, explainNext, explainScore, nextInputsOf, type NextReference } from './explain-rules.js';
import type { NextPurchaseParams } from './next-purchase-rules.js';
import { money, signedMoney } from './numeric.js';
import { PROFILING_GIVEN } from './predictive.service.js';

@Injectable()
export class ExplainService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ScoresService) private readonly scores: ScoresService,
  ) {}

  /** GET /v1/predictions/contacts/:id/why (scores:view). */
  async why(company: CompanyContext, contactId: string, now = new Date()) {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const contact = (await client.query<{ brand_ids: string[]; profiling: boolean }>(`SELECT c.brand_ids, ${PROFILING_GIVEN} AS profiling FROM contacts.contacts c WHERE c.id = $1`, [contactId])).rows[0];
      if (!contact || (company.brandIds !== null && !contact.brand_ids.some((id) => company.brandIds!.includes(id)))) throw ApiError.notFound();
      const none = { profilingConsent: contact.profiling, conversion: null, churn: null, clv: null, nextPurchase: null };
      if (!contact.profiling) return none;

      // Scores: only for people in a score's population (they have a score), with the active model.
      const scored = (await client.query<{ kind: ScoreKind; params: ModelParams; method: string }>(
        `SELECT m.kind, m.params, m.method FROM predict.models m JOIN predict.scores s ON s.kind = m.kind AND s.contact_id = $1 WHERE m.status = 'active'`,
        [contactId],
      )).rows;
      const features = scored.length ? (await this.scores.features(client, [{ key: contactId, contactId, asOf: now }])).get(contactId)! : null;
      const score = (kind: ScoreKind) => {
        const model = scored.find((row) => row.kind === kind);
        return model && features ? { method: model.method, ...explainScore(model.params, features) } : null;
      };

      const models = (await client.query<{ kind: string; id: string; params: Record<string, unknown> }>(`SELECT kind, id, params FROM predict.value_models WHERE status = 'active' AND outcome = 'fitted' AND kind IN ('clv', 'next_purchase')`)).rows;
      const row = (await client.query<{ currency: string; clv_inputs: { x: number; recencyWeeks: number; ageWeeks: number; avgValue: number | null } | null; clv_model_id: string | null; next_purchase_model_id: string | null; computed_at: Date }>(
        `SELECT currency, clv_inputs, clv_model_id, next_purchase_model_id, computed_at FROM predict.customer_values WHERE contact_id = $1`,
        [contactId],
      )).rows[0];

      let clv = null;
      const clvModel = models.find((model) => model.kind === 'clv');
      const typicalCustomer = clvModel?.params.typical as ClvReference | undefined;
      if (clvModel && typicalCustomer && row?.clv_inputs && row.clv_model_id === clvModel.id) {
        const inputs = row.clv_inputs;
        const person: ClvReference = { x: inputs.x, tx: Math.max(0, inputs.ageWeeks - inputs.recencyWeeks), T: inputs.ageWeeks, m: inputs.avgValue };
        const why = explainClv(clvModel.params as unknown as ClvParams, person, typicalCustomer);
        clv = { currency: row.currency, result: money(why.result), reference: money(why.reference), shares: why.shares.map((share) => ({ ...share, amount: signedMoney(share.amount) })) };
      }

      let nextPurchase = null;
      const nextModel = models.find((model) => model.kind === 'next_purchase');
      const typicalBuyer = nextModel?.params.typical as NextReference | undefined;
      if (nextModel && typicalBuyer && row?.next_purchase_model_id === nextModel.id) {
        const { rows } = await client.query<{ occurred_at: Date }>(
          `SELECT occurred_at FROM contacts.events WHERE contact_id = $1 AND type = 'purchase' AND currency = $2 AND amount IS NOT NULL AND occurred_at <= $3`,
          [contactId, row.currency, row.computed_at],
        );
        const endDay = dayOf(row.computed_at);
        const person = nextInputsOf({ id: contactId, purchases: rows.map((one) => ({ day: dayOf(one.occurred_at), amount: 0 })) }, endDay);
        if (person) nextPurchase = explainNext(nextModel.params as unknown as NextPurchaseParams, person, typicalBuyer);
      }
      return { profilingConsent: true, conversion: score('conversion'), churn: score('churn'), clv, nextPurchase };
    });
  }
}
