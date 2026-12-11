// M24 Predictive 2: the value models of a company and the values per person (WD-270…).
//  - M24-01 lifetime value (BG/NBD + Gamma-Gamma) on the company's purchases in its currency.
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
import { bandsOf, type ClvFit, type ClvParams, clvOf, dayOf, fitClv, type History, type Purchase } from './clv-rules.js';
import { money } from './numeric.js';

export const VALUE_KINDS = ['clv'] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];
export const VALUES_JOB = 'predict.values';
export const REFIT_DAYS = 30;
const DAY_MS = 86_400_000;
const WRITE_BATCH = 1000;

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
};

/** The data a run reads once and every model uses. */
export type CompanyData = { currency: string; now: Date; endDay: number; histories: History[]; leftOutOtherCurrency: number };

@Injectable()
export class PredictiveService implements OnModuleInit {
  private readonly logger = new Logger('Predictive');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobsService) private readonly jobs: JobsService,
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
    const { rows } = await client.query<{ contact_id: string; occurred_at: Date; amount: string }>(
      `SELECT e.contact_id, e.occurred_at, e.amount::text AS amount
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
    for (const row of rows) {
      const list = byPerson.get(row.contact_id) ?? [];
      list.push({ day: dayOf(row.occurred_at), amount: Number(row.amount) });
      byPerson.set(row.contact_id, list);
    }
    return { currency, now, endDay: dayOf(now), histories: [...byPerson.entries()].map(([id, purchases]) => ({ id, purchases })), leftOutOtherCurrency: left.rows[0]!.n };
  }

  async activeModels(client: pg.PoolClient): Promise<Map<ValueKind, ValueModelRow>> {
    const { rows } = await client.query<ValueModelRow>(
      `SELECT id, kind, version, outcome, trigger, currency, params, metrics, refusal, trained_at, checked_at, trained_by_name FROM predict.value_models WHERE status = 'active'`,
    );
    return new Map(rows.map((row) => [row.kind, row]));
  }

  // ------------------------------------------------------------------ fitting

  private fit(kind: ValueKind, data: CompanyData): { outcome: 'fitted'; params: unknown; metrics: Record<string, unknown> } | { outcome: 'refused'; refusal: Record<string, unknown> } {
    switch (kind) {
      case 'clv': {
        const result: ClvFit = fitClv(data.histories, data.endDay, data.leftOutOtherCurrency);
        return result.outcome === 'fitted' ? { outcome: 'fitted', params: result.params, metrics: result.metrics } : { outcome: 'refused', refusal: { ...result.refusal, counts: result.counts } };
      }
    }
  }

  /** A new version of one kind (or, for a refusal that has not changed, the same version re-checked). */
  private async refit(client: pg.PoolClient, kind: ValueKind, data: CompanyData, trigger: Trigger, by: CompanyContext | null, previous: ValueModelRow | undefined): Promise<ValueModelRow> {
    const result = this.fit(kind, data);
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
    await this.database.inTenant(tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext(app.current_tenant_id()::text || ':predict:values'))`);
      const data = await this.companyData(client, now);
      const models = await this.activeModels(client);
      for (const kind of VALUE_KINDS) {
        const model = models.get(kind);
        const stale = !model || model.currency !== data.currency || now.getTime() - model.trained_at.getTime() >= REFIT_DAYS * DAY_MS || trigger === 'manual';
        if (stale) models.set(kind, await this.refit(client, kind, data, model ? trigger : 'first', by, model));
        else await client.query(`UPDATE predict.value_models SET checked_at = $2 WHERE id = $1`, [model.id, now]);
      }
      const rows = this.values(data, models);
      await client.query('DELETE FROM predict.customer_values');
      for (let index = 0; index < rows.length; index += WRITE_BATCH) {
        await client.query(
          `INSERT INTO predict.customer_values (contact_id, currency, p_alive, purchases_12m, value_per_purchase, spend_12m, clv_band, clv_inputs, clv_model_id, computed_at)
           SELECT r.contact_id, $2, r.p_alive, r.purchases_12m, r.value_per_purchase, r.spend_12m, r.clv_band, r.clv_inputs, r.clv_model_id, $3
             FROM jsonb_to_recordset($1::jsonb) AS r(contact_id uuid, p_alive numeric, purchases_12m numeric, value_per_purchase numeric, spend_12m numeric, clv_band text, clv_inputs jsonb, clv_model_id uuid)`,
          [JSON.stringify(rows.slice(index, index + WRITE_BATCH)), data.currency, now],
        );
      }
    });
  }

  /** Everyone's values with the fitted models. */
  values(data: CompanyData, models: Map<ValueKind, ValueModelRow>): ValueRow[] {
    const out = new Map<string, ValueRow>();
    const row = (id: string) => {
      let one = out.get(id);
      if (!one) {
        one = { contact_id: id, p_alive: null, purchases_12m: null, value_per_purchase: null, spend_12m: null, clv_band: null, clv_inputs: null, clv_model_id: null };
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
      return {
        currency,
        models: Object.fromEntries(VALUE_KINDS.map((kind) => [kind, this.modelView(models.get(kind))])),
        clv: {
          bands: { top: 0, middle: 0, low: 0, ...Object.fromEntries(bands.map((row) => [row.band, row.n])) },
          total12m: total.toFixed(2),
          top,
        },
        can: { recompute: can(company, 'scores:train'), seeContacts },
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
      if (!contact.profiling) return { profilingConsent: false, models: status, clv: null };
      const row = (
        await client.query<{ currency: string; p_alive: string | null; purchases_12m: string | null; value_per_purchase: string | null; spend_12m: string | null; clv_band: string | null; clv_inputs: unknown; computed_at: Date }>(
          `SELECT currency, p_alive::text, purchases_12m::text, value_per_purchase::text, spend_12m::text, clv_band, clv_inputs, computed_at FROM predict.customer_values WHERE contact_id = $1`,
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
      };
    });
  }
}
