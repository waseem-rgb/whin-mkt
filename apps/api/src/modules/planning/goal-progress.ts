// M03-01: each goal's current value from live data, behind one interface per metric (ADR-0002
// rule 2). The built-in sources read WHIN-MKT's own contacts and purchase events; M08 (lead
// stages), M10 (Finance-linked revenue) and M03-04 (spend actuals) replace them with
// GoalProgressService.use(metric, source) / useSpend(source) without changing any screen.
import { Injectable } from '@nestjs/common';
import type pg from 'pg';
import { normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { fromUnits, type GoalMetric } from './plan-rules.js';

/** Where a figure comes from; every progress figure on screen names it. */
export type ProgressSource =
  | 'mkt_contacts' // contacts created in WHIN-MKT in the period
  | 'mkt_purchases' // purchases recorded in WHIN-MKT
  | 'lead_stages_later' // MQL/SQL need the lead pipeline (not built yet)
  | 'no_spend_yet' // ROI: no spend recorded yet
  | 'no_live_source'; // custom goals

export type GoalScope = {
  /** The plan's first day and the goal's target date (inclusive), in the company's time zone. */
  from: string;
  to: string;
  timeZone: string;
  currency: string;
  brandId: string | null;
  channel: string | null;
};

/** null value = not measurable yet (the source says why). */
export type Measured = { value: string | null; source: ProgressSource };

export interface GoalMetricSource {
  measure(client: pg.PoolClient, scope: GoalScope): Promise<Measured>;
}

/** Spend actuals for ROI (M03-04 adds entered/imported spend; WHIN-Finance when linked). */
export interface SpendSource {
  /** The spend in the scope, a decimal string in the company's currency; null = none recorded. */
  spent(client: pg.PoolClient, scope: GoalScope): Promise<string | null>;
  /** MF-1: committed and actual per budget line slot of a plan (none recorded: an empty map). */
  spendBySlot?(client: pg.PoolClient, planId: string): Promise<Map<string, { committed: string; actual: string }>>;
}

const PERIOD = `occurred_at >= ($1::date::timestamp AT TIME ZONE $3) AND occurred_at < (($2::date + 1)::timestamp AT TIME ZONE $3)`;

/** Leads: contacts created in the period (not merged away). */
export const contactsCreated: GoalMetricSource = {
  async measure(client, scope) {
    const { rows } = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM contacts.contacts c
        WHERE c.merged_into IS NULL
          AND c.created_at >= ($1::date::timestamp AT TIME ZONE $3) AND c.created_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
          AND ($4::uuid IS NULL OR $4::uuid = ANY(c.brand_ids))`,
      [scope.from, scope.to, scope.timeZone, scope.brandId],
    );
    return { value: rows[0]?.n ?? '0', source: 'mkt_contacts' };
  },
};

function purchases(select: string): Pick<GoalMetricSource, 'measure'> {
  return {
    async measure(client, scope) {
      const { rows } = await client.query<{ v: string | null }>(
        `SELECT ${select} AS v FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
          WHERE e.type = 'purchase' AND e.currency = $5 AND ${PERIOD.replaceAll('occurred_at', 'e.occurred_at')}
            AND ($4::uuid IS NULL OR $4::uuid = ANY(c.brand_ids))`,
        [scope.from, scope.to, scope.timeZone, scope.brandId, scope.currency],
      );
      return { value: normaliseAmount(rows[0]?.v ?? '0'), source: 'mkt_purchases' };
    },
  };
}

/** Won deals: purchases recorded in the period (each purchase is one won deal until M08). */
export const purchaseCount = purchases('count(*)::text');
/** Revenue: the sum of purchases in the company's currency (exact numeric sum). */
export const purchaseRevenue = purchases('coalesce(sum(e.amount), 0)::text');

const notYet = (source: ProgressSource): GoalMetricSource => ({ measure: async () => ({ value: null, source }) });

export const noSpendRecorded: SpendSource = { spent: async () => null };

@Injectable()
export class GoalProgressService {
  private readonly sources = new Map<GoalMetric, GoalMetricSource>([
    ['leads', contactsCreated],
    ['mqls', notYet('lead_stages_later')],
    ['sqls', notYet('lead_stages_later')],
    ['won_deals', purchaseCount],
    ['revenue', purchaseRevenue],
    ['custom', notYet('no_live_source')],
  ]);
  private spend: SpendSource = noSpendRecorded;

  /** A later module (M08, M10) replaces the built-in source of one metric. */
  use(metric: Exclude<GoalMetric, 'roi'>, source: GoalMetricSource): void {
    this.sources.set(metric, source);
  }

  /** M03-04 / WHIN-Finance: where spend actuals come from. */
  useSpend(source: SpendSource): void {
    this.spend = source;
  }

  /** MF-1: spend per budget line slot of a plan, from the spend source. */
  async spendBySlot(client: pg.PoolClient, planId: string): Promise<Map<string, { committed: string; actual: string }>> {
    return (await this.spend.spendBySlot?.(client, planId)) ?? new Map();
  }

  async measure(client: pg.PoolClient, metric: GoalMetric, scope: GoalScope): Promise<Measured> {
    if (metric === 'roi') return this.roi(client, scope);
    return this.sources.get(metric)!.measure(client, scope);
  }

  /** ROI % = (revenue − spend) / spend × 100, to 2 decimals; unknown without spend. */
  private async roi(client: pg.PoolClient, scope: GoalScope): Promise<Measured> {
    const spent = await this.spend.spent(client, scope);
    if (spent === null || toUnits(spent) === 0n) return { value: null, source: 'no_spend_yet' };
    const revenue = await this.sources.get('revenue')!.measure(client, scope);
    if (revenue.value === null) return { value: null, source: revenue.source };
    const spend = toUnits(spent);
    // Percent in ten-thousandths, then cut to 2 decimals.
    const percent = ((toUnits(revenue.value) - spend) * 100n * 10_000n) / spend;
    return { value: fromUnits((percent / 100n) * 100n), source: revenue.source };
  }
}
