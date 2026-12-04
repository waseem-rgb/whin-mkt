// M17-03: predictive lead and churn scores (WD-221, WD-222). Per company and kind:
//  - conversion: open leads, from the company's closed leads (won = 1, lost / rejected = 0) — the
//    pipeline holds WHIN-MKT's own leads and, when WHIN-CRM is linked, the ones it syncs;
//  - churn: customers (a purchase in the last two years), from the customers of 90 days ago who did
//    / did not buy again in the 90 days since.
// Only contacts whose PROFILING consent is given are trained on, scored or shown; a score goes
// when the consent goes (next scoring) and segments check the consent themselves. The model is
// retrained every 30 days, and at once when the drift check finds a large shift (an Inbox notice
// tells the people with scores:train). Every score keeps its top reasons.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import { SegmentsService } from '../segments/segments.service.js';
import { CATALOGUE_SEGMENT_SQL, scoreRules, SEGMENT_NAMES } from './autopilot-rules.js';
import { driftOf, type Example, FEATURES, MIN_EXAMPLES, type FeatureValues, type ModelMetrics, type ModelParams, RETRAIN_DAYS, SCORE_KINDS, type ScoreKind, scoreOf, train } from './predict-rules.js';

export const DRIFT_NOTICE_TYPE = 'predict.model-drift';
const BATCH = 500;
const DAY_MS = 86_400_000;
export const DRIFT_RETRAIN_MIN_DAYS = 7;

/** The latest profiling consent is "given" (contacts.contacts c). */
const PROFILING_GIVEN = `coalesce((SELECT r.status FROM contacts.consent_records r WHERE r.contact_id = c.id AND r.purpose = 'profiling' ORDER BY r.occurred_at DESC, r.seq DESC LIMIT 1) = 'given', false)`;
const USABLE = `c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL AND ${PROFILING_GIVEN}`;
const ENGAGEMENT = `('message_opened', 'message_clicked', 'page_visit', 'page_view', 'site_event', 'form_submitted', 'purchase', 'event_attended', 'event_checked_in', 'survey_answered', 'lead_received')`;

type ModelRow = { id: string; kind: ScoreKind; version: number; method: 'trained' | 'starter'; trigger: string; params: ModelParams; metrics: ModelMetrics; drift: Record<string, unknown> | null; trained_at: Date; trained_by_name: string };

@Injectable()
export class ScoresService implements OnModuleInit {
  private readonly logger = new Logger('Scores');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(DRIFT_NOTICE_TYPE, {
      permission: 'scores:train',
      notice: true,
      describe: {
        name: { en: 'Score model retrained', ar: 'أُعيد تدريب نموذج الدرجات', hi: 'स्कोर मॉडल फिर से ट्रेन हुआ' },
        fields: {
          kind: { en: 'Score', ar: 'الدرجة', hi: 'स्कोर' },
          feature: { en: 'Most changed signal', ar: 'الإشارة الأكثر تغيرًا', hi: 'सबसे ज़्यादा बदला संकेत' },
          psi: { en: 'Shift (PSI)', ar: 'مقدار التحول (PSI)', hi: 'बदलाव (PSI)' },
        },
        reasons: {
          predict_drift_high: {
            en: 'The people scored now behave quite differently from the people the model learnt from, so it was retrained at once.',
            ar: 'يتصرف الأشخاص الذين تُحسب درجاتهم الآن بشكل مختلف كثيرًا عمّن تعلّم منهم النموذج، لذلك أُعيد تدريبه فورًا.',
            hi: 'अभी स्कोर किए जा रहे लोग उन लोगों से काफ़ी अलग व्यवहार कर रहे हैं जिनसे मॉडल ने सीखा था, इसलिए उसे तुरंत फिर से ट्रेन किया गया।',
          },
        },
      },
      onApproved: async (client, request) => {
        await client.query('UPDATE inbox.requests SET applied_at = now() WHERE id = $1', [request.id]);
      },
    });
  }

  // ------------------------------------------------------------------ features and examples

  /** The behaviour features of each (key, contact, as of) — see predict-rules.ts for what is (not) used. */
  async features(client: pg.PoolClient, items: { key: string; contactId: string; asOf: Date }[]): Promise<Map<string, FeatureValues>> {
    const out = new Map<string, FeatureValues>();
    for (let index = 0; index < items.length; index += BATCH) {
      const chunk = items.slice(index, index + BATCH);
      const { rows } = await client.query<{ key: string; as_of: Date; last_any: Date | null; opens: number; clicks: number; visits: number; forms: number; purchases: number; last_purchase: Date | null; attended: number; replies: number; category: string | null }>(
        `SELECT u.key, u.as_of, ev.last_any, ev.opens, ev.clicks, ev.visits, ev.forms, ev.purchases, ev.last_purchase, ev.attended, rp.replies, sv.category
           FROM unnest($1::text[], $2::uuid[], $3::timestamptz[]) AS u(key, contact_id, as_of)
           LEFT JOIN LATERAL (
             SELECT max(e.occurred_at) FILTER (WHERE e.type IN ${ENGAGEMENT}) AS last_any,
                    count(*) FILTER (WHERE e.type = 'message_opened' AND e.channel = 'email' AND e.occurred_at > u.as_of - interval '90 days')::int AS opens,
                    count(*) FILTER (WHERE e.type = 'message_clicked' AND e.occurred_at > u.as_of - interval '90 days')::int AS clicks,
                    count(*) FILTER (WHERE e.type IN ('page_visit', 'page_view') AND e.occurred_at > u.as_of - interval '30 days')::int AS visits,
                    count(*) FILTER (WHERE e.type = 'form_submitted' AND e.occurred_at > u.as_of - interval '90 days')::int AS forms,
                    count(*) FILTER (WHERE e.type = 'purchase' AND e.occurred_at > u.as_of - interval '365 days')::int AS purchases,
                    max(e.occurred_at) FILTER (WHERE e.type = 'purchase') AS last_purchase,
                    count(*) FILTER (WHERE e.type = 'event_attended' AND e.occurred_at > u.as_of - interval '365 days')::int AS attended
               FROM contacts.events e WHERE e.contact_id = u.contact_id AND e.occurred_at <= u.as_of AND e.occurred_at > u.as_of - interval '730 days') ev ON true
           LEFT JOIN LATERAL (
             SELECT count(*)::int AS replies FROM messaging.inbound_messages i WHERE i.contact_id = u.contact_id AND i.received_at <= u.as_of AND i.received_at > u.as_of - interval '90 days') rp ON true
           LEFT JOIN LATERAL (
             SELECT r.category FROM surveys.responses r WHERE r.contact_id = u.contact_id AND r.submitted_at <= u.as_of AND r.category IS NOT NULL ORDER BY r.submitted_at DESC LIMIT 1) sv ON true`,
        [chunk.map((item) => item.key), chunk.map((item) => item.contactId), chunk.map((item) => item.asOf)],
      );
      for (const row of rows) {
        const days = (at: Date | null, cap: number) => (at ? Math.min(cap, Math.floor((row.as_of.getTime() - at.getTime()) / DAY_MS)) : cap);
        out.set(row.key, {
          recencyDays: days(row.last_any, 365),
          emailOpens90: row.opens ?? 0,
          clicks90: row.clicks ?? 0,
          visits30: row.visits ?? 0,
          forms90: row.forms ?? 0,
          replies90: row.replies ?? 0,
          purchases365: row.purchases ?? 0,
          daysSincePurchase: days(row.last_purchase, 730),
          eventsAttended365: row.attended ?? 0,
          detractor: row.category === 'detractor' ? 1 : 0,
          promoter: row.category === 'promoter' ? 1 : 0,
        });
      }
    }
    return out;
  }

  /** The outcomes a model learns from (only people with profiling consent). */
  async examples(client: pg.PoolClient, kind: ScoreKind, now: Date): Promise<Example[]> {
    let rows: { key: string; contact_id: string; as_of: Date; label: 0 | 1 }[];
    if (kind === 'conversion') {
      rows = (
        await client.query<{ key: string; contact_id: string; as_of: Date; label: 0 | 1 }>(
          `SELECT r.id::text AS key, r.contact_id, least(coalesce(r.closed_at, r.updated_at), r.created_at + interval '7 days') AS as_of,
                  CASE WHEN r.status = 'won' THEN 1 ELSE 0 END AS label
             FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id
            WHERE r.kind = 'lead' AND r.status IN ('won', 'lost', 'rejected') AND r.created_at > $1::timestamptz - interval '730 days' AND ${USABLE}`,
          [now],
        )
      ).rows;
    } else {
      rows = (
        await client.query<{ key: string; contact_id: string; as_of: Date; label: 0 | 1 }>(
          `SELECT c.id::text AS key, c.id AS contact_id, $1::timestamptz - interval '90 days' AS as_of,
                  CASE WHEN EXISTS (SELECT 1 FROM contacts.events e WHERE e.contact_id = c.id AND e.type = 'purchase' AND e.occurred_at > $1::timestamptz - interval '90 days' AND e.occurred_at <= $1) THEN 0 ELSE 1 END AS label
             FROM contacts.contacts c
            WHERE ${USABLE}
              AND EXISTS (SELECT 1 FROM contacts.events e WHERE e.contact_id = c.id AND e.type = 'purchase' AND e.occurred_at <= $1::timestamptz - interval '90 days' AND e.occurred_at > $1::timestamptz - interval '820 days')`,
          [now],
        )
      ).rows;
    }
    const values = await this.features(client, rows.map((row) => ({ key: row.key, contactId: row.contact_id, asOf: row.as_of })));
    return rows.map((row) => ({ id: row.key, values: values.get(row.key)!, label: row.label }));
  }

  /** Who is scored now: open leads (conversion), customers of the last two years (churn); profiling consent given. */
  private async population(client: pg.PoolClient, kind: ScoreKind, now: Date): Promise<string[]> {
    const sql =
      kind === 'conversion'
        ? `SELECT DISTINCT c.id FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.kind = 'lead' AND r.status NOT IN ('won', 'lost', 'rejected') AND ${USABLE}`
        : `SELECT c.id FROM contacts.contacts c WHERE ${USABLE} AND EXISTS (SELECT 1 FROM contacts.events e WHERE e.contact_id = c.id AND e.type = 'purchase' AND e.occurred_at <= $1 AND e.occurred_at > $1::timestamptz - interval '730 days')`;
    return (await client.query<{ id: string }>(sql, kind === 'conversion' ? [] : [now])).rows.map((row) => row.id);
  }

  private async activeModel(client: pg.PoolClient, kind: ScoreKind): Promise<ModelRow | null> {
    return (await client.query<ModelRow>(`SELECT id, kind, version, method, trigger, params, metrics, drift, trained_at, trained_by_name FROM predict.models WHERE kind = $1 AND status = 'active'`, [kind])).rows[0] ?? null;
  }

  // ------------------------------------------------------------------ training and scoring

  /** Trains a new version (or the starter model), makes it active and scores everyone with it. */
  async retrain(tenantId: string, kind: ScoreKind, trigger: 'first' | 'schedule' | 'manual' | 'drift', by: CompanyContext | null, now = new Date()): Promise<ModelRow> {
    const model = await this.database.inTenant(tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext(app.current_tenant_id()::text || ':predict:' || $1))`, [kind]);
      const examples = await this.examples(client, kind, now);
      const result = train(kind, examples);
      const previous = await this.activeModel(client, kind);
      await client.query(`UPDATE predict.models SET status = 'retired' WHERE kind = $1 AND status = 'active'`, [kind]);
      const version = ((await client.query<{ v: number }>(`SELECT coalesce(max(version), 0)::int AS v FROM predict.models WHERE kind = $1`, [kind])).rows[0]!.v ?? 0) + 1;
      const inserted = (
        await client.query<ModelRow>(
          `INSERT INTO predict.models (kind, version, status, method, trigger, params, metrics, trained_at, trained_by, trained_by_name)
           VALUES ($1, $2, 'active', $3, $4, $5, $6, $7, $8, $9) RETURNING id, kind, version, method, trigger, params, metrics, drift, trained_at, trained_by_name`,
          [kind, version, result.method, trigger, JSON.stringify(result.params), JSON.stringify(result.metrics), now, by?.userId ?? null, by?.userName ?? ''],
        )
      ).rows[0]!;
      await this.audit.record(client, {
        action: previous ? 'update' : 'create',
        actor: by ? undefined : SYSTEM,
        record: { type: 'prediction_model', id: inserted.id, label: `${kind} v${version}` },
        before: previous ? { version: previous.version, method: previous.method } : null,
        after: { version, method: result.method, trigger, examples: result.metrics.examples, positives: result.metrics.positives, auc: result.metrics.auc },
      });
      return inserted;
    });
    await this.rescore(tenantId, kind, now, { skipDrift: true });
    return model;
  }

  /**
   * Scores everyone in the population with the active model (people who left it — consent gone,
   * erased, no longer a lead or customer — lose their score), then checks drift. Returns the drift level.
   */
  async rescore(tenantId: string, kind: ScoreKind, now = new Date(), options: { skipDrift?: boolean } = {}): Promise<string> {
    const outcome = await this.database.inTenant(tenantId, async (client) => {
      const model = await this.activeModel(client, kind);
      if (!model) return { level: 'unknown', model: null as ModelRow | null, drift: null as ReturnType<typeof driftOf> | null };
      const ids = await this.population(client, kind, now);
      const values = await this.features(client, ids.map((id) => ({ key: id, contactId: id, asOf: now })));
      await client.query(`DELETE FROM predict.scores WHERE kind = $1 AND NOT (contact_id = ANY($2::uuid[]))`, [kind, ids]);
      for (let index = 0; index < ids.length; index += BATCH) {
        const chunk = ids.slice(index, index + BATCH);
        const scored = chunk.map((id) => scoreOf(model.params, values.get(id)!));
        await client.query(
          `INSERT INTO predict.scores (contact_id, kind, score, band, reasons, model_id, computed_at)
           SELECT u.id, $2, u.score, u.band, u.reasons::jsonb, $3, $4 FROM unnest($1::uuid[], $5::int[], $6::text[], $7::text[]) AS u(id, score, band, reasons)
           ON CONFLICT (tenant_id, contact_id, kind) DO UPDATE SET score = excluded.score, band = excluded.band, reasons = excluded.reasons, model_id = excluded.model_id, computed_at = excluded.computed_at`,
          [chunk, kind, model.id, now, scored.map((one) => one.score), scored.map((one) => one.band), scored.map((one) => JSON.stringify(one.reasons))],
        );
      }
      // Drift is only measured against a model that learnt from enough outcomes (a starter model with a handful has no fair baseline).
      const drift = model.metrics.examples >= MIN_EXAMPLES ? driftOf(model.params, [...values.values()]) : { level: 'unknown' as const, worst: null, psi: {}, people: ids.length };
      await client.query(`UPDATE predict.models SET drift = $2 WHERE id = $1`, [model.id, JSON.stringify({ ...drift, at: now.toISOString() })]);
      return { level: drift.level, model, drift };
    });
    // Segments built on scores follow the new scores.
    const segmentIds = await this.database.inTenant(tenantId, async (client) => (await client.query<{ id: string }>(`SELECT id FROM segments.segments WHERE kind = 'segment' AND status = 'active' AND rules::text LIKE '%"type": "score"%'`)).rows.map((row) => row.id));
    for (const id of segmentIds) await this.segments.recompute(tenantId, id, { events: true }).catch((error: Error) => this.logger.warn(`Score segment recompute failed: ${error.message.split('\n')[0]}`));
    // A large drift retrains at once — but not more than once a week (a population that simply differs would otherwise retrain daily).
    if (outcome.level === 'high' && !options.skipDrift && outcome.model && now.getTime() - outcome.model.trained_at.getTime() >= DRIFT_RETRAIN_MIN_DAYS * DAY_MS) {
      await this.retrain(tenantId, kind, 'drift', null, now);
      await this.database.inTenant(tenantId, async (client) => {
        const owner = (await client.query<{ id: string; name: string }>(`SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = app.current_tenant_id() AND m.role = 'owner' ORDER BY m.created_at, u.id LIMIT 1`)).rows[0];
        if (!owner) return;
        await this.inbox.raise(client, {
          type: DRIFT_NOTICE_TYPE,
          title: kind === 'churn' ? 'Churn score model retrained after a large shift' : 'Conversion score model retrained after a large shift',
          record: { type: 'prediction_model', id: outcome.model!.id, label: `${kind} v${outcome.model!.version}` },
          requestedBy: { type: 'agent', agentName: 'Lead agent', onBehalfOf: { id: owner.id, name: owner.name } },
          after: { kind, feature: outcome.drift?.worst ?? '', psi: outcome.drift?.worst ? (outcome.drift.psi[outcome.drift.worst] ?? '') : '' },
          reasons: [{ code: 'predict_drift_high' }],
          risk: 'low',
        });
      });
    }
    return outcome.level;
  }

  /**
   * The daily run of one company: a first model when there is none, a retrain when the model is 30
   * days old (monthly), otherwise new scores and the drift check (a large drift retrains at once).
   */
  async runCompany(tenantId: string, now = new Date()): Promise<void> {
    for (const kind of SCORE_KINDS) {
      const model = await this.database.inTenant(tenantId, (client) => this.activeModel(client, kind));
      if (!model) await this.retrain(tenantId, kind, 'first', null, now);
      else if (now.getTime() - model.trained_at.getTime() >= RETRAIN_DAYS * DAY_MS) await this.retrain(tenantId, kind, 'schedule', null, now);
      else await this.rescore(tenantId, kind, now);
    }
  }

  /** Whether a company's scores are due (none yet, or the last scoring is a day old). */
  async due(tenantId: string, now: Date): Promise<boolean> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ kind: string; at: string | null }>(`SELECT kind, drift ->> 'at' AS at FROM predict.models WHERE status = 'active'`);
      if (rows.length < SCORE_KINDS.length) return true;
      return rows.some((row) => !row.at || now.getTime() - Date.parse(row.at) >= DAY_MS);
    });
  }

  // ------------------------------------------------------------------ the API

  private modelView(model: ModelRow | null) {
    if (!model) return null;
    const importance = model.params.features
      .map((feature) => ({ feature, weight: Math.round((model.params.weights[feature] ?? 0) * 100) / 100 }))
      .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight) || a.feature.localeCompare(b.feature));
    return {
      id: model.id,
      version: model.version,
      method: model.method,
      trigger: model.trigger,
      trainedAt: model.trained_at.toISOString(),
      trainedBy: model.trained_by_name || null,
      nextRetrainOn: new Date(model.trained_at.getTime() + RETRAIN_DAYS * DAY_MS).toISOString().slice(0, 10),
      metrics: model.metrics,
      drift: model.drift,
      importance,
    };
  }

  /** GET /v1/scores: each model (how it was made, how good, drift, what matters), the bands, the top people (with contacts:view). */
  async overview(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const out = [];
      for (const kind of SCORE_KINDS) {
        const model = await this.activeModel(client, kind);
        const bands = (await client.query<{ band: string; n: number }>(`SELECT band, count(*)::int AS n FROM predict.scores WHERE kind = $1 GROUP BY band`, [kind])).rows;
        const top = can(company, 'contacts:view')
          ? (
              await client.query<{ id: string; display_name: string | null; brand_ids: string[]; score: number; band: string; reasons: unknown }>(
                // CW-2: only people still usable (active, not erased or merged, profiling consent given now), as in ofContact.
                `SELECT c.id, c.display_name, c.brand_ids, p.score, p.band, p.reasons FROM predict.scores p JOIN contacts.contacts c ON c.id = p.contact_id
                  WHERE p.kind = $1 AND ${USABLE} AND ($2::uuid[] IS NULL OR c.brand_ids && $2::uuid[]) ORDER BY p.score DESC, c.id LIMIT 10`,
                [kind, company.brandIds],
              )
            ).rows
              .map((row) => ({ id: row.id, name: row.display_name, score: row.score, band: row.band, reasons: row.reasons }))
          : null;
        const segment = (await client.query<{ id: string; name: string; member_count: number }>(CATALOGUE_SEGMENT_SQL.replace('SELECT id, member_count', 'SELECT id, name, member_count'), [JSON.stringify(scoreRules(kind))])).rows[0] ?? null;
        out.push({ kind, model: this.modelView(model), bands: { high: 0, medium: 0, low: 0, ...Object.fromEntries(bands.map((row) => [row.band, row.n])) }, top, segment: segment ? { id: segment.id, name: segment.name, members: segment.member_count } : null });
      }
      return { items: out, features: FEATURES, can: { train: can(company, 'scores:train'), segments: can(company, 'segments:edit'), seeContacts: can(company, 'contacts:view') } };
    });
  }

  /** POST /v1/scores/train { kind? }: retrain now (scores:train). */
  async trainNow(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['kind']);
    if (input.kind !== undefined && !(SCORE_KINDS as readonly unknown[]).includes(input.kind)) throw ApiError.invalidFields([{ field: 'kind', code: 'invalid_choice' }]);
    const kinds = input.kind ? [input.kind as ScoreKind] : [...SCORE_KINDS];
    for (const kind of kinds) await this.retrain(company.tenantId, kind, 'manual', company);
    return this.overview(company);
  }

  /** POST /v1/scores/segments: the "Likely to buy" and "At risk of churn" segments (high band), made once. */
  async makeSegments(company: CompanyContext) {
    if (!can(company, 'segments:edit')) throw ApiError.forbidden();
    const items = [];
    for (const kind of SCORE_KINDS) {
      // CW-3: found by its rules; a segment someone made with the same name but other rules is not it (the create below then says the name is taken).
      const existing = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string }>(CATALOGUE_SEGMENT_SQL, [JSON.stringify(scoreRules(kind))])).rows[0]?.id);
      if (existing) {
        items.push({ kind, id: existing, created: false });
        continue;
      }
      const made = await this.segments.create(company, 'segment', {
        name: SEGMENT_NAMES[kind],
        description: kind === 'churn' ? 'Customers whose churn score is high (profiling consent given).' : 'Open leads whose conversion score is high (profiling consent given).',
        rules: scoreRules(kind),
      });
      items.push({ kind, id: made.id, created: true });
    }
    return { items };
  }

  /** GET /v1/scores/contacts/:id: the person's scores and reasons, or why there are none. */
  async ofContact(company: CompanyContext, contactId: string) {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const contact = (await client.query<{ id: string; brand_ids: string[]; profiling: boolean }>(`SELECT c.id, c.brand_ids, ${PROFILING_GIVEN} AS profiling FROM contacts.contacts c WHERE c.id = $1`, [contactId])).rows[0];
      if (!contact || (company.brandIds !== null && !contact.brand_ids.some((id) => company.brandIds!.includes(id)))) throw ApiError.notFound();
      if (!contact.profiling) return { profilingConsent: false, items: [] };
      const rows = (await client.query<{ kind: ScoreKind; score: number; band: string; reasons: unknown; computed_at: Date; method: string; version: number }>(`SELECT p.kind, p.score, p.band, p.reasons, p.computed_at, m.method, m.version FROM predict.scores p JOIN predict.models m ON m.id = p.model_id WHERE p.contact_id = $1 ORDER BY p.kind`, [contactId])).rows;
      return { profilingConsent: true, items: rows.map((row) => ({ kind: row.kind, score: row.score, band: row.band, reasons: row.reasons, computedAt: row.computed_at.toISOString(), model: { method: row.method, version: row.version } })) };
    });
  }
}
