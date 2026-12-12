// M26-07: decision speed and uplift against control (WD-357). Only measured figures: decision times
// recorded by every decision; uplift from the decisions' outcomes (purchases within 7 days), the
// personalised group against the always-on control group, with a 95% interval. With fewer than 100
// people in either group or fewer than 10 buyers it says what is missing; uplift is called proven only
// when the whole interval is above zero.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import type { CompanyContext } from '../identity/session-context.js';
import { visibleBrand } from './blocks.service.js';
import { difference } from './ladder-rules.js';

export const KINDS = ['block', 'offer', 'recommendation', 'page', 'discount'] as const;
export const SPEED_LIMIT_MS = 100;
export const MIN_PEOPLE = 100;
export const MIN_BUYERS = 10;
/** The uplift reads the decisions of this many days (bounded; WD-390). */
export const UPLIFT_DAYS = 90;

type Group = { people: number; buyers: number; revenue: number };

export function upliftOf(personal: Group, control: Group) {
  const rate = (group: Group) => (group.people ? Math.round((group.buyers / group.people) * 10000) / 10000 : null);
  const perPerson = (group: Group) => (group.people ? Math.round((group.revenue / group.people) * 100) / 100 : null);
  const missing: { what: 'personal' | 'control' | 'buyers'; have: number; need: number }[] = [];
  if (personal.people < MIN_PEOPLE) missing.push({ what: 'personal', have: personal.people, need: MIN_PEOPLE });
  if (control.people < MIN_PEOPLE) missing.push({ what: 'control', have: control.people, need: MIN_PEOPLE });
  if (personal.buyers + control.buyers < MIN_BUYERS) missing.push({ what: 'buyers', have: personal.buyers + control.buyers, need: MIN_BUYERS });
  const figures = {
    personal: { ...personal, rate: rate(personal), revenuePerPerson: perPerson(personal) },
    control: { ...control, rate: rate(control), revenuePerPerson: perPerson(control) },
  };
  if (missing.length) return { status: 'not_enough_data' as const, missing, difference: null, ...figures };
  const diff = difference({ people: personal.people, bought: personal.buyers }, { people: control.people, bought: control.buyers })!;
  return { status: diff.low > 0 ? ('proven' as const) : ('not_proven' as const), missing, difference: diff, ...figures };
}

@Injectable()
export class ResultsService {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** GET /v1/personal/results (campaigns:view): speed per kind (7 days) and uplift per subject. */
  async overview(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const from = new Date(now.getTime() - 7 * 86_400_000);
      const speed = (
        await client.query<{ kind: string; count: number; p50: number | null; p95: number | null; p99: number | null; under: number }>(
          `SELECT kind, count(*)::int AS count,
                  percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms)::float AS p50,
                  percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)::float AS p95,
                  percentile_cont(0.99) WITHIN GROUP (ORDER BY latency_ms)::float AS p99,
                  count(*) FILTER (WHERE latency_ms < $2)::int AS under
             FROM personal.decisions WHERE decided_at >= $1 AND channel <> 'speed_test' GROUP BY kind`,
          [from, SPEED_LIMIT_MS],
        )
      ).rows;
      const round = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);
      const kinds = KINDS.map((kind) => {
        const row = speed.find((item) => item.kind === kind);
        return { kind, count: row?.count ?? 0, p50: round(row?.p50 ?? null), p95: round(row?.p95 ?? null), p99: round(row?.p99 ?? null), underShare: row?.count ? Math.round((row.under / row.count) * 1000) / 1000 : null };
      });
      // One person counts once per subject and group (their first measured decision decides the group),
      // from the decisions of the last UPLIFT_DAYS only.
      const groups = (
        await client.query<{ kind: string; subject_id: string; brand_id: string | null; arm: string; people: number; buyers: number; revenue: string }>(
          `WITH firsts AS (
             SELECT DISTINCT ON (kind, subject_id, contact_id) kind, subject_id, brand_id, contact_id, arm, converted_at, revenue
               FROM personal.decisions
              WHERE decided_at >= $1 AND evaluated_at IS NOT NULL AND contact_id IS NOT NULL AND arm IN ('personal', 'control') AND channel IN ('email', 'sdk')
              ORDER BY kind, subject_id, contact_id, decided_at)
           SELECT kind, subject_id, max(brand_id::text) AS brand_id, arm, count(*)::int AS people, count(converted_at)::int AS buyers, coalesce(sum(revenue), 0)::text AS revenue
             FROM firsts GROUP BY kind, subject_id, arm`,
          [new Date(now.getTime() - UPLIFT_DAYS * 86_400_000)],
        )
      ).rows.filter((row) => visibleBrand(company, row.brand_id));
      const names = new Map<string, string>();
      const add = async (sql: string) => {
        for (const row of (await client.query<{ id: string; name: string }>(sql)).rows) names.set(row.id, row.name);
      };
      await add('SELECT id, name FROM personal.blocks');
      await add(`SELECT id, 'offer_' || key AS name FROM personal.offer_slots`);
      await add(`SELECT id, 'reco_top' AS name FROM personal.reco_settings`);
      await add('SELECT id, name FROM personal.placements');
      await add('SELECT id, name FROM personal.discount_ladders');
      const subjects = new Map<string, { kind: string; subjectId: string; personal: Group; control: Group }>();
      for (const row of groups) {
        const key = `${row.kind}:${row.subject_id}`;
        const subject = subjects.get(key) ?? { kind: row.kind, subjectId: row.subject_id, personal: { people: 0, buyers: 0, revenue: 0 }, control: { people: 0, buyers: 0, revenue: 0 } };
        subject[row.arm as 'personal' | 'control'] = { people: row.people, buyers: row.buyers, revenue: Number(row.revenue) };
        subjects.set(key, subject);
      }
      const uplift = [...subjects.values()]
        .map((subject) => ({ kind: subject.kind, subjectId: subject.subjectId, name: names.get(subject.subjectId) ?? null, ...upliftOf(subject.personal, subject.control) }))
        .sort((a, b) => KINDS.indexOf(a.kind as (typeof KINDS)[number]) - KINDS.indexOf(b.kind as (typeof KINDS)[number]) || String(a.name).localeCompare(String(b.name)));
      return { limitMs: SPEED_LIMIT_MS, minPeople: MIN_PEOPLE, minBuyers: MIN_BUYERS, upliftDays: UPLIFT_DAYS, kinds, uplift };
    });
  }
}
