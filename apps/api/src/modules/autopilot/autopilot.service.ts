// M17-01: Autopilot mode (WD-218, WD-219).
//  - The mode: each person's own (Autopilot / Guided / Expert), else the company default. It only
//    changes what the screens show first (Home shows the agents' proposals in Autopilot); it never
//    changes or hides data (R-MODE-2).
//  - The weekly agent plan: once a week (company time zone, a setting) for companies where
//    autopilot is in use, or "Prepare now", the Strategist agent picks up to N actions from the
//    catalogue (autopilot-rules.ts) built from the company's figures, through the AI gateway. Each
//    proposal is an Inbox request (approve / edit / skip), raised by the agent on behalf of the person.
//  - Approving (in the Inbox or with one tap on Home / the Agents page) makes a segment or a DRAFT
//    campaign, or notes an insight — never a send, a spend or a publication. Undo within 24 hours
//    archives what was made (if nobody changed it since). Everything is audited as "Strategist
//    agent for <the person who approved>".
//  - The kill switch (autopilot:configure) stops plans and refuses approvals at once.
//  - The weekly outcome report: after the week, what was approved, skipped and made, and what
//    became of it, with the Analyst agent's summary, in the Inbox (a notice).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AGENTS } from '../ai/agents.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { countUse } from '../ai/ai-scope.js';
import { asAgent, AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { localParts } from '../analytics/weekly-report.service.js';
import { permissionsOf } from '../identity/permissions.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import type { Decider, LocalText, RequestForType } from '../inbox/inbox-types.js';
import { InboxService } from '../inbox/inbox.service.js';
import { CATALOGUE_SEGMENT_SQL, catalogue, catalogueSegmentRules, isMode, type Mode, MODES, type PlanFacts, type ProposalKind, readEdit, readPlanAnswer, scoreRules, UNDO_HOURS, weekOfDate } from './autopilot-rules.js';
import { hasScoreRule, type RuleDocument } from '../segments/segment-rules.js';
import { onlyActive } from '../platform/site-settings.js';

export const PROPOSAL_TYPE = 'autopilot.proposal';
export const OUTCOME_TYPE = 'autopilot.outcome';
const STRATEGIST = AGENTS.strategist.name;
const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };
const PLAN_SYSTEM =
  'You are the Strategist agent of WHIN-MKT preparing the week\'s plan for a small team. You are given the company\'s figures and a catalogue of possible actions, as data. ' +
  'Pick at most {max} actions from the catalogue (use their "action" ids exactly; never invent one), most useful first. For each write a short title and one sentence on why, using only the numbers given. ' +
  'Give a confidence from 0 to 1 per action and a 1–2 sentence summary of the week. Answer with one JSON object: {"summary":"...","items":[{"action":"...","title":"...","why":"...","confidence":0.8}],"confidence":0.75}.';
const OUTCOME_SYSTEM = 'You are the Analyst agent of WHIN-MKT. In 1–2 plain sentences, say what came of last week\'s autopilot plan, using only the counts given. Answer with one JSON object: {"summary":"..."}.';

const t3 = (en: string, ar: string, hi: string): LocalText => ({ en, ar, hi });
const FIELD_NAMES: Record<string, LocalText> = {
  kind: t3('What approving makes', 'ما تنشئه الموافقة', 'मंज़ूरी से क्या बनेगा'),
  name: t3('Name', 'الاسم', 'नाम'),
  objective: t3('Objective', 'الهدف', 'उद्देश्य'),
  channels: t3('Channels', 'القنوات', 'चैनल'),
  segment: t3('Audience', 'الجمهور', 'ऑडियंस'),
  startsOn: t3('Starts', 'يبدأ', 'शुरू'),
  endsOn: t3('Ends', 'ينتهي', 'ख़त्म'),
  message: t3('Message', 'الرسالة', 'संदेश'),
  why: t3('Why', 'السبب', 'क्यों'),
  approved: t3('Approved', 'تمت الموافقة', 'मंज़ूर'),
  skipped: t3('Skipped', 'تم التخطي', 'छोड़े'),
  open: t3('Left open', 'بقيت مفتوحة', 'खुले रहे'),
  made: t3('Made', 'تم إنشاؤه', 'बना'),
  week: t3('Week', 'الأسبوع', 'हफ़्ता'),
};
const REASONS: Record<string, LocalText> = {
  autopilot_churn_high: t3('{count} customers have a high churn score.', 'لدى {count} من العملاء درجة مغادرة مرتفعة.', '{count} ग्राहकों का छोड़ने का स्कोर ऊँचा है।'),
  autopilot_conversion_high: t3('{count} open leads have a high conversion score.', 'لدى {count} من العملاء المحتملين درجة شراء مرتفعة.', '{count} खुले लीड का ख़रीद स्कोर ऊँचा है।'),
  autopilot_season: t3('{season} starts in {days} days.', 'يبدأ {season} بعد {days} يومًا.', '{season} {days} दिन में शुरू हो रहा है।'),
  autopilot_inactive: t3('{count} customers have not bought in 90 days.', 'لم يشترِ {count} من العملاء منذ 90 يومًا.', '{count} ग्राहकों ने 90 दिनों से ख़रीद नहीं की।'),
  autopilot_detractors: t3('{count} customers gave a low survey score in the last 30 days.', 'أعطى {count} من العملاء درجة استبيان منخفضة خلال آخر 30 يومًا.', 'पिछले 30 दिनों में {count} ग्राहकों ने सर्वे में कम स्कोर दिया।'),
  autopilot_sto_unused: t3('{count} email sends in the last 30 days went without send-time optimisation.', 'أُرسلت {count} رسائل بريد خلال آخر 30 يومًا دون تحسين وقت الإرسال.', 'पिछले 30 दिनों में {count} ईमेल सेंड बिना सेंड-टाइम ऑप्टिमाइज़ेशन के गए।'),
  autopilot_keep_in_touch: t3('{count} people can get your emails.', 'يمكن لـ{count} شخصًا تلقي رسائلك.', '{count} लोग आपके ईमेल पा सकते हैं।'),
  autopilot_drafts_only: t3('Approving makes a draft only: nothing is sent or spent until the campaign is approved and scheduled.', 'الموافقة تنشئ مسودة فقط: لا يُرسل أو يُنفق شيء حتى تتم الموافقة على الحملة وجدولتها.', 'मंज़ूरी से सिर्फ़ ड्राफ़्ट बनता है: कैंपेन मंज़ूर और शेड्यूल होने तक कुछ भेजा या ख़र्च नहीं होगा।'),
  autopilot_outcome: t3('What came of last week’s plan.', 'ما نتج عن خطة الأسبوع الماضي.', 'पिछले हफ़्ते की योजना का नतीजा।'),
};

type PlanRow = { id: string; week_start: string; week_end: string; trigger: string; status: string; code: string | null; summary: Record<string, string>; facts: Record<string, unknown>; confidence: string | null; on_behalf_of: string | null; on_behalf_of_name: string; outcome: Record<string, unknown> | null; outcome_at: Date | null; sample: boolean; created_at: Date };
type ProposalRow = { id: string; plan_id: string; seq: number; kind: ProposalKind; action: string; title: string; detail: Record<string, unknown>; original: Record<string, unknown>; reasons: { code: string; params: Record<string, string | number> }[]; confidence: string; status: string; edited: boolean; inbox_request_id: string | null; result: { type: string; id: string; created: boolean } | null; decided_by_name: string | null; decided_at: Date | null; undo_until: Date | null; undone_at: Date | null; sample: boolean };
const PLAN_COLUMNS = `id, week_start::text, week_end::text, trigger, status, code, summary, facts, confidence::text, on_behalf_of, on_behalf_of_name, outcome, outcome_at, sample, created_at`;
const PROPOSAL_COLUMNS = `id, plan_id, seq, kind, action, title, detail, original, reasons, confidence::text, status, edited, inbox_request_id, result, decided_by_name, decided_at, undo_until, undone_at, sample`;

@Injectable()
export class AutopilotService implements OnModuleInit {
  private readonly logger = new Logger('Autopilot');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(PROPOSAL_TYPE, {
      permission: 'autopilot:decide',
      describe: { name: t3('Autopilot proposal', 'مقترح الطيار الآلي', 'ऑटोपायलट प्रस्ताव'), fields: FIELD_NAMES, reasons: REASONS },
      onApproved: (client, request, decider) => this.applyApproved(client, request, decider),
      onRejected: (client, request, decider) => this.closeProposal(client, request, 'skipped', decider),
      onWithdrawn: (client, request) => this.closeProposal(client, request, 'withdrawn', null),
    });
    this.inbox.registerType(OUTCOME_TYPE, {
      permission: 'autopilot:view',
      notice: true,
      describe: { name: t3('Autopilot weekly outcome', 'نتيجة الطيار الآلي الأسبوعية', 'ऑटोपायलट का साप्ताहिक नतीजा'), fields: FIELD_NAMES, reasons: REASONS },
      onApproved: async (client, request) => {
        await client.query('UPDATE inbox.requests SET applied_at = now() WHERE id = $1', [request.id]);
      },
    });
  }

  // ------------------------------------------------------------------ the mode (R-MODE-1, R-MODE-2)

  private async settingsRow(client: pg.PoolClient) {
    return (
      (await client.query<{ default_mode: Mode; paused: boolean; paused_by_name: string | null; paused_at: Date | null; plan_weekday: number; plan_hour: number; max_proposals: number; sto_control_percent: number }>(
        `SELECT default_mode, paused, paused_by_name, paused_at, plan_weekday, plan_hour, max_proposals, sto_control_percent FROM autopilot.settings`,
      )).rows[0] ?? { default_mode: 'guided' as Mode, paused: false, paused_by_name: null, paused_at: null, plan_weekday: 1, plan_hour: 8, max_proposals: 5, sto_control_percent: 10 }
    );
  }

  /** GET /v1/autopilot/mode: the person's mode in this company (their own, else the company default). */
  async mode(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.settingsRow(client);
      const own = (await client.query<{ mode: Mode }>(`SELECT mode FROM autopilot.user_modes WHERE user_id = $1`, [company.userId])).rows[0]?.mode ?? null;
      return { mode: own ?? settings.default_mode, own, companyDefault: settings.default_mode, paused: settings.paused, modes: MODES };
    });
  }

  /** PUT /v1/autopilot/mode { mode | null }: the person's own mode (null: follow the company default). Changes no data. */
  async setMode(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['mode']);
    if (input.mode !== null && !isMode(input.mode)) throw ApiError.invalidFields([{ field: 'mode', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<{ mode: Mode }>(`SELECT mode FROM autopilot.user_modes WHERE user_id = $1`, [company.userId])).rows[0]?.mode ?? null;
      if (input.mode === null) await client.query(`DELETE FROM autopilot.user_modes WHERE user_id = $1`, [company.userId]);
      else
        await client.query(`INSERT INTO autopilot.user_modes (user_id, mode) VALUES ($1, $2) ON CONFLICT (tenant_id, user_id) DO UPDATE SET mode = excluded.mode, updated_at = now()`, [company.userId, input.mode]);
      await this.audit.record(client, { action: 'update', record: { type: 'user_mode', id: company.userId, label: company.userName }, before: { mode: before }, after: { mode: (input.mode as Mode | null) ?? null } });
    });
    return this.mode(company);
  }

  // ------------------------------------------------------------------ settings and the kill switch

  /** PATCH /v1/autopilot/settings { defaultMode, planWeekday, planHour, maxProposals } (autopilot:configure). */
  async updateSettings(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['defaultMode', 'planWeekday', 'planHour', 'maxProposals']);
    const problems: FieldProblem[] = [];
    const int = (field: string, min: number, max: number) => {
      const value = input[field];
      if (value === undefined) return undefined;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) problems.push({ field, code: 'field_invalid' });
      return value as number;
    };
    if (input.defaultMode !== undefined && !isMode(input.defaultMode)) problems.push({ field: 'defaultMode', code: 'invalid_choice' });
    const weekday = int('planWeekday', 1, 7);
    const hour = int('planHour', 0, 23);
    const max = int('maxProposals', 1, 10);
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.settingsRow(client);
      await client.query(
        `INSERT INTO autopilot.settings (tenant_id, default_mode, plan_weekday, plan_hour, max_proposals, updated_by, updated_at)
         VALUES (app.current_tenant_id(), coalesce($1, 'guided'), coalesce($2, 1), coalesce($3, 8), coalesce($4, 5), $5, now())
         ON CONFLICT (tenant_id) DO UPDATE SET default_mode = coalesce($1, autopilot.settings.default_mode), plan_weekday = coalesce($2, autopilot.settings.plan_weekday),
           plan_hour = coalesce($3, autopilot.settings.plan_hour), max_proposals = coalesce($4, autopilot.settings.max_proposals), updated_by = $5, updated_at = now()`,
        [input.defaultMode ?? null, weekday ?? null, hour ?? null, max ?? null, company.userId],
      );
      const after = await this.settingsRow(client);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'autopilot_settings', label: 'Autopilot' },
        before: { defaultMode: before.default_mode, planWeekday: before.plan_weekday, planHour: before.plan_hour, maxProposals: before.max_proposals },
        after: { defaultMode: after.default_mode, planWeekday: after.plan_weekday, planHour: after.plan_hour, maxProposals: after.max_proposals },
      });
    });
    return this.view(company);
  }

  /** POST /v1/autopilot/pause { paused }: the kill switch. On: no plans, and every approval is refused. */
  async setPaused(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['paused']);
    if (typeof input.paused !== 'boolean') throw ApiError.invalidFields([{ field: 'paused', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.settingsRow(client);
      await client.query(
        `INSERT INTO autopilot.settings (tenant_id, paused, paused_by, paused_by_name, paused_at, updated_by, updated_at) VALUES (app.current_tenant_id(), $1, $2, $3, CASE WHEN $1 THEN now() END, $2, now())
         ON CONFLICT (tenant_id) DO UPDATE SET paused = $1, paused_by = CASE WHEN $1 THEN $2 END, paused_by_name = CASE WHEN $1 THEN $3 END, paused_at = CASE WHEN $1 THEN now() END, updated_by = $2, updated_at = now()`,
        [input.paused, company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'autopilot_settings', label: 'Autopilot kill switch' }, before: { paused: before.paused }, after: { paused: input.paused } });
    });
    return this.view(company);
  }

  // ------------------------------------------------------------------ the plan

  private async facts(client: pg.PoolClient, now: Date, language: Language): Promise<PlanFacts> {
    const company = (await client.query<{ country: string; time_zone: string }>(`SELECT country, time_zone FROM tenant.companies`)).rows[0]!;
    const today = localParts(now, company.time_zone).date;
    const row = (
      await client.query<{ contacts: number; email: number; churn_high: number; conversion_high: number; inactive: number; detractors: number; no_sto: number }>(
        `SELECT (SELECT count(*)::int FROM contacts.contacts c WHERE c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL) AS contacts,
                (SELECT count(*)::int FROM contacts.contacts c WHERE c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL AND c.email IS NOT NULL
                   AND (SELECT r.status FROM contacts.consent_records r WHERE r.contact_id = c.id AND r.purpose = 'email' ORDER BY r.occurred_at DESC, r.seq DESC LIMIT 1) = 'given') AS email,
                (SELECT count(*)::int FROM predict.scores WHERE kind = 'churn' AND band = 'high') AS churn_high,
                (SELECT count(*)::int FROM predict.scores WHERE kind = 'conversion' AND band = 'high') AS conversion_high,
                (SELECT count(DISTINCT e.contact_id)::int FROM contacts.events e WHERE e.type = 'purchase' AND e.occurred_at > $1::timestamptz - interval '730 days'
                   AND NOT EXISTS (SELECT 1 FROM contacts.events x WHERE x.contact_id = e.contact_id AND x.type = 'purchase' AND x.occurred_at > $1::timestamptz - interval '90 days')) AS inactive,
                (SELECT count(*)::int FROM surveys.responses r WHERE r.category = 'detractor' AND r.submitted_at > $1::timestamptz - interval '30 days') AS detractors,
                (SELECT count(*)::int FROM email.sends s WHERE NOT s.sto AND s.started_at > $1::timestamptz - interval '30 days') AS no_sto`,
        [now],
      )
    ).rows[0]!;
    const segment = async (rules: RuleDocument) => (await client.query<{ id: string }>(CATALOGUE_SEGMENT_SQL, [JSON.stringify(rules)])).rows[0]?.id ?? null;
    const pack = this.packs.all().get(company.country.toUpperCase());
    const upcoming = (pack?.holidays ?? [])
      .flatMap((holiday) => holiday.dates.map((date) => ({ id: holiday.id, name: holiday.name[language] ?? holiday.name.en, start: date.start })))
      .map((item) => ({ ...item, days: Math.round((Date.parse(`${item.start}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) }))
      .filter((item) => item.days >= 3 && item.days <= 21)
      .sort((a, b) => a.days - b.days);
    return {
      contacts: row.contacts,
      emailMarketable: row.email,
      churnHigh: row.churn_high,
      conversionHigh: row.conversion_high,
      churnSegment: await segment(scoreRules('churn')),
      conversionSegment: await segment(scoreRules('conversion')),
      inactiveCustomers: row.inactive,
      detractors30: row.detractors,
      sendsWithoutSto30: row.no_sto,
      upcoming,
      today,
    };
  }

  private async languageOf(client: pg.PoolClient, userId: string): Promise<Language> {
    return (await client.query<{ language: Language }>(`SELECT preferred_language AS language FROM identity.users WHERE id = $1`, [userId])).rows[0]?.language ?? 'en';
  }

  /** POST /v1/autopilot/plan: "Prepare now" (autopilot:configure): this week's plan, if there is none yet. */
  async prepareNow(company: CompanyContext) {
    await countUse(this.database.pool, company, 'autopilot.plan');
    const result = await this.prepare(company, 'manual');
    if (result.status === 'exists') throw new ApiError(409, 'autopilot_plan_exists');
    return this.view(company);
  }

  /**
   * Prepares the week's plan for `company` (the person it is made for): facts → catalogue → the
   * Strategist agent's picks (AI gateway) → proposals, each an Inbox request. One plan per week.
   */
  async prepare(company: CompanyContext, trigger: 'schedule' | 'manual', now = new Date()): Promise<{ id: string | null; status: 'ready' | 'failed' | 'skipped' | 'exists'; code: string | null }> {
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext(app.current_tenant_id()::text || ':autopilot-plan'))`);
      const settings = await this.settingsRow(client);
      if (settings.paused) throw new ApiError(409, 'autopilot_paused');
      const timeZone = (await client.query<{ time_zone: string }>(`SELECT time_zone FROM tenant.companies`)).rows[0]!.time_zone;
      const week = weekOfDate(localParts(now, timeZone).date);
      if ((await client.query(`SELECT 1 FROM autopilot.plans WHERE week_start = $1`, [week.start])).rowCount) return { exists: true as const };
      const language = await this.languageOf(client, company.userId);
      const facts = await this.facts(client, now, language);
      const id = (
        await client.query<{ id: string }>(
          `INSERT INTO autopilot.plans (week_start, week_end, trigger, status, facts, on_behalf_of, on_behalf_of_name) VALUES ($1, $2, $3, 'running', $4, $5, $6) RETURNING id`,
          [week.start, week.end, trigger, JSON.stringify(facts), company.userId, company.userName],
        )
      ).rows[0]!.id;
      return { exists: false as const, id, facts, language, max: settings.max_proposals, week };
    });
    if (prepared.exists) return { id: null, status: 'exists', code: null };
    const { id, facts, language, max } = prepared;
    const finish = async (status: 'ready' | 'failed' | 'skipped', code: string | null) => {
      await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE autopilot.plans SET status = $2, code = $3 WHERE id = $1`, [id, status, code]));
      return { id, status, code };
    };
    const candidates = catalogue(facts);
    let answer: NonNullable<ReturnType<typeof readPlanAnswer>>;
    let callId: string;
    try {
      await this.database.inTenant(company.tenantId, (client) => this.agents.ensureUsable(client, 'strategist'));
      const result = await this.gateway.complete({
        tenantId: company.tenantId,
        agent: 'strategist',
        purpose: 'autopilot.plan',
        system: `${PLAN_SYSTEM.replace('{max}', String(max))}\nWrite every text in ${LANGUAGE_NAMES[language]} (${language}).`,
        messages: [{ role: 'user', content: 'Prepare this week\'s plan from the catalogue.' }],
        data: [
          { label: 'figures', text: JSON.stringify({ ...facts, upcoming: facts.upcoming.map((item) => ({ name: item.name, days: item.days })) }) },
          { label: 'catalogue', text: JSON.stringify(candidates.map((candidate) => ({ action: candidate.action, kind: candidate.kind, title: candidate.title, reasons: candidate.reasons }))) },
        ],
        json: true,
        validate: (value: unknown) => readPlanAnswer(value, candidates, max) !== null,
        maxTokens: 1500,
        meta: { candidates: candidates.map((candidate) => ({ action: candidate.action, kind: candidate.kind, title: candidate.title, reasons: candidate.reasons })), language, max },
      });
      answer = readPlanAnswer(result.json, candidates, max)!;
      callId = result.callId;
    } catch (error) {
      return finish('failed', error instanceof ApiError ? error.code : 'internal_error');
    }
    if (!answer.picks.length) return finish('skipped', 'autopilot_nothing_to_propose');
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`UPDATE autopilot.plans SET summary = $2, confidence = $3, ai_call_id = $4 WHERE id = $1`, [id, JSON.stringify({ [language]: answer.summary }), answer.confidence.toFixed(2), callId]);
      // Last week's proposals still open are withdrawn: the new plan replaces them.
      const old = (await client.query<{ inbox_request_id: string | null }>(`SELECT p.inbox_request_id FROM autopilot.proposals p WHERE p.status = 'proposed' AND p.plan_id <> $1`, [id])).rows;
      for (const row of old) if (row.inbox_request_id) await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'agent', agentName: STRATEGIST, onBehalfOf: { id: company.userId, name: company.userName } }, 'A new weekly plan replaces it');
      await client.query(`UPDATE autopilot.proposals SET status = 'withdrawn', updated_at = now() WHERE status = 'proposed' AND plan_id <> $1`, [id]);
      let seq = 0;
      for (const pick of answer.picks) {
        const candidate = candidates.find((one) => one.action === pick.action)!;
        seq += 1;
        const reasons = [...candidate.reasons, ...(candidate.kind === 'campaign' ? [{ code: 'autopilot_drafts_only', params: {} }] : [])];
        const proposalId = (
          await client.query<{ id: string }>(
            `INSERT INTO autopilot.proposals (plan_id, seq, kind, action, title, detail, original, reasons, confidence) VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8) RETURNING id`,
            [id, seq, candidate.kind, candidate.action, pick.title, JSON.stringify({ ...candidate.detail, why: pick.why }), JSON.stringify(reasons), pick.confidence.toFixed(2)],
          )
        ).rows[0]!.id;
        await this.raiseFor(client, company, proposalId);
      }
      await this.audit.record(client, {
        action: 'create',
        actor: asAgent(STRATEGIST, { id: company.userId, name: company.userName }),
        record: { type: 'autopilot_plan', id, label: `${prepared.week.start} – ${prepared.week.end}` },
        after: { trigger, proposals: answer.picks.map((pick) => pick.action).join(', ') },
      });
    });
    return finish('ready', null);
  }

  /** The proposal's Inbox request (one per proposal; a new one after an edit). */
  private async raiseFor(client: pg.PoolClient, company: { userId: string; userName: string }, proposalId: string): Promise<string> {
    const proposal = (await client.query<ProposalRow>(`SELECT ${PROPOSAL_COLUMNS} FROM autopilot.proposals WHERE id = $1`, [proposalId])).rows[0]!;
    const detail = proposal.detail;
    const after: Record<string, unknown> = { kind: proposal.kind };
    for (const key of ['name', 'objective', 'channels', 'startsOn', 'endsOn', 'message', 'why'] as const) if (detail[key] !== undefined && detail[key] !== null && detail[key] !== '') after[key] = Array.isArray(detail[key]) ? (detail[key] as string[]).join(', ') : detail[key];
    if (detail.segmentName) after.segment = detail.segmentName;
    const requestId = await this.inbox.raise(client, {
      type: PROPOSAL_TYPE,
      title: proposal.title,
      record: { type: 'autopilot_proposal', id: proposal.id, label: proposal.title },
      requestedBy: { type: 'agent', agentName: STRATEGIST, onBehalfOf: { id: company.userId, name: company.userName } },
      after,
      reasons: proposal.reasons,
      // Only drafts and segments are made: low risk, except a campaign draft (normal).
      risk: proposal.kind === 'campaign' ? 'normal' : 'low',
      confidence: proposal.confidence,
    });
    await client.query(`UPDATE autopilot.proposals SET inbox_request_id = $2, updated_at = now() WHERE id = $1`, [proposal.id, requestId]);
    return requestId;
  }

  // ------------------------------------------------------------------ approve / edit / skip / undo

  /** Runs inside the Inbox decision's transaction: makes what the proposal says, or refuses. */
  private async applyApproved(client: pg.PoolClient, request: RequestForType, decider: Decider): Promise<void> {
    const proposal = (await client.query<ProposalRow>(`SELECT ${PROPOSAL_COLUMNS} FROM autopilot.proposals WHERE inbox_request_id = $1 FOR UPDATE`, [request.id])).rows[0];
    if (!proposal || proposal.status !== 'proposed') throw new ApiError(409, 'autopilot_proposal_closed');
    if ((await this.settingsRow(client)).paused) throw new ApiError(409, 'autopilot_paused');
    const actor = asAgent(STRATEGIST, { id: decider.userId, name: decider.name });
    const detail = proposal.detail;
    let result: { type: string; id: string; created: boolean } | null = null;
    if (proposal.kind === 'segment') {
      // WD-222: a segment built on scores shows who has a high score; only an approver with scores:view makes one.
      if (hasScoreRule(detail.rules) && !decider.permissions.includes('scores:view')) throw new ApiError(403, 'segment_score_forbidden', [{ field: 'rules', code: 'segment_score_forbidden' }]);
      // CW-3: the catalogue segment is found by its rules; a different segment with the same name is never linked.
      const existing = (await client.query<{ id: string }>(CATALOGUE_SEGMENT_SQL, [JSON.stringify(detail.rules)])).rows[0];
      if (existing) result = { type: 'segment', id: existing.id, created: false };
      else {
        const taken = await client.query(`SELECT 1 FROM segments.segments WHERE kind = 'segment' AND status = 'active' AND lower(name) = lower($1)`, [detail.name]);
        if (taken.rowCount) throw new ApiError(409, 'autopilot_segment_name_taken', [{ field: 'name', code: 'segment_name_taken' }]);
        const id = (
          await client.query<{ id: string }>(
            `INSERT INTO segments.segments (kind, name, description, brand_id, rules, marketable_for, created_by, updated_by) VALUES ('segment', $1, $2, NULL, $3, $4, $5, $5) RETURNING id`,
            [detail.name, detail.description ?? null, JSON.stringify(detail.rules), (detail.marketableFor as string[] | undefined) ?? ['email'], decider.userId],
          )
        ).rows[0]!.id;
        await this.audit.record(client, { action: 'create', actor, record: { type: 'segment', id, label: String(detail.name) }, after: { name: detail.name, rules: JSON.stringify(detail.rules), from: 'autopilot' } });
        result = { type: 'segment', id, created: true };
      }
    } else if (proposal.kind === 'campaign') {
      const company = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies`)).rows[0]!;
      // CW-3: the audience is the catalogue segment with the proposal's rules (none yet: no audience).
      const segmentRules = catalogueSegmentRules(detail);
      const segmentIds = segmentRules ? (await client.query<{ id: string }>(CATALOGUE_SEGMENT_SQL, [JSON.stringify(segmentRules)])).rows.map((row) => row.id) : [];
      // A draft with no budget: nothing is sent or spent until the campaign itself is approved and scheduled.
      const id = (
        await client.query<{ id: string }>(
          `INSERT INTO campaigns.campaigns (brand_id, name, objective, segment_ids, channels, message, starts_on, ends_on, budget, currency, owner_id, owner_name, created_by, updated_by)
           VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10, $9, $9) RETURNING id`,
          [String(detail.name).slice(0, 120), detail.objective ?? 'other', segmentIds, detail.channels ?? [], detail.message ?? '', detail.startsOn ?? null, detail.endsOn ?? null, company.currency, decider.userId, decider.name],
        )
      ).rows[0]!.id;
      await client.query(`INSERT INTO campaigns.activity (campaign_id, version, event, before, after, actor_id, actor_name) VALUES ($1, 1, 'created', NULL, $2, $3, $4)`, [id, JSON.stringify({ name: detail.name, status: 'draft', from: 'autopilot' }), decider.userId, decider.name]);
      await this.audit.record(client, { action: 'create', actor, record: { type: 'campaign', id, label: String(detail.name) }, after: { name: detail.name, status: 'draft', budget: null, from: 'autopilot' } });
      result = { type: 'campaign', id, created: true };
    }
    await client.query(
      `UPDATE autopilot.proposals SET status = 'approved', result = $2, decided_by = $3, decided_by_name = $4, decided_at = now(), undo_until = now() + make_interval(hours => $5), updated_at = now() WHERE id = $1`,
      [proposal.id, result ? JSON.stringify(result) : null, decider.userId, decider.name, UNDO_HOURS],
    );
    await client.query('UPDATE inbox.requests SET applied_at = now() WHERE id = $1', [request.id]);
    await this.audit.record(client, { action: 'update', actor, record: { type: 'autopilot_proposal', id: proposal.id, label: proposal.title }, before: { status: 'proposed' }, after: { status: 'approved', made: result ? `${result.type}:${result.id}` : null } });
  }

  private async closeProposal(client: pg.PoolClient, request: RequestForType, status: 'skipped' | 'withdrawn', decider: Decider | null): Promise<void> {
    const proposal = (await client.query<ProposalRow>(`SELECT ${PROPOSAL_COLUMNS} FROM autopilot.proposals WHERE inbox_request_id = $1 FOR UPDATE`, [request.id])).rows[0];
    if (!proposal || proposal.status !== 'proposed') return;
    await client.query(`UPDATE autopilot.proposals SET status = $2, decided_by = $3, decided_by_name = $4, decided_at = now(), updated_at = now() WHERE id = $1`, [proposal.id, status, decider?.userId ?? null, decider?.name ?? null]);
    if (decider) await this.audit.record(client, { action: 'update', record: { type: 'autopilot_proposal', id: proposal.id, label: proposal.title }, before: { status: 'proposed' }, after: { status } });
  }

  private async proposalOrFail(client: pg.PoolClient, id: string, lock = false): Promise<ProposalRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<ProposalRow>(`SELECT ${PROPOSAL_COLUMNS} FROM autopilot.proposals WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
    if (!row) throw ApiError.notFound();
    return row;
  }

  /** POST /v1/autopilot/proposals/:id/approve: one tap — the Inbox approval (same checks and limits). */
  async approve(company: CompanyContext, id: string, language: Language) {
    const requestId = await this.database.inTenant(company.tenantId, async (client) => {
      const proposal = await this.proposalOrFail(client, id);
      if (proposal.status !== 'proposed' || !proposal.inbox_request_id) throw new ApiError(409, 'autopilot_proposal_closed');
      return proposal.inbox_request_id;
    });
    await this.inbox.approve(company, language, requestId, null);
    return this.proposalView(company, id);
  }

  /** POST /v1/autopilot/proposals/:id/skip { comment? }: the Inbox rejection. */
  async skip(company: CompanyContext, id: string, body: unknown, language: Language) {
    const input = objectWithOnly(body ?? {}, ['comment']);
    const requestId = await this.database.inTenant(company.tenantId, async (client) => {
      const proposal = await this.proposalOrFail(client, id);
      if (proposal.status !== 'proposed' || !proposal.inbox_request_id) throw new ApiError(409, 'autopilot_proposal_closed');
      return proposal.inbox_request_id;
    });
    await this.inbox.reject(company, language, requestId, input.comment ?? null);
    return this.proposalView(company, id);
  }

  /** PUT /v1/autopilot/proposals/:id: change the values before approving; the Inbox request is raised again with them. */
  async edit(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['title', 'name', 'description', 'message', 'channels', 'startsOn', 'endsOn']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const proposal = await this.proposalOrFail(client, id, true);
      if (proposal.status !== 'proposed') throw new ApiError(409, 'autopilot_proposal_closed');
      if ((await this.settingsRow(client)).paused) throw new ApiError(409, 'autopilot_paused');
      const problems: FieldProblem[] = [];
      const edit = readEdit(proposal.kind, proposal.detail, input, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const plan = (await client.query<{ on_behalf_of: string | null; on_behalf_of_name: string }>(`SELECT on_behalf_of, on_behalf_of_name FROM autopilot.plans WHERE id = $1`, [proposal.plan_id])).rows[0]!;
      const by = { type: 'agent' as const, agentName: STRATEGIST, onBehalfOf: { id: plan.on_behalf_of ?? company.userId, name: plan.on_behalf_of_name || company.userName } };
      if (proposal.inbox_request_id) await this.inbox.withdrawByModule(client, proposal.inbox_request_id, by, 'Edited before approval');
      await client.query(`UPDATE autopilot.proposals SET title = coalesce($2, title), detail = $3, edited = true, status = 'proposed', updated_at = now() WHERE id = $1`, [id, edit.title ?? null, JSON.stringify(edit.detail)]);
      await this.raiseFor(client, { userId: by.onBehalfOf.id, userName: by.onBehalfOf.name }, id);
      await this.audit.record(client, { action: 'update', record: { type: 'autopilot_proposal', id, label: edit.title ?? proposal.title }, before: { title: proposal.title, ...flat(proposal.detail) }, after: { title: edit.title ?? proposal.title, ...flat(edit.detail) } });
    });
    return this.proposalView(company, id);
  }

  /** POST /v1/autopilot/proposals/:id/undo: within 24 hours, archives what approving made (if still untouched). */
  async undo(company: CompanyContext, id: string, now = new Date()) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const proposal = await this.proposalOrFail(client, id, true);
      if (proposal.status !== 'approved' || !proposal.undo_until || proposal.undo_until.getTime() < now.getTime()) throw new ApiError(409, 'autopilot_undo_not_possible');
      const result = proposal.result;
      if (result?.created && result.type === 'segment') {
        const changed = await client.query(`UPDATE segments.segments SET status = 'archived', updated_by = $2, updated_at = now() WHERE id = $1 AND status = 'active' RETURNING id`, [result.id, company.userId]);
        if (!changed.rowCount) throw new ApiError(409, 'autopilot_undo_not_possible');
        await this.audit.record(client, { action: 'update', record: { type: 'segment', id: result.id, label: String(proposal.detail.name) }, before: { status: 'active' }, after: { status: 'archived', reason: 'autopilot_undo' } });
      } else if (result?.created && result.type === 'campaign') {
        const changed = await client.query(`UPDATE campaigns.campaigns SET status = 'archived', updated_by = $2, updated_at = now() WHERE id = $1 AND status = 'draft' AND version = 1 RETURNING id`, [result.id, company.userId]);
        if (!changed.rowCount) throw new ApiError(409, 'autopilot_undo_not_possible');
        await client.query(`INSERT INTO campaigns.activity (campaign_id, version, event, before, after, actor_id, actor_name) VALUES ($1, 1, 'archived', $2, $3, $4, $5)`, [result.id, JSON.stringify({ status: 'draft' }), JSON.stringify({ status: 'archived', reason: 'autopilot_undo' }), company.userId, company.userName]);
        await this.audit.record(client, { action: 'update', record: { type: 'campaign', id: result.id, label: String(proposal.detail.name) }, before: { status: 'draft' }, after: { status: 'archived', reason: 'autopilot_undo' } });
      }
      await client.query(`UPDATE autopilot.proposals SET status = 'undone', undone_at = now(), updated_at = now() WHERE id = $1`, [id]);
      await this.audit.record(client, { action: 'update', record: { type: 'autopilot_proposal', id, label: proposal.title }, before: { status: 'approved' }, after: { status: 'undone' } });
    });
    return this.proposalView(company, id);
  }

  // ------------------------------------------------------------------ the outcome report

  /** Writes the outcome of a plan whose week is over: counts, what was made and what became of it, the Analyst's summary; an Inbox notice. */
  async writeOutcome(tenantId: string, planId: string, now = new Date()): Promise<Record<string, unknown> | null> {
    const prepared = await this.database.inTenant(tenantId, async (client) => {
      const plan = (await client.query<PlanRow>(`SELECT ${PLAN_COLUMNS} FROM autopilot.plans WHERE id = $1 FOR UPDATE`, [planId])).rows[0];
      if (!plan || plan.status !== 'ready') return null;
      const proposals = (await client.query<ProposalRow>(`SELECT ${PROPOSAL_COLUMNS} FROM autopilot.proposals WHERE plan_id = $1 ORDER BY seq`, [planId])).rows;
      const results = [];
      for (const proposal of proposals.filter((one) => one.result)) {
        const result = proposal.result!;
        if (result.type === 'segment') {
          const row = (await client.query<{ status: string; member_count: number }>(`SELECT status, member_count FROM segments.segments WHERE id = $1`, [result.id])).rows[0];
          results.push({ proposal: proposal.id, type: 'segment', id: result.id, name: proposal.detail.name, status: row?.status ?? 'archived', members: row?.member_count ?? 0 });
        } else {
          const row = (await client.query<{ status: string }>(`SELECT status FROM campaigns.campaigns WHERE id = $1`, [result.id])).rows[0];
          results.push({ proposal: proposal.id, type: 'campaign', id: result.id, name: proposal.detail.name, status: row?.status ?? 'archived' });
        }
      }
      const counts = {
        proposed: proposals.length,
        approved: proposals.filter((one) => one.status === 'approved').length,
        edited: proposals.filter((one) => one.edited).length,
        skipped: proposals.filter((one) => one.status === 'skipped').length,
        undone: proposals.filter((one) => one.status === 'undone').length,
        open: proposals.filter((one) => one.status === 'proposed' || one.status === 'withdrawn').length,
        made: results.filter((one) => one.status !== 'archived').length,
      };
      const language = plan.on_behalf_of ? await this.languageOf(client, plan.on_behalf_of) : 'en';
      return { plan, counts, results, language };
    });
    if (!prepared) return null;
    const { plan, counts, results, language } = prepared;
    let summary: string | null = null;
    try {
      await this.database.inTenant(tenantId, (client) => this.agents.ensureUsable(client, 'analyst'));
      const answer = await this.gateway.complete({
        tenantId,
        agent: 'analyst',
        purpose: 'autopilot.outcome',
        system: `${OUTCOME_SYSTEM}\nWrite in ${LANGUAGE_NAMES[language]} (${language}).`,
        messages: [{ role: 'user', content: 'Summarise the outcome of last week\'s plan.' }],
        data: [{ label: 'counts', text: JSON.stringify(counts) }],
        json: true,
        validate: (value: unknown) => typeof (value as { summary?: unknown } | null)?.summary === 'string',
        maxTokens: 400,
        meta: { counts, language },
      });
      summary = String((answer.json as { summary: string }).summary).trim().slice(0, 1000);
    } catch (error) {
      this.logger.warn(`Autopilot outcome summary failed: ${(error as Error).message.split('\n')[0]}`);
    }
    const outcome = { counts, results, summary: summary ? { [language]: summary } : {}, at: now.toISOString() };
    await this.database.inTenant(tenantId, async (client) => {
      const requestId = plan.on_behalf_of
        ? await this.inbox.raise(client, {
            type: OUTCOME_TYPE,
            title: `Autopilot outcome ${plan.week_start} – ${plan.week_end}`,
            record: { type: 'autopilot_plan', id: plan.id, label: `${plan.week_start} – ${plan.week_end}` },
            requestedBy: { type: 'agent', agentName: AGENTS.analyst.name, onBehalfOf: { id: plan.on_behalf_of, name: plan.on_behalf_of_name } },
            after: { week: `${plan.week_start} – ${plan.week_end}`, approved: counts.approved, skipped: counts.skipped, open: counts.open, made: counts.made },
            reasons: [{ code: 'autopilot_outcome' }],
            risk: 'low',
          })
        : null;
      await client.query(`UPDATE autopilot.plans SET outcome = $2, outcome_at = $3, outcome_request_id = $4 WHERE id = $1`, [plan.id, JSON.stringify(outcome), now, requestId]);
      await this.audit.record(client, { action: 'update', record: { type: 'autopilot_plan', id: plan.id, label: `${plan.week_start} – ${plan.week_end}` }, after: { outcome: `${counts.approved} approved, ${counts.skipped} skipped, ${counts.made} made` } });
    });
    return outcome;
  }

  /** POST /v1/autopilot/plans/:id/outcome: write (or write again) a past week's outcome now (autopilot:configure). */
  async outcomeNow(company: CompanyContext, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    const plan = await this.database.inTenant(company.tenantId, async (client) => (await client.query<PlanRow>(`SELECT ${PLAN_COLUMNS} FROM autopilot.plans WHERE id = $1`, [id])).rows[0]);
    if (!plan) throw ApiError.notFound();
    if (plan.status !== 'ready') throw new ApiError(409, 'autopilot_plan_not_ready');
    await this.writeOutcome(company.tenantId, id);
    return this.view(company);
  }

  // ------------------------------------------------------------------ reading

  private proposalOut(row: ProposalRow) {
    return {
      id: row.id,
      seq: row.seq,
      kind: row.kind,
      action: row.action,
      title: row.title,
      detail: row.detail,
      reasons: row.reasons,
      confidence: row.confidence,
      status: row.status,
      edited: row.edited,
      inboxRequestId: row.inbox_request_id,
      result: row.result,
      decidedBy: row.decided_by_name,
      decidedAt: row.decided_at?.toISOString() ?? null,
      undoUntil: row.undo_until?.toISOString() ?? null,
      sample: row.sample,
    };
  }

  private planOut(row: PlanRow) {
    return { id: row.id, weekStart: row.week_start, weekEnd: row.week_end, trigger: row.trigger, status: row.status, code: row.code, summary: row.summary, confidence: row.confidence, onBehalfOf: row.on_behalf_of_name, outcome: row.outcome, outcomeAt: row.outcome_at?.toISOString() ?? null, createdAt: row.created_at.toISOString(), sample: row.sample };
  }

  async proposalView(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => this.proposalOut(await this.proposalOrFail(client, id)));
  }

  /** GET /v1/autopilot: the mode, the settings, this week's plan with its proposals, the last weeks with their outcome. */
  async view(company: CompanyContext) {
    const mode = await this.mode(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.settingsRow(client);
      const plans = (await client.query<PlanRow>(`SELECT ${PLAN_COLUMNS} FROM autopilot.plans ORDER BY week_start DESC LIMIT 6`)).rows;
      const current = plans[0] ?? null;
      const proposals = current ? (await client.query<ProposalRow>(`SELECT ${PROPOSAL_COLUMNS} FROM autopilot.proposals WHERE plan_id = $1 ORDER BY seq`, [current.id])).rows : [];
      return {
        mode,
        settings: { defaultMode: settings.default_mode, paused: settings.paused, pausedBy: settings.paused_by_name, pausedAt: settings.paused_at?.toISOString() ?? null, planWeekday: settings.plan_weekday, planHour: settings.plan_hour, maxProposals: settings.max_proposals, stoControlPercent: settings.sto_control_percent },
        plan: current ? { ...this.planOut(current), proposals: proposals.map((row) => this.proposalOut(row)) } : null,
        history: plans.slice(1).map((row) => this.planOut(row)),
        can: { configure: can(company, 'autopilot:configure'), decide: can(company, 'autopilot:decide') && can(company, 'approvals:decide') },
      };
    });
  }

  // ------------------------------------------------------------------ the worker

  private async ownerOf(tenantId: string): Promise<CompanyContext | null> {
    return this.database.inTenant(tenantId, async (client) => {
      const row = (await client.query<{ id: string; name: string }>(`SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND m.role = 'owner' ORDER BY m.created_at, u.id LIMIT 1`, [tenantId])).rows[0];
      return row ? { tenantId, role: 'owner', userId: row.id, userName: row.name, permissions: permissionsOf('owner'), brandIds: null } : null;
    });
  }

  /** The weekly run: plans for companies where autopilot is in use (their day and hour), outcomes of weeks that ended. */
  async tick(now = new Date()): Promise<{ prepared: string[]; outcomes: string[] }> {
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ tenant_id: string; time_zone: string; weekday: number; hour: number }>(`SELECT * FROM autopilot.companies_in_use()`)).rows);
    const prepared: string[] = [];
    const outcomes: string[] = [];
    for (const company of rows) {
      const local = localParts(now, company.time_zone);
      try {
        const due = await this.database.inTenant(company.tenant_id, async (client) =>
          (await client.query<{ id: string }>(`SELECT id FROM autopilot.plans WHERE status = 'ready' AND outcome IS NULL AND week_end < $1::date`, [local.date])).rows.map((row) => row.id),
        );
        for (const id of due) if (await this.writeOutcome(company.tenant_id, id, now)) outcomes.push(id);
        if (local.weekday !== company.weekday || local.hour < company.hour) continue;
        const owner = await this.ownerOf(company.tenant_id);
        if (!owner) continue;
        const result = await this.prepare(owner, 'schedule', now);
        if (result.id) prepared.push(result.id);
      } catch (error) {
        this.logger.warn(`Autopilot run of a company failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return { prepared, outcomes };
  }
}

function flat(detail: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (key === 'rules') continue;
    out[key] = Array.isArray(value) ? value.join(', ') : value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : JSON.stringify(value);
  }
  return out;
}

