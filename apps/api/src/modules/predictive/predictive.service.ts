// M24 Predictive 2: the value models of a company and the values per person (WD-270…).
//  - M24-01 lifetime value (BG/NBD + Gamma-Gamma) on the company's purchases in its currency.
//  - M24-02 next purchase date, product affinity and discount sensitivity on the same purchases.
// Only people with PROFILING consent (active, not erased or merged) are fitted on, predicted or
// shown, as for the M17 scores. Models are refitted every 30 days (or on "Recompute now"); values
// are recomputed daily (time passing changes them) by the predict.values loop through the job queue.
// A model with too little data is stored as REFUSED with what was missing, and writes no values.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerJobHandler } from '../../background/jobs.js';
import { JobsService } from '../../background/jobs.service.js';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { bestChannelOf, CHANNELS, type Channel, type ChannelHistory, type ChannelParams, fitBestChannel, HOLDOUT_DAYS as CHANNEL_HOLDOUT_DAYS, type Touch, WINDOW_DAYS as CHANNEL_WINDOW_DAYS } from './best-channel-rules.js';
import { type AffinityParams, favouriteOf, fitAffinity, productKey, type ProductHistory, suggestionsFor } from './affinity-rules.js';
import { bandsOf, type ClvFit, type ClvParams, clvOf, dateOfDay, dayOf, fitClv, type History, type Purchase, summarise, type Summary, typicalSummary } from './clv-rules.js';
import { typicalNext } from './explain-rules.js';
import { type DealHistory, type DiscountParams, fitDiscount, sensitivityOf, usedDiscount } from './discount-rules.js';
import { fitNextPurchase, nextPurchaseOf, type NextPurchaseParams } from './next-purchase-rules.js';
import { money } from './numeric.js';

export const VALUE_KINDS = ['clv', 'next_purchase', 'affinity', 'discount', 'best_channel'] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];
export const VALUES_JOB = 'predict.values';
export const REFIT_DAYS = 30;
const DAY_MS = 86_400_000;
const WRITE_BATCH = 1000;
/** Under the 200,000-character CHECK on predict.value_models.params (jsonb text adds spaces). */
const MAX_PARAMS = 180_000;

/** JSON with sorted keys (jsonb does not keep key order). */
const canonical = (value: unknown): string =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? `{${Object.keys(value as object).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`
    : Array.isArray(value)
      ? `[${value.map(canonical).join(',')}]`
      : JSON.stringify(value);

/** The latest profiling consent is "given" (contacts.contacts c). */
export const PROFILING_GIVEN = `coalesce((SELECT r.status FROM contacts.consent_records r WHERE r.contact_id = c.id AND r.purpose = 'profiling' ORDER BY r.occurred_at DESC, r.seq DESC LIMIT 1) = 'given', false)`;
export const USABLE = `c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL AND ${PROFILING_GIVEN}`;

type Trigger = 'first' | 'schedule' | 'manual';
export type ValueModelRow = {
  id: string;
  kind: ValueKind;
  version: number;
  outcome: 'fitted' | 'refused';
  trigger: Trigger;
  currency: string;
  params: unknown;
  metrics: Record<string, unknown> | null;
  refusal: Record<string, unknown> | null;
  trained_at: Date;
  checked_at: Date;
  trained_by_name: string;
};

/** What one person gets in a run (each measure's columns, empty when not predicted). */
type ValueRow = {
  contact_id: string;
  p_alive: string | null;
  purchases_12m: string | null;
  value_per_purchase: string | null;
  spend_12m: string | null;
  clv_band: string | null;
  clv_inputs: unknown;
  clv_model_id: string | null;
  next_purchase_on: string | null;
  next_purchase_from: string | null;
  next_purchase_to: string | null;
  next_purchase_status: string | null;
  purchase_gap_days: number | null;
  next_purchase_model_id: string | null;
  affinity: unknown;
  favourite_product: string | null;
  affinity_model_id: string | null;
  discount_share: string | null;
  discount_band: string | null;
  discount_counts: unknown;
  discount_model_id: string | null;
  best_channel: string | null;
  best_channel_basis: string | null;
  channel_rates: unknown;
  best_channel_model_id: string | null;
};

type FitResult = { outcome: 'fitted'; params: unknown; metrics: Record<string, unknown> } | { outcome: 'refused'; refusal: Record<string, unknown> };

/** The data a run reads once and every model uses. */
export type CompanyData = { currency: string; now: Date; endDay: number; histories: History[]; products: ProductHistory[]; deals: DealHistory[]; leftOutOtherCurrency: number; channels: ChannelHistory[] };

@Injectable()
export class PredictiveService implements OnModuleInit {
  private readonly logger = new Logger('Predictive');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
  ) {}

  onModuleInit(): void {
    registerJobHandler({ type: VALUES_JOB, maxAttempts: 3, run: async (_payload, context) => this.runCompany(context.tenantId!, new Date(), 'schedule', null) });
    registerLoop({ name: 'predict.values', everyMs: 60 * 60_000, firstAfterMs: 15 * 60_000, run: () => this.enqueueDue() });
  }

  /** The hourly loop: one job per company whose values are a day old (the job key makes it once a day). */
  async enqueueDue(now = new Date()): Promise<number> {
    const { rows } = await this.database.pool.query<{ id: string }>('SELECT predict.companies() AS id');
    let queued = 0;
    for (const { id } of rows) {
      try {
        if (!(await this.due(id, now))) continue;
        await this.jobs.enqueue({ type: VALUES_JOB, tenantId: id, idempotencyKey: `${VALUES_JOB}:${now.toISOString().slice(0, 10)}` });
        queued += 1;
      } catch (error) {
        this.logger.warn(`Queueing the predictions of a company failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return queued;
  }

  /** Due when a kind has no model yet, or the last run is a day old. */
  async due(tenantId: string, now: Date): Promise<boolean> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ kind: string; checked_at: Date }>(`SELECT kind, checked_at FROM predict.value_models WHERE status = 'active'`);
      if (rows.length < VALUE_KINDS.length) return true;
      return rows.some((row) => now.getTime() - row.checked_at.getTime() >= DAY_MS);
    });
  }

  // ------------------------------------------------------------------ the data

  /** Purchases of people with profiling consent, in the company's currency, up to now. */
  async companyData(client: pg.PoolClient, now: Date): Promise<CompanyData> {
    const currency = (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies')).rows[0]!.currency.trim();
    const { rows } = await client.query<{ contact_id: string; occurred_at: Date; amount: string; summary: Record<string, unknown> }>(
      // Only the purchase-record fields the models read (product name, discount), not the whole record.
      `SELECT e.contact_id, e.occurred_at, e.amount::text AS amount,
              jsonb_strip_nulls(jsonb_build_object('item', e.summary->'item', 'product', e.summary->'product', 'discount', e.summary->'discount', 'discountAmount', e.summary->'discountAmount',
                'discount_total', e.summary->'discount_total', 'coupon', e.summary->'coupon', 'discountCode', e.summary->'discountCode', 'couponCode', e.summary->'couponCode')) AS summary
         FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
        WHERE e.type = 'purchase' AND e.currency = $1 AND e.amount IS NOT NULL AND e.occurred_at <= $2 AND ${USABLE}
        ORDER BY e.contact_id, e.occurred_at`,
      [currency, now],
    );
    const left = await client.query<{ n: number }>(
      `SELECT count(DISTINCT e.contact_id)::int AS n FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
        WHERE e.type = 'purchase' AND e.currency IS NOT NULL AND e.currency <> $1 AND e.occurred_at <= $2 AND ${USABLE}`,
      [currency, now],
    );
    const byPerson = new Map<string, Purchase[]>();
    const products = new Map<string, ProductHistory['purchases']>();
    const deals = new Map<string, DealHistory['purchases']>();
    // Each person's lists grow in place (no copy per row: review issue 6).
    const listOf = <T>(map: Map<string, T[]>, id: string): T[] => {
      let list = map.get(id);
      if (!list) map.set(id, (list = []));
      return list;
    };
    for (const row of rows) {
      const day = dayOf(row.occurred_at);
      listOf(byPerson, row.contact_id).push({ day, amount: Number(row.amount) });
      // M24-02: the product name a store connector or a manual purchase recorded (item / product).
      const product = typeof row.summary?.item === 'string' ? row.summary.item : typeof row.summary?.product === 'string' ? row.summary.product : null;
      if (product && productKey(product)) listOf(products, row.contact_id).push({ day, product });
      listOf(deals, row.contact_id).push({ day, discounted: usedDiscount(row.summary) });
    }
    return {
      currency,
      now,
      endDay: dayOf(now),
      histories: [...byPerson.entries()].map(([id, purchases]) => ({ id, purchases })),
      products: [...products.entries()].map(([id, purchases]) => ({ id, purchases })),
      deals: [...deals.entries()].map(([id, purchases]) => ({ id, purchases })),
      leftOutOtherCurrency: left.rows[0]!.n,
      channels: await this.channelData(client, now),
    };
  }

  /** M24-05: messages and responses per channel of the last 210 days, and where each person can be reached. */
  async channelData(client: pg.PoolClient, now: Date): Promise<ChannelHistory[]> {
    const since = new Date(now.getTime() - (CHANNEL_WINDOW_DAYS + CHANNEL_HOLDOUT_DAYS) * DAY_MS);
    const { rows } = await client.query<{ contact_id: string; at: Date; channel: Channel; kind: 'sent' | 'response' }>(
      `SELECT t.contact_id, t.at, t.channel, t.kind FROM (
          SELECT e.contact_id, e.occurred_at AS at, e.channel, CASE WHEN e.type = 'message_sent' THEN 'sent' ELSE 'response' END AS kind
            FROM contacts.events e WHERE e.type IN ('message_sent', 'message_clicked') AND e.channel IN ('email', 'whatsapp', 'sms', 'push') AND e.occurred_at > $1 AND e.occurred_at <= $2
          UNION ALL
          SELECT i.contact_id, i.received_at, i.channel, 'response' FROM messaging.inbound_messages i
           WHERE i.contact_id IS NOT NULL AND i.received_at > $1 AND i.received_at <= $2
        ) t JOIN contacts.contacts c ON c.id = t.contact_id
       WHERE ${USABLE}`,
      [since, now],
    );
    const touches = new Map<string, Touch[]>();
    for (const row of rows) {
      let list = touches.get(row.contact_id);
      if (!list) touches.set(row.contact_id, (list = []));
      list.push({ day: dayOf(row.at), channel: row.channel, kind: row.kind });
    }
    if (!touches.size) return [];
    const consent = (purpose: string) => `coalesce((SELECT r.status FROM contacts.consent_records r WHERE r.contact_id = c.id AND r.purpose = '${purpose}' ORDER BY r.occurred_at DESC, r.seq DESC LIMIT 1) = 'given', false)`;
    const reach = await client.query<{ id: string; email: boolean; whatsapp: boolean; sms: boolean; push: boolean }>(
      `SELECT c.id,
              c.email IS NOT NULL AND ${consent('email')} AS email,
              coalesce(c.whatsapp, c.phone) IS NOT NULL AND ${consent('whatsapp')} AS whatsapp,
              c.phone IS NOT NULL AND ${consent('sms')} AS sms,
              EXISTS (SELECT 1 FROM push.subscriptions s WHERE s.contact_id = c.id AND s.status = 'active') AS push
         FROM contacts.contacts c WHERE c.id = ANY($1::uuid[])`,
      [[...touches.keys()]],
    );
    return reach.rows.map((row) => ({ id: row.id, touches: touches.get(row.id)!, reachable: CHANNELS.filter((channel) => row[channel]) }));
  }

  async activeModels(client: pg.PoolClient): Promise<Map<ValueKind, ValueModelRow>> {
    const { rows } = await client.query<ValueModelRow>(
      `SELECT id, kind, version, outcome, trigger, currency, params, metrics, refusal, trained_at, checked_at, trained_by_name FROM predict.value_models WHERE status = 'active'`,
    );
    return new Map(rows.map((row) => [row.kind, row]));
  }

  // ------------------------------------------------------------------ fitting

  private fit(kind: ValueKind, data: CompanyData): FitResult {
    switch (kind) {
      case 'clv': {
        const result: ClvFit = fitClv(data.histories, data.endDay, data.leftOutOtherCurrency);
        // M24-06: the typical customer (medians) is kept with the model as the reference of its explanations.
        const summaries = data.histories.map((history) => summarise(history.purchases, data.endDay)).filter((one): one is Summary => one !== null);
        return result.outcome === 'fitted' ? { outcome: 'fitted', params: { ...result.params, typical: typicalSummary(summaries) }, metrics: result.metrics } : { outcome: 'refused', refusal: { ...result.refusal, counts: result.counts } };
      }
      case 'next_purchase': {
        const result = fitNextPurchase(data.histories, data.endDay);
        return result.outcome === 'fitted' ? { outcome: 'fitted', params: { ...result.params, typical: typicalNext(data.histories, data.endDay) }, metrics: { ...result.metrics, holdout: { ...result.metrics.holdout, cutoff: dateOfDay(result.metrics.holdout.cutoff) } } } : { outcome: 'refused', refusal: result.refusal };
      }
      case 'affinity': {
        const result = fitAffinity(data.products);
        return result.outcome === 'fitted' ? { outcome: 'fitted', params: result.params, metrics: result.metrics } : { outcome: 'refused', refusal: result.refusal };
      }
      case 'discount': {
        const result = fitDiscount(data.deals, data.endDay);
        return result.outcome === 'fitted' ? { outcome: 'fitted', params: result.params, metrics: { ...result.metrics, holdout: { ...result.metrics.holdout, cutoff: dateOfDay(result.metrics.holdout.cutoff) } } } : { outcome: 'refused', refusal: result.refusal };
      }
      case 'best_channel': {
        const result = fitBestChannel(data.channels, data.endDay);
        return result.outcome === 'fitted' ? { outcome: 'fitted', params: result.params, metrics: { ...result.metrics, holdout: { ...result.metrics.holdout, cutoff: dateOfDay(result.metrics.holdout.cutoff) } } } : { outcome: 'refused', refusal: result.refusal };
      }
    }
  }

  /** A new version of one kind (or, for a refusal that has not changed, the same version re-checked). */
  /** Fits one kind (outside any transaction). A model too large for its column is refused, not a failed insert (review issue 5). */
  private fitted(kind: ValueKind, data: CompanyData): FitResult {
    const result = this.fit(kind, data);
    if (result.outcome === 'fitted' && JSON.stringify(result.params).length > MAX_PARAMS) return { outcome: 'refused', refusal: { code: 'model_too_large', have: JSON.stringify(result.params).length, need: MAX_PARAMS } };
    return result;
  }

  private async refit(client: pg.PoolClient, kind: ValueKind, result: FitResult, data: CompanyData, trigger: Trigger, by: CompanyContext | null, previous: ValueModelRow | undefined): Promise<ValueModelRow> {
    if (result.outcome === 'refused' && previous?.outcome === 'refused' && previous.currency === data.currency && canonical(previous.refusal) === canonical(result.refusal)) {
      await client.query(`UPDATE predict.value_models SET checked_at = $2, trained_at = CASE WHEN $3 THEN $2 ELSE trained_at END WHERE id = $1`, [previous.id, data.now, trigger === 'manual']);
      return { ...previous, checked_at: data.now };
    }
    await client.query(`UPDATE predict.value_models SET status = 'retired' WHERE kind = $1 AND status = 'active'`, [kind]);
    const version = (await client.query<{ v: number }>(`SELECT coalesce(max(version), 0)::int AS v FROM predict.value_models WHERE kind = $1`, [kind])).rows[0]!.v + 1;
    const inserted = (
      await client.query<ValueModelRow>(
        `INSERT INTO predict.value_models (kind, version, status, outcome, trigger, currency, params, metrics, refusal, trained_at, checked_at, trained_by, trained_by_name)
         VALUES ($1, $2, 'active', $3, $4, $5, $6, $7, $8, $9, $9, $10, $11)
         RETURNING id, kind, version, outcome, trigger, currency, params, metrics, refusal, trained_at, checked_at, trained_by_name`,
        [
          kind,
          version,
          result.outcome,
          trigger,
          data.currency,
          result.outcome === 'fitted' ? JSON.stringify(result.params) : null,
          result.outcome === 'fitted' ? JSON.stringify(result.metrics) : null,
          result.outcome === 'refused' ? JSON.stringify(result.refusal) : null,
          data.now,
          by?.userId ?? null,
          by?.userName ?? '',
        ],
      )
    ).rows[0]!;
    await this.audit.record(client, {
      action: previous ? 'update' : 'create',
      actor: by ? undefined : SYSTEM,
      record: { type: 'prediction_model', id: inserted.id, label: `${kind} v${version}` },
      before: previous ? { version: previous.version, outcome: previous.outcome } : null,
      after: { version, outcome: result.outcome, trigger, currency: data.currency, ...(result.outcome === 'fitted' ? { metrics: result.metrics as Record<string, never> } : { refusal: result.refusal as Record<string, never> }) },
    });
    return inserted;
  }

  // ------------------------------------------------------------------ the daily run

  /**
   * One company: refit the kinds with no model, a 30-day-old one or on "Recompute now"; then work out
   * everyone's values with the fitted models and replace the company's rows (people who lost
   * profiling consent, were erased or merged drop out here).
   */
  async runCompany(tenantId: string, now = new Date(), trigger: 'schedule' | 'manual' = 'schedule', by: CompanyContext | null = null): Promise<void> {
    // Fix round 1 (review issue 6): read, fit, write. The data and the models are read under the
    // company's advisory lock, the slow fitting runs with no transaction open, and the write takes the
    // lock again and goes ahead only when no other run changed the models in between (else this run
    // starts again from fresh data, once; a scheduled run simply leaves it to the other run).
    const lock = `SELECT pg_advisory_xact_lock(hashtext(app.current_tenant_id()::text || ':predict:values'))`;
    let pruned: number | null = null;
    for (let attempt = 0; attempt < 2 && pruned === null; attempt += 1) {
      const { data, read } = await this.database.inTenant(tenantId, async (client) => {
        await client.query(lock);
        return { data: await this.companyData(client, now), read: await this.activeModels(client) };
      });
      const stale = (model: ValueModelRow | undefined) => !model || model.currency !== data.currency || now.getTime() - model.trained_at.getTime() >= REFIT_DAYS * DAY_MS || trigger === 'manual';
      const results = new Map<ValueKind, FitResult | Error>();
      for (const kind of VALUE_KINDS) {
        if (!stale(read.get(kind))) continue;
        try {
          results.set(kind, this.fitted(kind, data));
        } catch (error) {
          results.set(kind, error as Error);
        }
      }
      pruned = await this.database.inTenant(tenantId, async (client) => {
        await client.query(lock);
        const models = await this.activeModels(client);
        const same = VALUE_KINDS.every((kind) => models.get(kind)?.id === read.get(kind)?.id && models.get(kind)?.checked_at.getTime() === read.get(kind)?.checked_at.getTime());
        if (!same) return null;
        for (const kind of VALUE_KINDS) {
          const model = models.get(kind);
          const result = results.get(kind);
          if (!result) {
            await client.query(`UPDATE predict.value_models SET checked_at = $2 WHERE id = $1`, [model!.id, now]);
            continue;
          }
          // Review issue 5: each model is saved in its own savepoint, so one model's failure keeps the others (and its previous version).
          await client.query('SAVEPOINT refit');
          try {
            if (result instanceof Error) throw result;
            models.set(kind, await this.refit(client, kind, result, data, model ? trigger : 'first', by, model));
            await client.query('RELEASE SAVEPOINT refit');
          } catch (error) {
            await client.query('ROLLBACK TO SAVEPOINT refit');
            this.logger.warn(`Refitting the ${kind} model failed: ${(error as Error).message.split('\n')[0]}`);
            if (model && model.currency !== data.currency) models.delete(kind);
          }
        }
        const rows = this.values(data, models);
        await client.query('DELETE FROM predict.customer_values');
        for (let index = 0; index < rows.length; index += WRITE_BATCH) {
          await client.query(
            `INSERT INTO predict.customer_values (contact_id, currency, p_alive, purchases_12m, value_per_purchase, spend_12m, clv_band, clv_inputs, clv_model_id,
               next_purchase_on, next_purchase_from, next_purchase_to, next_purchase_status, purchase_gap_days, next_purchase_model_id,
               affinity, favourite_product, affinity_model_id, discount_share, discount_band, discount_counts, discount_model_id,
               best_channel, best_channel_basis, channel_rates, best_channel_model_id, computed_at)
             SELECT r.contact_id, $2, r.p_alive, r.purchases_12m, r.value_per_purchase, r.spend_12m, r.clv_band, r.clv_inputs, r.clv_model_id,
                    r.next_purchase_on, r.next_purchase_from, r.next_purchase_to, r.next_purchase_status, r.purchase_gap_days, r.next_purchase_model_id,
                    r.affinity, r.favourite_product, r.affinity_model_id, r.discount_share, r.discount_band, r.discount_counts, r.discount_model_id,
                    r.best_channel, r.best_channel_basis, r.channel_rates, r.best_channel_model_id, $3
               FROM jsonb_to_recordset($1::jsonb) AS r(contact_id uuid, p_alive numeric, purchases_12m numeric, value_per_purchase numeric, spend_12m numeric, clv_band text, clv_inputs jsonb, clv_model_id uuid,
                    next_purchase_on date, next_purchase_from date, next_purchase_to date, next_purchase_status text, purchase_gap_days integer, next_purchase_model_id uuid,
                    affinity jsonb, favourite_product text, affinity_model_id uuid, discount_share numeric, discount_band text, discount_counts jsonb, discount_model_id uuid,
                    best_channel text, best_channel_basis text, channel_rates jsonb, best_channel_model_id uuid)`,
            [JSON.stringify(rows.slice(index, index + WRITE_BATCH)), data.currency, now],
          );
        }
        // People who stopped being usable while the models were fitted drop out here too.
        await client.query(`DELETE FROM predict.customer_values v WHERE NOT EXISTS (SELECT 1 FROM contacts.contacts c WHERE c.id = v.contact_id AND ${USABLE})`);
        return this.pruneLookalikes(client);
      });
      if (pruned === null && trigger === 'schedule') return;
    }
    if (pruned) this.segments.kick();
    // M24-07: segments built on predictions follow the new values.
    const segmentIds = await this.database.inTenant(tenantId, async (client) => (await client.query<{ id: string }>(`SELECT id FROM segments.segments WHERE kind = 'segment' AND status = 'active' AND rules::text LIKE '%"type": "prediction"%'`)).rows.map((row) => row.id));
    for (const id of segmentIds) await this.segments.recompute(tenantId, id, { events: true }).catch((error: Error) => this.logger.warn(`Prediction segment recompute failed: ${error.message.split('\n')[0]}`));
  }

  /**
   * M24-03 (review issue 2): people who are no longer usable (profiling consent withdrawn, erased,
   * merged or not active) leave every lookalike and its saved list; each lookalike that lost people is audited.
   */
  async pruneLookalikes(client: pg.PoolClient): Promise<number> {
    const { rows } = await client.query<{ lookalike_id: string; list_id: string; name: string; ids: string[] }>(
      `WITH gone AS (
         DELETE FROM predict.lookalike_members m
          WHERE NOT EXISTS (SELECT 1 FROM contacts.contacts c WHERE c.id = m.contact_id AND ${USABLE})
          RETURNING m.lookalike_id, m.contact_id)
       SELECT g.lookalike_id, l.list_id, s.name, array_agg(g.contact_id) AS ids
         FROM gone g JOIN predict.lookalikes l ON l.id = g.lookalike_id JOIN segments.segments s ON s.id = l.list_id
        GROUP BY g.lookalike_id, l.list_id, s.name`,
    );
    let removed = 0;
    for (const row of rows) {
      await client.query('DELETE FROM segments.list_members WHERE list_id = $1 AND contact_id = ANY($2::uuid[])', [row.list_id, row.ids]);
      await this.audit.record(client, {
        action: 'update',
        actor: SYSTEM,
        record: { type: 'contact_list', id: row.list_id, label: row.name },
        after: { lookalike: 'no_longer_usable_removed', removed: row.ids.length },
      });
      removed += row.ids.length;
    }
    return removed;
  }

  /** Everyone's values with the fitted models. */
  values(data: CompanyData, models: Map<ValueKind, ValueModelRow>): ValueRow[] {
    const out = new Map<string, ValueRow>();
    const row = (id: string) => {
      let one = out.get(id);
      if (!one) {
        one = {
          contact_id: id,
          p_alive: null,
          purchases_12m: null,
          value_per_purchase: null,
          spend_12m: null,
          clv_band: null,
          clv_inputs: null,
          clv_model_id: null,
          next_purchase_on: null,
          next_purchase_from: null,
          next_purchase_to: null,
          next_purchase_status: null,
          purchase_gap_days: null,
          next_purchase_model_id: null,
          affinity: null,
          favourite_product: null,
          affinity_model_id: null,
          discount_share: null,
          discount_band: null,
          discount_counts: null,
          discount_model_id: null,
          best_channel: null,
          best_channel_basis: null,
          channel_rates: null,
          best_channel_model_id: null,
        };
        out.set(id, one);
      }
      return one;
    };
    const clv = models.get('clv');
    if (clv?.outcome === 'fitted') {
      const params = { ...(clv.params as ClvParams) };
      const computed = data.histories.map((history) => ({ id: history.id, value: clvOf(params, history.purchases, data.endDay) })).filter((item) => item.value !== null);
      const bands = bandsOf(computed.map((item) => ({ id: item.id, spend: item.value!.spend12m })));
      for (const item of computed) {
        const value = item.value!;
        Object.assign(row(item.id), {
          p_alive: value.pAlive.toFixed(4),
          purchases_12m: value.purchases12m.toFixed(3),
          value_per_purchase: money(value.valuePerPurchase),
          spend_12m: money(value.spend12m),
          clv_band: bands.get(item.id)!,
          clv_inputs: value.inputs,
          clv_model_id: clv.id,
        });
      }
    }
    const next = models.get('next_purchase');
    if (next?.outcome === 'fitted') {
      for (const history of data.histories) {
        const value = nextPurchaseOf(next.params as NextPurchaseParams, history, data.endDay);
        if (!value) continue;
        Object.assign(row(history.id), {
          next_purchase_on: dateOfDay(value.expectedDay),
          next_purchase_from: dateOfDay(value.fromDay),
          next_purchase_to: dateOfDay(value.toDay),
          next_purchase_status: value.status,
          purchase_gap_days: value.gapDays,
          next_purchase_model_id: next.id,
        });
      }
    }
    const affinity = models.get('affinity');
    if (affinity?.outcome === 'fitted') {
      for (const history of data.products) {
        const owned = new Set(history.purchases.map((purchase) => productKey(purchase.product)));
        const suggestions = suggestionsFor(affinity.params as AffinityParams, owned);
        Object.assign(row(history.id), { affinity: suggestions, favourite_product: favouriteOf(history), affinity_model_id: affinity.id });
      }
    }
    const discount = models.get('discount');
    if (discount?.outcome === 'fitted') {
      for (const history of data.deals) {
        const value = sensitivityOf(discount.params as DiscountParams, history, data.endDay);
        if (!value) continue;
        Object.assign(row(history.id), { discount_share: value.share.toFixed(3), discount_band: value.band, discount_counts: { purchases: value.purchases, discounted: value.discounted }, discount_model_id: discount.id });
      }
    }
    const channel = models.get('best_channel');
    if (channel?.outcome === 'fitted') {
      for (const history of data.channels) {
        const value = bestChannelOf(channel.params as ChannelParams, history, data.endDay - CHANNEL_WINDOW_DAYS, data.endDay);
        if (!value) continue;
        Object.assign(row(history.id), { best_channel: value.channel, best_channel_basis: value.basis, channel_rates: value.rates, best_channel_model_id: channel.id });
      }
    }
    return [...out.values()];
  }

  // ------------------------------------------------------------------ the API

  private modelView(model: ValueModelRow | undefined) {
    if (!model) return null;
    return {
      id: model.id,
      version: model.version,
      outcome: model.outcome,
      trigger: model.trigger,
      currency: model.currency,
      trainedAt: model.trained_at.toISOString(),
      checkedAt: model.checked_at.toISOString(),
      trainedBy: model.trained_by_name || null,
      nextRefitOn: new Date(model.trained_at.getTime() + REFIT_DAYS * DAY_MS).toISOString().slice(0, 10),
      metrics: model.metrics,
      refusal: model.refusal,
    };
  }

  /** GET /v1/predictions: every model (fitted with its holdout figures, or refused and why), the bands and the top people (contacts:view). */
  async overview(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const currency = (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies')).rows[0]!.currency.trim();
      const models = await this.activeModels(client);
      const bands = (await client.query<{ band: string; n: number; total: string }>(`SELECT clv_band AS band, count(*)::int AS n, sum(spend_12m)::text AS total FROM predict.customer_values WHERE clv_band IS NOT NULL GROUP BY clv_band`)).rows;
      const seeContacts = can(company, 'contacts:view');
      const top = seeContacts
        ? (
            await client.query<{ id: string; display_name: string | null; spend_12m: string; p_alive: string; purchases_12m: string; clv_band: string }>(
              `SELECT c.id, c.display_name, v.spend_12m::text, v.p_alive::text, v.purchases_12m::text, v.clv_band FROM predict.customer_values v JOIN contacts.contacts c ON c.id = v.contact_id
                WHERE v.spend_12m IS NOT NULL AND ${USABLE} AND ($1::uuid[] IS NULL OR c.brand_ids && $1::uuid[]) ORDER BY v.spend_12m DESC, c.id LIMIT 10`,
              [company.brandIds],
            )
          ).rows.map((row) => ({ id: row.id, name: row.display_name, spend12m: row.spend_12m, pAlive: Number(row.p_alive), purchases12m: Number(row.purchases_12m), band: row.clv_band }))
        : null;
      const total = bands.reduce((sum, row) => sum + Number(row.total ?? 0), 0);
      // M24-02: who is due, the strongest product pairs, discount bands.
      const due = (
        await client.query<{ due30: number; overdue: number }>(
          `SELECT count(*) FILTER (WHERE next_purchase_status = 'upcoming' AND next_purchase_on <= (now() AT TIME ZONE 'UTC')::date + 30)::int AS due30,
                  count(*) FILTER (WHERE next_purchase_status = 'overdue')::int AS overdue FROM predict.customer_values`,
        )
      ).rows[0]!;
      const soon = seeContacts
        ? (
            await client.query<{ id: string; display_name: string | null; on: string; from: string; to: string; status: string }>(
              `SELECT c.id, c.display_name, v.next_purchase_on::text AS on, v.next_purchase_from::text AS from, v.next_purchase_to::text AS to, v.next_purchase_status AS status
                 FROM predict.customer_values v JOIN contacts.contacts c ON c.id = v.contact_id
                WHERE v.next_purchase_status = 'upcoming' AND v.next_purchase_on <= (now() AT TIME ZONE 'UTC')::date + 30 AND ${USABLE} AND ($1::uuid[] IS NULL OR c.brand_ids && $1::uuid[])
                ORDER BY v.next_purchase_on, c.id LIMIT 10`,
              [company.brandIds],
            )
          ).rows.map((row) => ({ id: row.id, name: row.display_name, on: row.on, from: row.from, to: row.to, status: row.status }))
        : null;
      const discountBands = (await client.query<{ band: string; n: number }>(`SELECT discount_band AS band, count(*)::int AS n FROM predict.customer_values WHERE discount_band IS NOT NULL GROUP BY discount_band`)).rows;
      const affinityModel = models.get('affinity');
      // M24-05: how many people each channel is best for (and how many from their own answers).
      const channelPeople = (await client.query<{ channel: string; n: number; own: number }>(`SELECT best_channel AS channel, count(*)::int AS n, count(*) FILTER (WHERE best_channel_basis = 'person')::int AS own FROM predict.customer_values WHERE best_channel IS NOT NULL GROUP BY best_channel`)).rows;
      return {
        currency,
        models: Object.fromEntries(VALUE_KINDS.map((kind) => [kind, this.modelView(models.get(kind))])),
        clv: {
          bands: { top: 0, middle: 0, low: 0, ...Object.fromEntries(bands.map((row) => [row.band, row.n])) },
          total12m: total.toFixed(2),
          top,
        },
        nextPurchase: { due30: due.due30, overdue: due.overdue, soon },
        affinity: { pairs: affinityModel?.outcome === 'fitted' ? strongestPairs(affinityModel.params as AffinityParams) : [] },
        discount: { bands: { high: 0, medium: 0, low: 0, ...Object.fromEntries(discountBands.map((one) => [one.band, one.n])) } },
        bestChannel: { people: Object.fromEntries(CHANNELS.map((one) => [one, { people: channelPeople.find((row) => row.channel === one)?.n ?? 0, own: channelPeople.find((row) => row.channel === one)?.own ?? 0 }])) },
        can: { recompute: can(company, 'scores:train'), seeContacts, lookalikes: can(company, 'segments:edit'), campaignForecast: can(company, 'campaigns:view') },
      };
    });
  }

  /** POST /v1/predictions/recompute: refit every model now and recompute the values (scores:train). */
  async recompute(company: CompanyContext) {
    await this.runCompany(company.tenantId, new Date(), 'manual', company);
    return this.overview(company);
  }

  /** GET /v1/predictions/contacts/:id: the person's values, or why there are none. */
  async ofContact(company: CompanyContext, contactId: string) {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const contact = (await client.query<{ id: string; brand_ids: string[]; profiling: boolean }>(`SELECT c.id, c.brand_ids, ${PROFILING_GIVEN} AS profiling FROM contacts.contacts c WHERE c.id = $1`, [contactId])).rows[0];
      if (!contact || (company.brandIds !== null && !contact.brand_ids.some((id) => company.brandIds!.includes(id)))) throw ApiError.notFound();
      const models = await this.activeModels(client);
      const status = Object.fromEntries(VALUE_KINDS.map((kind) => [kind, models.get(kind)?.outcome ?? null]));
      if (!contact.profiling) return { profilingConsent: false, models: status, clv: null, nextPurchase: null, affinity: null, discount: null, bestChannel: null };
      const row = (
        await client.query<{
          currency: string; p_alive: string | null; purchases_12m: string | null; value_per_purchase: string | null; spend_12m: string | null; clv_band: string | null; clv_inputs: unknown; computed_at: Date;
          next_on: string | null; next_from: string | null; next_to: string | null; next_purchase_status: string | null; purchase_gap_days: number | null;
          affinity: unknown; favourite_product: string | null; affinity_model_id: string | null; discount_share: string | null; discount_band: string | null; discount_counts: { purchases: number; discounted: number } | null;
          best_channel: Channel | null; best_channel_basis: 'person' | 'company' | null; channel_rates: unknown;
        }>(
          `SELECT currency, p_alive::text, purchases_12m::text, value_per_purchase::text, spend_12m::text, clv_band, clv_inputs, computed_at,
                  next_purchase_on::text AS next_on, next_purchase_from::text AS next_from, next_purchase_to::text AS next_to, next_purchase_status, purchase_gap_days,
                  affinity, favourite_product, affinity_model_id, discount_share::text, discount_band, discount_counts, best_channel, best_channel_basis, channel_rates
             FROM predict.customer_values WHERE contact_id = $1`,
          [contactId],
        )
      ).rows[0];
      return {
        profilingConsent: true,
        models: status,
        clv:
          row && row.spend_12m !== null
            ? { currency: row.currency, pAlive: Number(row.p_alive), purchases12m: Number(row.purchases_12m), valuePerPurchase: row.value_per_purchase, spend12m: row.spend_12m, band: row.clv_band, inputs: row.clv_inputs, computedAt: row.computed_at.toISOString() }
            : null,
        nextPurchase: row?.next_on ? { on: row.next_on, from: row.next_from, to: row.next_to, status: row.next_purchase_status, gapDays: row.purchase_gap_days } : null,
        affinity: row?.affinity_model_id ? { favourite: row.favourite_product, suggestions: row.affinity } : null,
        discount: row?.discount_band ? { share: Number(row.discount_share), band: row.discount_band, ...row.discount_counts } : null,
        bestChannel: row?.best_channel ? { channel: row.best_channel, basis: row.best_channel_basis, rates: row.channel_rates } : null,
      };
    });
  }
}

/** M24-02: the 5 product pairs most often bought together (by lift, then customers). */
function strongestPairs(params: AffinityParams): { a: string; b: string; customers: number; lift: number }[] {
  return Object.entries(params.pairs)
    .map(([key, customers]) => {
      const [a, b] = key.split('\u0001') as [string, string];
      return { a: params.names[a] ?? a, b: params.names[b] ?? b, customers, lift: Math.round(((customers * params.customers) / (params.counts[a]! * params.counts[b]!)) * 10) / 10 };
    })
    .sort((x, y) => y.lift - x.lift || y.customers - x.customers || x.a.localeCompare(y.a))
    .slice(0, 5);
}
