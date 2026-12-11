// M08-04: lead scoring. A model per company (and, optionally, per brand) holds fit and behaviour
// rules and the MQL threshold (Settings › Lead scoring). Scores are worked out by
// scoring-rules.ts with the clock passed in (WD-65):
//   - right away for one contact when something happens to it (a form answer through the lead
//     intake, an AI-accepted weight change…);
//   - for everyone when the rules change, and by the recompute job (decay lowers scores over time);
// Each change is kept in scoring.history (before, after, the rules that moved it) and shown on the
// contact. Crossing the threshold marks the contact MQL in that model, marks its open lead MQL (a
// built-in lead is made when it has none) and writes a timeline event and an audit entry. The
// MQL → SQL hand-off itself is M08-05.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { LeadIntakeService } from './lead-intake.service.js';
import { loadActivity, loadFacts } from './scoring-data.js';
import { changesBetween, computeScore, readRules, ruleLabel, type ScoringRule, starterRules } from './scoring-rules.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';
import { registerSubscriber } from '../../eventlog/eventlog.service.js';

/** The recompute job runs this often (decay); disabled under tests (they call recomputeCompany). */
export const SCORING_TICK_MINUTES = 60;
const BATCH = 500;
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';

/** M19-03: the event-log events that can change a lead score (see loadActivity). */
export function scoredEvent(name: string): boolean {
  return ['form.submitted', 'page.viewed', 'purchase.made', 'contact.event_attended', 'contact.event_no_show', 'email.provider_opened', 'email.provider_clicked'].includes(name) || name.endsWith('.opened') || name.endsWith('.clicked');
}

export type ScoringTrigger = 'activity' | 'recompute' | 'rules_changed' | 'decay';

export type ModelRow = {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  name: string;
  mql_threshold: number;
  rules: ScoringRule[];
  version: number;
  last_run_at: Date | null;
  updated_by_name: string;
  updated_at: Date;
};

export type ScoringModel = {
  id: string;
  brand: { id: string; name: string } | null;
  name: string;
  mqlThreshold: number;
  rules: ScoringRule[];
  version: number;
  lastRunAt: string | null;
  updatedBy: string;
  updatedAt: string;
  counts: { scored: number; mql: number };
};

export type ContactScore = {
  model: { id: string; name: string; brand: { id: string; name: string } | null; mqlThreshold: number };
  score: number;
  mql: boolean;
  mqlAt: string | null;
  computedAt: string | null;
  parts: { ruleId: string; label: string; points: number }[];
};

export type ScoreHistoryItem = {
  id: string;
  model: { id: string; name: string };
  before: number;
  after: number;
  changes: { ruleId: string; label: string; before: number; after: number }[];
  trigger: ScoringTrigger;
  becameMql: boolean;
  occurredAt: string;
};

const MODEL_COLUMNS = `m.id, m.brand_id, b.name AS brand_name, m.name, m.mql_threshold, m.rules, m.version, m.last_run_at, m.updated_by_name, m.updated_at`;

@Injectable()
export class ScoringService implements OnModuleInit {
  private readonly logger = new Logger('Scoring');
  private readonly inFlight = new Set<Promise<unknown>>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
  ) {}

  onModuleInit(): void {
    // The in-API scheduler (like the other jobs); never under tests: they call recomputeEverywhere.
    registerLoop({ name: 'leads.scoring', everyMs: SCORING_TICK_MINUTES * 60_000, firstAfterMs: 20_000, run: () => this.recomputeEverywhere() });
    // M19-03: a person's scored actions (opens, clicks, page views, forms, purchases, attendance) from
    // the event log re-score them at once, not only on the hourly recompute.
    registerSubscriber({
      name: 'leads.scoring',
      handle: async (event, client) => {
        if (!event.contactId || !scoredEvent(event.name)) return;
        await this.scoreContact(client, event.tenantId, event.contactId, new Date(), 'activity');
      },
    });
    this.intake.onActivity((client, tenantId, contactId, now) => this.scoreContact(client, tenantId, contactId, now, 'activity'));
    // M21-04: after a merge or unmerge, both people are scored again (their actions moved).
    this.contacts.onMergeChange(async (client, tenantId, contactIds) => {
      for (const contactId of contactIds) await this.scoreContact(client, tenantId, contactId, new Date(), 'recompute');
    });
  }

  // ------------------------------------------------------------------ models (Settings › Lead scoring)

  private visibleModels(company: CompanyContext): { sql: string; params: unknown[] } {
    if (company.brandIds === null) return { sql: 'TRUE', params: [] };
    return { sql: '(m.brand_id IS NULL OR m.brand_id = ANY($1::uuid[]))', params: [company.brandIds] };
  }

  async list(company: CompanyContext): Promise<{ items: ScoringModel[]; canEdit: boolean }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const scope = this.visibleModels(company);
      const { rows } = await client.query<ModelRow>(`SELECT ${MODEL_COLUMNS} FROM scoring.models m LEFT JOIN tenant.brands b ON b.id = m.brand_id WHERE ${scope.sql} ORDER BY m.brand_id NULLS FIRST, m.name`, scope.params);
      const counts = await client.query<{ model_id: string; scored: number; mql: number }>(
        `SELECT model_id, count(*) FILTER (WHERE score > 0)::int AS scored, count(*) FILTER (WHERE mql_at IS NOT NULL)::int AS mql FROM scoring.scores WHERE model_id = ANY($1::uuid[]) GROUP BY model_id`,
        [rows.map((row) => row.id)],
      );
      return { items: rows.map((row) => view(row, counts.rows.find((count) => count.model_id === row.id))), canEdit: can(company, 'company:edit') };
    });
  }

  private async model(client: pg.PoolClient, company: CompanyContext | null, id: string, lock = false): Promise<ModelRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<ModelRow>(`SELECT ${MODEL_COLUMNS} FROM scoring.models m LEFT JOIN tenant.brands b ON b.id = m.brand_id WHERE m.id = $1 ${lock ? 'FOR UPDATE OF m' : ''}`, [id]);
    const row = rows[0];
    if (!row || (company && company.brandIds !== null && row.brand_id && !company.brandIds.includes(row.brand_id))) throw ApiError.notFound();
    return row;
  }

  async get(company: CompanyContext, id: string): Promise<ScoringModel> {
    return this.database.inTenant(company.tenantId, async (client) => view(await this.model(client, company, id)));
  }

  /** POST /v1/scoring/models { brandId?: uuid | null, name, mqlThreshold?, rules? }: rules default to the starter set. */
  async create(company: CompanyContext, body: unknown, now = new Date()): Promise<ScoringModel> {
    const input = objectWithOnly(body, ['brandId', 'name', 'mqlThreshold', 'rules']);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brandId = input.brandId === undefined || input.brandId === null ? null : input.brandId;
      if (brandId !== null) {
        if (!isUuid(brandId) || !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
        if (company.brandIds !== null && !company.brandIds.includes(brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      } else if (company.brandIds !== null) throw ApiError.forbidden();
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const values = readModel({ name: input.name ?? 'Lead score', mqlThreshold: input.mqlThreshold ?? 50, rules: input.rules ?? starterRules(country) });
      const taken = await client.query(`SELECT 1 FROM scoring.models WHERE brand_id IS NOT DISTINCT FROM $1`, [brandId]);
      if (taken.rowCount) throw new ApiError(409, 'scoring_model_exists');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO scoring.models (brand_id, name, mql_threshold, rules, updated_by, updated_by_name, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
        [brandId, values.name, values.mqlThreshold, JSON.stringify(values.rules), company.userId, company.userName, now],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'scoring_model', id: rows[0]!.id, label: values.name }, after: { brandId, mqlThreshold: values.mqlThreshold, rules: values.rules.length } });
      return rows[0]!.id;
    });
    await this.recomputeModel(company.tenantId, id, now, 'rules_changed');
    return this.get(company, id);
  }

  /** PUT /v1/scoring/models/:id { name, mqlThreshold, rules, version }: then everyone is scored again. */
  async update(company: CompanyContext, id: string, body: unknown, now = new Date()): Promise<ScoringModel> {
    const input = objectWithOnly(body, ['name', 'mqlThreshold', 'rules', 'version']);
    const values = readModel(input);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.model(client, company, id, true);
      if (input.version !== undefined && input.version !== before.version) throw new ApiError(409, 'scoring_model_outdated');
      await this.save(client, before, values, now, { userId: company.userId, userName: company.userName });
    });
    await this.recomputeModel(company.tenantId, id, now, 'rules_changed');
    return this.get(company, id);
  }

  /** Saves the model's new values with an audit entry (also used by the AI weights suggestion). */
  async save(client: pg.PoolClient, before: ModelRow, values: { name: string; mqlThreshold: number; rules: ScoringRule[] }, now: Date, by: { userId: string; userName: string }, note: Record<string, string> = {}): Promise<void> {
    await client.query(`UPDATE scoring.models SET name = $2, mql_threshold = $3, rules = $4, version = version + 1, updated_by = $5, updated_by_name = $6, updated_at = $7 WHERE id = $1`, [
      before.id,
      values.name,
      values.mqlThreshold,
      JSON.stringify(values.rules),
      by.userId,
      by.userName,
      now,
    ]);
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'scoring_model', id: before.id, label: values.name },
      before: { name: before.name, mqlThreshold: before.mql_threshold, rules: describeRules(before.rules) },
      after: { name: values.name, mqlThreshold: values.mqlThreshold, rules: describeRules(values.rules), ...note },
    });
  }

  /** The model row for the AI weights suggestion (inside the caller's transaction). */
  modelFor(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<ModelRow> {
    return this.model(client, company, id, lock);
  }

  /** POST /v1/scoring/models/:id/recompute: everyone in the model, now. */
  async recomputeNow(company: CompanyContext, id: string, now = new Date()): Promise<{ scored: number; changed: number; becameMql: number }> {
    await this.database.inTenant(company.tenantId, (client) => this.model(client, company, id));
    const result = await this.recomputeModel(company.tenantId, id, now, 'recompute');
    await this.database.inTenant(company.tenantId, (client) => this.audit.record(client, { action: 'update', record: { type: 'scoring_model', id, label: 'recompute' }, after: { ...result } }));
    return result;
  }

  // ------------------------------------------------------------------ working out scores

  /** The recompute job: every company with a model (decay lowers scores as time passes). */
  async recomputeEverywhere(now = new Date()): Promise<number> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT scoring.companies_with_models() AS id'))).rows);
    let changed = 0;
    for (const { id } of rows) changed += await this.recomputeCompany(id, now);
    return changed;
  }

  async recomputeCompany(tenantId: string, now = new Date()): Promise<number> {
    const ids = await this.database.inTenant(tenantId, async (client) => (await client.query<{ id: string }>('SELECT id FROM scoring.models ORDER BY brand_id NULLS FIRST')).rows.map((row) => row.id));
    let changed = 0;
    for (const id of ids) changed += (await this.recomputeModel(tenantId, id, now, 'recompute')).changed;
    return changed;
  }

  /** Everyone the model covers (active contacts; a brand model: that brand's), in batches. */
  recomputeModel(tenantId: string, modelId: string, now: Date, trigger: ScoringTrigger): Promise<{ scored: number; changed: number; becameMql: number }> {
    const run = this.runRecompute(tenantId, modelId, now, trigger);
    this.inFlight.add(run);
    void run.catch(() => undefined).finally(() => this.inFlight.delete(run));
    return run;
  }

  /** Resolves when every recompute started so far has ended (tests and shutdown wait on it). */
  async idle(): Promise<void> {
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  private async runRecompute(tenantId: string, modelId: string, now: Date, trigger: ScoringTrigger): Promise<{ scored: number; changed: number; becameMql: number }> {
    const total = { scored: 0, changed: 0, becameMql: 0 };
    let after = 0n;
    for (;;) {
      const done = await this.database.inTenant(tenantId, async (client) => {
        const model = await this.model(client, null, modelId);
        const { rows } = await client.query<{ id: string; seq: string }>(
          `SELECT id, seq FROM contacts.contacts WHERE status = 'active' AND erased_at IS NULL AND merged_into IS NULL AND seq > $1 AND ($2::uuid IS NULL OR $2::uuid = ANY(brand_ids)) ORDER BY seq LIMIT ${BATCH}`,
          [after.toString(), model.brand_id],
        );
        if (!rows.length) {
          await client.query('UPDATE scoring.models SET last_run_at = $2 WHERE id = $1', [modelId, now]);
          return true;
        }
        after = BigInt(rows.at(-1)!.seq);
        const result = await this.scoreMany(client, model, rows.map((row) => row.id), now, trigger);
        total.scored += rows.length;
        total.changed += result.changed;
        total.becameMql += result.becameMql;
        return rows.length < BATCH;
      });
      if (done) break;
    }
    return total;
  }

  /** One contact in every model that covers it (the lead intake calls this inside its transaction). */
  async scoreContact(client: pg.PoolClient, _tenantId: string, contactId: string, now: Date, trigger: ScoringTrigger): Promise<void> {
    const { rows } = await client.query<ModelRow>(
      `SELECT ${MODEL_COLUMNS} FROM scoring.models m LEFT JOIN tenant.brands b ON b.id = m.brand_id
        WHERE m.brand_id IS NULL OR m.brand_id = ANY((SELECT brand_ids FROM contacts.contacts WHERE id = $1)::uuid[]) ORDER BY m.brand_id NULLS FIRST`,
      [contactId],
    );
    for (const model of rows) await this.scoreMany(client, model, [contactId], now, trigger);
  }

  private async scoreMany(client: pg.PoolClient, model: ModelRow, contactIds: string[], now: Date, trigger: ScoringTrigger): Promise<{ changed: number; becameMql: number }> {
    const facts = await loadFacts(client, contactIds);
    const events = await loadActivity(client, contactIds, now);
    const stored = await client.query<{ contact_id: string; score: number; parts: Record<string, number>; mql_at: Date | null }>(
      'SELECT contact_id, score, parts, mql_at FROM scoring.scores WHERE model_id = $1 AND contact_id = ANY($2::uuid[]) FOR UPDATE',
      [model.id, contactIds],
    );
    let changed = 0;
    let becameMql = 0;
    const touched: string[] = [];
    for (const contactId of contactIds) {
      const fact = facts.get(contactId);
      if (!fact) continue;
      const result = computeScore(model.rules, fact, events.get(contactId) ?? [], now);
      const previous = stored.rows.find((row) => row.contact_id === contactId);
      const before = previous?.score ?? 0;
      const crossing = !previous?.mql_at && result.score >= model.mql_threshold;
      const sameParts = JSON.stringify(sortedParts(previous?.parts ?? {})) === JSON.stringify(sortedParts(result.parts));
      if (previous && sameParts && previous.score === result.score && !crossing) continue;
      await client.query(
        `INSERT INTO scoring.scores (contact_id, model_id, score, parts, computed_at, mql_at) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (contact_id, model_id) DO UPDATE SET score = EXCLUDED.score, parts = EXCLUDED.parts, computed_at = EXCLUDED.computed_at, mql_at = coalesce(scoring.scores.mql_at, EXCLUDED.mql_at)`,
        [contactId, model.id, result.score, JSON.stringify(result.parts), now, crossing ? now : null],
      );
      touched.push(contactId);
      if (before === result.score && !crossing) continue;
      const changes = changesBetween(model.rules, previous?.parts ?? {}, result.parts);
      const shown: ScoringTrigger = trigger === 'recompute' && result.score < before && changes.every((change) => Math.abs(change.after) <= Math.abs(change.before)) ? 'decay' : trigger;
      await client.query(
        `INSERT INTO scoring.history (contact_id, model_id, score_before, score_after, changes, trigger, became_mql, occurred_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [contactId, model.id, before, result.score, JSON.stringify(changes), shown, crossing, now],
      );
      changed++;
      if (crossing) {
        becameMql++;
        await this.markMql(client, model, contactId, result.score, now);
      }
    }
    if (touched.length) await this.syncLeadScores(client, touched);
    return { changed, becameMql };
  }

  /** The contact crossed the threshold: its open lead becomes MQL (a built-in lead is made when there is none). */
  private async markMql(client: pg.PoolClient, model: ModelRow, contactId: string, score: number, now: Date): Promise<void> {
    await this.events.record(client, { contactId, type: 'lead_mql', occurredAt: now, summary: { model: model.name, score, threshold: model.mql_threshold }, source: 'scoring' });
    const leads = await client.query<{ id: string }>(
      `SELECT r.id FROM pipeline.records r
        WHERE r.kind = 'lead' AND r.contact_id = $1 AND r.status IN ('new', 'working', 'qualified') AND r.mql_at IS NULL
          AND ($2::uuid IS NULL OR r.brand_id = $2) ORDER BY r.created_at DESC`,
      [contactId, model.brand_id],
    );
    let leadIds = leads.rows.map((row) => row.id);
    if (!leadIds.length) {
      const open = await client.query(`SELECT 1 FROM pipeline.records WHERE kind = 'lead' AND contact_id = $1 AND status IN ('new', 'working', 'qualified') AND ($2::uuid IS NULL OR brand_id = $2)`, [contactId, model.brand_id]);
      if (!open.rowCount) {
        const made = await this.intake.leadForMql(client, { contactId, brandId: model.brand_id, title: model.name, now });
        if (made) leadIds = [made];
      }
    }
    if (leadIds.length) await client.query(`UPDATE pipeline.records SET mql_at = $2, stage = CASE WHEN stage = 'new' THEN 'mql' ELSE stage END, updated_at = $2 WHERE id = ANY($1::uuid[]) AND mql_at IS NULL`, [leadIds, now]);
    await this.audit.record(client, {
      action: 'update',
      actor: SYSTEM,
      record: { type: 'lead_score', id: contactId, label: model.name },
      after: { contactId, modelId: model.id, score, mqlThreshold: model.mql_threshold, mql: true, leads: leadIds.join(', ') },
    });
    // M08-05: the pipeline's MQL step (timeline, automatic hand-off to sales when its rules hold).
    if (leadIds.length) await this.intake.markedMql(client, (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id, leadIds, now);
  }

  /** A lead's score: the score in its brand's model, else in the company model. */
  private async syncLeadScores(client: pg.PoolClient, contactIds: string[]): Promise<void> {
    await client.query(
      `UPDATE pipeline.records r SET score = s.score
         FROM scoring.scores s
        WHERE r.kind = 'lead' AND r.contact_id = ANY($1::uuid[]) AND s.contact_id = r.contact_id
          AND s.model_id = (SELECT m.id FROM scoring.models m WHERE m.brand_id = r.brand_id OR m.brand_id IS NULL ORDER BY m.brand_id NULLS LAST LIMIT 1)
          AND r.score IS DISTINCT FROM s.score`,
      [contactIds],
    );
  }

  // ------------------------------------------------------------------ the contact page

  /** GET /v1/contacts/:id/score: the score in each model and the history (contacts:view; Agency: their brands). */
  async forContact(company: CompanyContext, contactId: string): Promise<{ items: ContactScore[]; history: ScoreHistoryItem[] }> {
    const contact = await this.contacts.get(company, contactId);
    return this.database.inTenant(company.tenantId, async (client) => {
      const scope = this.visibleModels(company);
      const offset = scope.params.length;
      const { rows } = await client.query<ModelRow & { score: number | null; parts: Record<string, number> | null; mql_at: Date | null; computed_at: Date | null }>(
        `SELECT ${MODEL_COLUMNS}, s.score, s.parts, s.mql_at, s.computed_at FROM scoring.models m LEFT JOIN tenant.brands b ON b.id = m.brand_id
           LEFT JOIN scoring.scores s ON s.model_id = m.id AND s.contact_id = $${offset + 1}
          WHERE ${scope.sql} AND (m.brand_id IS NULL OR m.brand_id = ANY($${offset + 2}::uuid[])) ORDER BY m.brand_id NULLS FIRST`,
        [...scope.params, contact.id, contact.brandIds],
      );
      const history = await client.query<{ id: string; model_id: string; model_name: string; score_before: number; score_after: number; changes: ScoreHistoryItem['changes']; trigger: ScoringTrigger; became_mql: boolean; occurred_at: Date }>(
        `SELECT h.id, h.model_id, m.name AS model_name, h.score_before, h.score_after, h.changes, h.trigger, h.became_mql, h.occurred_at
           FROM scoring.history h JOIN scoring.models m ON m.id = h.model_id WHERE h.contact_id = $1 AND h.model_id = ANY($2::uuid[]) ORDER BY h.seq DESC LIMIT 50`,
        [contact.id, rows.map((row) => row.id)],
      );
      return {
        items: rows.map((row) => ({
          model: { id: row.id, name: row.name, brand: row.brand_id ? { id: row.brand_id, name: row.brand_name ?? '' } : null, mqlThreshold: row.mql_threshold },
          score: row.score ?? 0,
          mql: !!row.mql_at,
          mqlAt: row.mql_at?.toISOString() ?? null,
          computedAt: row.computed_at?.toISOString() ?? null,
          parts: Object.entries(row.parts ?? {}).map(([ruleId, points]) => ({ ruleId, label: ruleLabel(row.rules.find((rule) => rule.id === ruleId)) || ruleId, points })),
        })),
        history: history.rows.map((row) => ({
          id: row.id,
          model: { id: row.model_id, name: row.model_name },
          before: row.score_before,
          after: row.score_after,
          changes: row.changes,
          trigger: row.trigger,
          becameMql: row.became_mql,
          occurredAt: row.occurred_at.toISOString(),
        })),
      };
    });
  }
}

function sortedParts(parts: Record<string, number>): [string, number][] {
  return Object.entries(parts).sort(([a], [b]) => a.localeCompare(b));
}

/** Name, threshold and rules from a body (every problem at once). */
export function readModel(input: Record<string, unknown>): { name: string; mqlThreshold: number; rules: ScoringRule[] } {
  const problems = [];
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) problems.push({ field: 'name', code: 'field_required' as const });
  else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' as const });
  const threshold = input.mqlThreshold;
  if (typeof threshold !== 'number' || !Number.isInteger(threshold) || threshold < 1 || threshold > 1000) problems.push({ field: 'mqlThreshold', code: 'scoring_threshold_invalid' as const });
  const { rules, problems: ruleProblems } = readRules(input.rules);
  problems.push(...ruleProblems);
  if (problems.length) throw ApiError.invalidFields(problems);
  return { name, mqlThreshold: threshold as number, rules };
}

/** "country equals AE: +10; form_submitted: +20 (cap 40)" for the audit log. */
export function describeRules(rules: ScoringRule[]): string {
  return rules
    .map((rule) => `${ruleLabel(rule)}: ${rule.points > 0 ? '+' : ''}${rule.points}${rule.kind === 'behaviour' ? ` (cap ${rule.cap})` : ''}`)
    .join('; ')
    .slice(0, 1900);
}

function view(row: ModelRow, counts?: { scored: number; mql: number }): ScoringModel {
  return {
    id: row.id,
    brand: row.brand_id ? { id: row.brand_id, name: row.brand_name ?? '' } : null,
    name: row.name,
    mqlThreshold: row.mql_threshold,
    rules: row.rules,
    version: row.version,
    lastRunAt: row.last_run_at?.toISOString() ?? null,
    updatedBy: row.updated_by_name,
    updatedAt: row.updated_at.toISOString(),
    counts: { scored: counts?.scored ?? 0, mql: counts?.mql ?? 0 },
  };
}
