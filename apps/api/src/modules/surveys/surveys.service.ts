// M16-01, M16-02, M16-03: the Surveys screen. surveys:view reads surveys and their results
// (respondents' names need contacts:view; the CSV export with names needs contacts:export);
// surveys:edit creates and changes surveys; surveys:send sends invites and runs the triggers.
// Agency members see and change only their brands' surveys. Another company's rows are "not found".
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { commentsOf, type Lang, LANGS, newPublicKey, npsOf, type Question, readQuestions, readTexts, TEMPLATES, textIn, toCsv } from './survey-rules.js';
import { loadSurvey, SURVEY_COLUMNS, SurveySenderService, type SurveyRow } from './survey-sender.service.js';

const LANGUAGE_NAMES: Record<Lang, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };
const THEMES_SYSTEM =
  'You are the Analyst agent of WHIN-MKT. Group the customer comments given as data into at most 5 themes (what customers talk about), ' +
  'with how many comments mention each and whether the theme is mostly positive, mixed or negative, and write a 1–2 sentence summary. ' +
  'Use only the comments given; never invent names or numbers. Answer with one JSON object: {"summary":"...","themes":[{"label":"...","count":3,"sentiment":"negative"}],"confidence":0.8}.';
const STATUS_MOVES: Record<string, string[]> = { draft: ['active', 'archived'], active: ['closed'], closed: ['active', 'archived'], archived: [] };

@Injectable()
export class SurveysService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SurveySenderService) private readonly sender: SurveySenderService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async surveyOrFail(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<SurveyRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const survey = await loadSurvey(client, id, lock);
    if (!survey || !mayUseBrand(company, survey.brand_id)) throw ApiError.notFound();
    return survey;
  }

  private links(survey: SurveyRow) {
    const hosted = `${this.config.webOrigin}/s/${survey.public_key}`;
    return {
      hosted,
      iframe: `<iframe src="${hosted}?embed=1" title="${survey.name.replace(/"/g, '&quot;')}" style="width:100%;min-height:560px;border:0" loading="lazy"></iframe>`,
    };
  }

  private view(survey: SurveyRow) {
    return {
      id: survey.id,
      brand: { id: survey.brand_id, name: survey.brand_name },
      kind: survey.kind,
      name: survey.name,
      title: survey.title,
      intro: survey.intro,
      thanks: survey.thanks,
      questions: survey.questions,
      languages: survey.languages,
      status: survey.status,
      anonymous: survey.anonymous,
      linkEnabled: survey.link_enabled,
      channels: survey.channels,
      whatsappTemplate: survey.whatsapp_template,
      trigger: survey.trigger,
      delayDays: survey.delay_days,
      segmentId: survey.segment_id,
      throttleDays: survey.throttle_days,
      detractorTask: survey.detractor_task,
      taskDueDays: survey.task_due_days,
      promoterReferral: survey.promoter_referral,
      lastQuarter: survey.last_quarter,
      links: this.links(survey),
      updatedAt: survey.updated_at.toISOString(),
    };
  }

  private async stats(client: pg.PoolClient, surveyIds: string[]) {
    const rows = (
      await client.query<{ survey_id: string; responses: number; promoter: number; passive: number; detractor: number; csat_sum: number; csat_n: number; sent: number; throttled: number; blocked: number }>(
        `SELECT s.id AS survey_id,
                (SELECT count(*)::int FROM surveys.responses r WHERE r.survey_id = s.id) AS responses,
                (SELECT count(*)::int FROM surveys.responses r WHERE r.survey_id = s.id AND r.category = 'promoter') AS promoter,
                (SELECT count(*)::int FROM surveys.responses r WHERE r.survey_id = s.id AND r.category = 'passive') AS passive,
                (SELECT count(*)::int FROM surveys.responses r WHERE r.survey_id = s.id AND r.category = 'detractor') AS detractor,
                (SELECT coalesce(sum(score), 0)::int FROM surveys.responses r WHERE r.survey_id = s.id AND s.kind = 'csat' AND r.score IS NOT NULL) AS csat_sum,
                (SELECT count(score)::int FROM surveys.responses r WHERE r.survey_id = s.id AND s.kind = 'csat') AS csat_n,
                (SELECT count(*)::int FROM surveys.invites i WHERE i.survey_id = s.id AND i.status IN ('sent', 'answered')) AS sent,
                (SELECT count(*)::int FROM surveys.invites i WHERE i.survey_id = s.id AND i.status = 'throttled') AS throttled,
                (SELECT count(*)::int FROM surveys.invites i WHERE i.survey_id = s.id AND i.status IN ('blocked', 'failed')) AS blocked
           FROM surveys.surveys s WHERE s.id = ANY($1::uuid[])`,
        [surveyIds],
      )
    ).rows;
    return new Map(
      rows.map((row) => [
        row.survey_id,
        {
          responses: row.responses,
          categories: { promoter: row.promoter, passive: row.passive, detractor: row.detractor },
          nps: npsOf(row),
          // CSAT average as a decimal string with one place (no floating point in the answer).
          csat: row.csat_n ? (Math.round((row.csat_sum * 10) / row.csat_n) / 10).toFixed(1) : null,
          invites: { sent: row.sent, throttled: row.throttled, blocked: row.blocked },
          responseRate: row.sent ? Math.round((row.responses * 100) / Math.max(row.sent, 1)) : null,
        },
      ]),
    );
  }

  /** GET /v1/surveys: the surveys with their figures, the company NPS over 90 days (NPS answers only, not CSAT), the brands. */
  async overview(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const surveys = (await client.query<SurveyRow>(`SELECT ${SURVEY_COLUMNS} FROM surveys.surveys s JOIN tenant.brands b ON b.id = s.brand_id WHERE s.status <> 'archived' ORDER BY s.created_at DESC`)).rows.filter((row) => mayUseBrand(company, row.brand_id));
      const stats = await this.stats(client, surveys.map((survey) => survey.id));
      const brandIds = company.brandIds;
      const recent = (
        await client.query<{ promoter: number; passive: number; detractor: number; responses: number; tasks: number }>(
          `SELECT count(*) FILTER (WHERE r.category = 'promoter' AND s.kind <> 'csat')::int AS promoter, count(*) FILTER (WHERE r.category = 'passive' AND s.kind <> 'csat')::int AS passive,
                  count(*) FILTER (WHERE r.category = 'detractor' AND s.kind <> 'csat')::int AS detractor, count(*)::int AS responses, count(*) FILTER (WHERE r.follow_up = 'task_created')::int AS tasks
             FROM surveys.responses r JOIN surveys.surveys s ON s.id = r.survey_id
            WHERE r.submitted_at > $1::timestamptz - interval '90 days' AND ($2::uuid[] IS NULL OR s.brand_id = ANY($2::uuid[]))`,
          [now, brandIds],
        )
      ).rows[0]!;
      const brands = (await client.query<{ id: string; name: string; default_language: string }>(`SELECT id, name, default_language FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows.filter((brand) => mayUseBrand(company, brand.id));
      return {
        items: surveys.map((survey) => ({ id: survey.id, name: survey.name, kind: survey.kind, brand: { id: survey.brand_id, name: survey.brand_name }, status: survey.status, trigger: survey.trigger, channels: survey.channels, anonymous: survey.anonymous, ...stats.get(survey.id)! })),
        kpis: { nps: npsOf(recent), responses: recent.responses, promoters: recent.promoter, detractors: recent.detractor, tasks: recent.tasks },
        brands: brands.map((brand) => ({ id: brand.id, name: brand.name, defaultLanguage: brand.default_language })),
        can: { edit: can(company, 'surveys:edit'), send: can(company, 'surveys:send'), seeContacts: can(company, 'contacts:view'), export: can(company, 'contacts:export'), segments: can(company, 'segments:edit'), ai: can(company, 'agents:use') },
      };
    });
  }

  /** POST /v1/surveys { template: nps | csat | custom, brandId, name? }: a draft from a template. */
  async create(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['template', 'brandId', 'name']);
    const problems: FieldProblem[] = [];
    const template = input.template ?? 'nps';
    if (!['nps', 'csat', 'custom'].includes(template as string)) problems.push({ field: 'template', code: 'invalid_choice' });
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId as string)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    if (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 120)) problems.push({ field: 'name', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = (await client.query<{ default_language: Lang }>(`SELECT default_language FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rows[0];
      if (!brand) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const base =
        template === 'custom'
          ? {
              name: 'Custom survey',
              title: { en: 'Tell us what you think', ar: 'أخبرنا برأيك', hi: 'हमें अपनी राय बताएँ' },
              intro: {},
              thanks: TEMPLATES.nps.thanks,
              questions: [{ key: 'q1', type: 'rating', required: true, label: { en: 'How would you rate us?', ar: 'كيف تقيّمنا؟', hi: 'आप हमें कितनी रेटिंग देंगे?' } }] as Question[],
            }
          : TEMPLATES[template as 'nps' | 'csat'];
      const languages = [...new Set([brand.default_language, 'en'])].filter((one) => LANGS.includes(one as Lang));
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO surveys.surveys (brand_id, kind, name, title, intro, thanks, questions, languages, public_key, trigger, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11) RETURNING id`,
        [input.brandId, template, (input.name as string | undefined)?.trim() || base.name, base.title, base.intro, base.thanks, JSON.stringify(base.questions), languages, newPublicKey(), template === 'csat' ? 'after_delivery' : template === 'nps' ? 'quarterly' : 'manual', company.userId],
      );
      const survey = (await loadSurvey(client, rows[0]!.id))!;
      await this.audit.record(client, { action: 'create', record: { type: 'survey', id: survey.id, label: survey.name }, after: { kind: survey.kind, brandId: survey.brand_id, trigger: survey.trigger } });
      return this.view(survey);
    });
  }

  /** GET /v1/surveys/:id: the survey, its figures, the WhatsApp templates it may use, the segments. */
  async get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const survey = await this.surveyOrFail(client, company, id);
      const stats = (await this.stats(client, [survey.id])).get(survey.id)!;
      const templates = (
        await client.query<{ meta_name: string; language: string }>(
          `SELECT DISTINCT meta_name, language FROM messaging.whatsapp_template_submissions WHERE brand_id = $1 AND status = 'approved' AND coalesce(meta_category, category) = 'marketing' ORDER BY meta_name`,
          [survey.brand_id],
        )
      ).rows;
      const segments = (await client.query<{ id: string; name: string; brand_id: string | null }>(`SELECT id, name, brand_id FROM segments.segments WHERE kind = 'segment' AND status = 'active' ORDER BY name`)).rows.filter((row) => !row.brand_id || mayUseBrand(company, row.brand_id));
      const themes = survey.ai_themes as Record<string, unknown>;
      return { survey: this.view(survey), stats, whatsappTemplates: templates.map((row) => ({ name: row.meta_name, language: row.language })), segments: segments.map((row) => ({ id: row.id, name: row.name })), themes };
    });
  }

  /** PUT /v1/surveys/:id: words, questions and settings. Questions change only while no answer came in. */
  async update(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['name', 'title', 'intro', 'thanks', 'questions', 'languages', 'anonymous', 'linkEnabled', 'channels', 'whatsappTemplate', 'trigger', 'delayDays', 'segmentId', 'throttleDays', 'detractorTask', 'taskDueDays', 'promoterReferral']);
    const problems: FieldProblem[] = [];
    const sets: string[] = [];
    const values: unknown[] = [id];
    const set = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };
    if (input.name !== undefined) {
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 120) problems.push({ field: 'name', code: 'field_invalid' });
      else set('name', input.name.trim());
    }
    if (input.title !== undefined) set('title', readTexts(input.title, 'title', problems, 300));
    if (input.intro !== undefined) set('intro', readTexts(input.intro, 'intro', problems, 1000, false));
    if (input.thanks !== undefined) set('thanks', readTexts(input.thanks, 'thanks', problems, 1000, false));
    let questions: Question[] | undefined;
    if (input.questions !== undefined) {
      questions = readQuestions(input.questions, problems);
      set('questions', JSON.stringify(questions));
    }
    if (input.languages !== undefined) {
      if (!Array.isArray(input.languages) || !input.languages.length || !input.languages.every((one) => LANGS.includes(one as Lang))) problems.push({ field: 'languages', code: 'invalid_choice' });
      else set('languages', [...new Set(input.languages as string[])]);
    }
    const bool = (key: string, column: string) => {
      if (input[key] === undefined) return;
      if (typeof input[key] !== 'boolean') problems.push({ field: key, code: 'field_invalid' });
      else set(column, input[key]);
    };
    bool('anonymous', 'anonymous');
    bool('linkEnabled', 'link_enabled');
    bool('detractorTask', 'detractor_task');
    bool('promoterReferral', 'promoter_referral');
    const int = (key: string, column: string, min: number, max: number) => {
      if (input[key] === undefined) return;
      const value = input[key];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) problems.push({ field: key, code: 'field_invalid' });
      else set(column, value);
    };
    int('delayDays', 'delay_days', 0, 60);
    int('throttleDays', 'throttle_days', 1, 365);
    int('taskDueDays', 'task_due_days', 0, 30);
    if (input.channels !== undefined) {
      if (!Array.isArray(input.channels) || !input.channels.length || !input.channels.every((one) => one === 'email' || one === 'whatsapp')) problems.push({ field: 'channels', code: 'invalid_choice' });
      else set('channels', [...new Set(input.channels as string[])]);
    }
    if (input.whatsappTemplate !== undefined) {
      if (input.whatsappTemplate !== null && (typeof input.whatsappTemplate !== 'string' || !/^[a-z0-9_]{1,512}$/.test(input.whatsappTemplate))) problems.push({ field: 'whatsappTemplate', code: 'field_invalid' });
      else set('whatsapp_template', input.whatsappTemplate);
    }
    if (input.trigger !== undefined) {
      if (!['manual', 'after_delivery', 'quarterly'].includes(input.trigger as string)) problems.push({ field: 'trigger', code: 'invalid_choice' });
      else set('trigger', input.trigger);
    }
    if (input.segmentId !== undefined && input.segmentId !== null && !isUuid(input.segmentId)) problems.push({ field: 'segmentId', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.surveyOrFail(client, company, id, true);
      if (before.status === 'archived') throw new ApiError(409, 'survey_archived');
      // Review CW-4: whether a survey is anonymous is fixed once an invite has gone out or an answer came in.
      if (input.anonymous !== undefined && input.anonymous !== before.anonymous) {
        const used = (await client.query(`SELECT 1 FROM surveys.responses WHERE survey_id = $1 UNION ALL SELECT 1 FROM surveys.invites WHERE survey_id = $1 AND status IN ('sent', 'answered') LIMIT 1`, [id])).rowCount;
        if (used) throw new ApiError(409, 'survey_anonymous_locked');
      }
      if (questions) {
        const answered = (await client.query('SELECT 1 FROM surveys.responses WHERE survey_id = $1 LIMIT 1', [id])).rowCount;
        if (answered && JSON.stringify(questions) !== JSON.stringify(before.questions)) throw new ApiError(409, 'survey_questions_locked');
      }
      if (input.segmentId !== undefined) {
        if (input.segmentId !== null) {
          const segment = (await client.query<{ brand_id: string | null }>(`SELECT brand_id FROM segments.segments WHERE id = $1 AND kind = 'segment' AND status = 'active'`, [input.segmentId])).rows[0];
          if (!segment || (segment.brand_id && !mayUseBrand(company, segment.brand_id))) throw ApiError.invalidFields([{ field: 'segmentId', code: 'invalid_choice' }]);
        }
        set('segment_id', input.segmentId);
      }
      // A survey that starts listening to deliveries counts only deliveries from now on.
      if (input.trigger === 'after_delivery' && before.trigger !== 'after_delivery') sets.push(`event_cursor = (SELECT coalesce(max(seq), 0) FROM contacts.events)`);
      if (sets.length) {
        values.push(company.userId);
        await client.query(`UPDATE surveys.surveys SET ${sets.join(', ')}, updated_by = $${values.length}, updated_at = now() WHERE id = $1`, values);
      }
      const after = (await loadSurvey(client, id))!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'survey', id, label: after.name },
        before: { name: before.name, questions: JSON.stringify(before.questions), anonymous: before.anonymous, channels: before.channels.join(', '), trigger: before.trigger, throttleDays: before.throttle_days, segmentId: before.segment_id, detractorTask: before.detractor_task, promoterReferral: before.promoter_referral, linkEnabled: before.link_enabled },
        after: { name: after.name, questions: JSON.stringify(after.questions), anonymous: after.anonymous, channels: after.channels.join(', '), trigger: after.trigger, throttleDays: after.throttle_days, segmentId: after.segment_id, detractorTask: after.detractor_task, promoterReferral: after.promoter_referral, linkEnabled: after.link_enabled },
      });
      return this.view(after);
    });
  }

  /** POST /v1/surveys/:id/status { status }: draft → active → closed → active / archived. */
  async setStatus(company: CompanyContext, id: string, body: unknown) {
    const { status } = objectWithOnly(body, ['status']);
    if (typeof status !== 'string' || !['active', 'closed', 'archived'].includes(status)) throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const survey = await this.surveyOrFail(client, company, id, true);
      if (!STATUS_MOVES[survey.status]!.includes(status)) throw new ApiError(409, 'survey_status_invalid');
      await client.query(`UPDATE surveys.surveys SET status = $2, updated_by = $3, updated_at = now() ${status === 'active' && survey.trigger === 'after_delivery' && survey.status === 'draft' ? ', event_cursor = (SELECT coalesce(max(seq), 0) FROM contacts.events)' : ''} WHERE id = $1`, [id, status, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'survey', id, label: survey.name }, before: { status: survey.status }, after: { status } });
      return this.view((await loadSurvey(client, id))!);
    });
  }

  /** POST /v1/surveys/:id/send { contactId? }: invites one contact, or the whole audience now. */
  async send(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    const input = objectWithOnly(body ?? {}, ['contactId']);
    if (input.contactId !== undefined && !isUuid(input.contactId)) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    const survey = await this.database.inTenant(company.tenantId, (client) => this.surveyOrFail(client, company, id));
    if (survey.status !== 'active') throw new ApiError(409, 'survey_not_active');
    const key = `send:${now.toISOString().slice(0, 16)}`;
    const counts = input.contactId
      ? { sent: 0, blocked: 0, failed: 0, throttled: 0, already: 0, [await this.sender.invite(survey, input.contactId as string, key, now)]: 1 }
      : await this.sender.sendToAudience(survey, key, now);
    await this.database.inTenant(company.tenantId, (client) => this.audit.record(client, { action: 'send', record: { type: 'survey', id, label: survey.name }, after: { contactId: (input.contactId as string | undefined) ?? null, ...counts } }));
    return counts;
  }

  /** POST /v1/surveys/run: the triggers of this company now (the worker does it every minute); an agency member runs only their brands' surveys (review CW-5). */
  async runNow(company: CompanyContext, now = new Date()) {
    return this.sender.runCompany(company.tenantId, now, company.brandIds);
  }

  /** GET /v1/surveys/:id/responses?category=: newest first (names only with contacts:view). */
  async responses(company: CompanyContext, id: string, query: Record<string, unknown>) {
    const category = typeof query.category === 'string' && ['promoter', 'passive', 'detractor'].includes(query.category) ? query.category : null;
    const names = can(company, 'contacts:view');
    return this.database.inTenant(company.tenantId, async (client) => {
      const survey = await this.surveyOrFail(client, company, id);
      const rows = (
        await client.query<{ id: string; contact_id: string | null; display_name: string | null; via: string; language: string; score: number | null; category: string | null; answers: Record<string, unknown>; task_system: string | null; follow_up: string | null; referral_status: string | null; submitted_at: Date }>(
          `SELECT r.id, r.contact_id, c.display_name, r.via, r.language, r.score, r.category, r.answers, r.task_system, r.follow_up, r.referral_status, r.submitted_at
             FROM surveys.responses r LEFT JOIN contacts.contacts c ON c.id = r.contact_id
            WHERE r.survey_id = $1 AND ($2::text IS NULL OR r.category = $2) ORDER BY r.submitted_at DESC LIMIT 500`,
          [id, category],
        )
      ).rows;
      return {
        items: rows.map((row) => ({
          id: row.id,
          contact: names && row.contact_id ? { id: row.contact_id, name: row.display_name ?? '' } : null,
          anonymous: !row.contact_id,
          via: row.via,
          language: row.language,
          score: row.score,
          category: row.category,
          answers: row.answers,
          comment: commentsOf(survey.questions, row.answers as never).join(' · ') || null,
          task: row.task_system ? { system: row.task_system } : null,
          followUp: row.follow_up,
          referral: row.referral_status,
          submittedAt: row.submitted_at.toISOString(),
        })),
      };
    });
  }

  /** GET /v1/surveys/:id/export: every answer as CSV (contact name and email only with contacts:export). */
  async export(company: CompanyContext, id: string): Promise<{ filename: string; csv: string }> {
    const withPeople = can(company, 'contacts:export');
    return this.database.inTenant(company.tenantId, async (client) => {
      const survey = await this.surveyOrFail(client, company, id);
      const rows = (
        await client.query<{ id: string; display_name: string | null; email: string | null; via: string; language: string; score: number | null; category: string | null; answers: Record<string, unknown>; submitted_at: Date }>(
          `SELECT r.id, c.display_name, c.email, r.via, r.language, r.score, r.category, r.answers, r.submitted_at
             FROM surveys.responses r LEFT JOIN contacts.contacts c ON c.id = r.contact_id AND c.erased_at IS NULL
            WHERE r.survey_id = $1 ORDER BY r.submitted_at`,
          [id],
        )
      ).rows;
      const header = ['response_id', 'submitted_at', ...(withPeople ? ['contact_name', 'contact_email'] : []), 'via', 'language', 'score', 'category', ...survey.questions.map((question) => question.key)];
      const lines = rows.map((row) => [row.id, row.submitted_at.toISOString(), ...(withPeople ? [row.display_name ?? '', row.email ?? ''] : []), row.via, row.language, row.score ?? '', row.category ?? '', ...survey.questions.map((question) => row.answers[question.key] ?? '')]);
      await this.audit.record(client, { action: 'export', record: { type: 'survey', id, label: survey.name }, after: { rows: rows.length, withPeople } });
      return { filename: `survey-${survey.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'answers'}.csv`, csv: toCsv([header, ...lines]) };
    });
  }

  /** POST /v1/surveys/:id/themes { language?, refresh? }: the AI theme summary of the comments (cached per language). */
  async themes(company: CompanyContext, id: string, body: unknown, userLanguage: Lang, now = new Date()) {
    if (!can(company, 'agents:use') || !can(company, 'surveys:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['language', 'refresh']);
    const language: Lang = LANGS.includes(input.language as Lang) ? (input.language as Lang) : userLanguage;
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const survey = await this.surveyOrFail(client, company, id);
      const cached = (survey.ai_themes as Record<string, unknown>)[language];
      if (cached && input.refresh !== true) return { cached, survey, comments: [] as string[], names: [] as string[] };
      const rows = (
        await client.query<{ answers: Record<string, unknown>; display_name: string | null; first_name: string | null; last_name: string | null }>(
          `SELECT r.answers, c.display_name, c.first_name, c.last_name FROM surveys.responses r LEFT JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.survey_id = $1 ORDER BY r.submitted_at DESC LIMIT 200`,
          [id],
        )
      ).rows;
      const comments = rows.flatMap((row) => commentsOf(survey.questions, row.answers as never)).slice(0, 200).map((text) => text.slice(0, 500)); // at most 200 comments (WD-217, review CW-6)
      const names = rows.flatMap((row) => [row.display_name, row.first_name, row.last_name]).filter((name): name is string => !!name && name !== 'erased');
      return { cached: null, survey, comments, names };
    });
    if (prepared.cached) return { ...(prepared.cached as object), language, cached: true };
    if (!prepared.comments.length) throw new ApiError(409, 'survey_no_comments');
    await this.agents.ensureFeature(company, 'analyst', 'surveys.themes');
    const answer = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'analyst',
      purpose: 'summarise.survey_themes',
      system: `${THEMES_SYSTEM}\nWrite in ${LANGUAGE_NAMES[language]} (${language}).`,
      messages: [{ role: 'user', content: 'Group these survey comments into themes.' }],
      data: [{ label: 'survey_comments', text: JSON.stringify(prepared.comments) }],
      knownNames: prepared.names,
      json: true,
      validate: (value: unknown) => typeof (value as { summary?: unknown } | null)?.summary === 'string' && Array.isArray((value as { themes?: unknown }).themes),
      maxTokens: 700,
      meta: { comments: prepared.comments, language },
    });
    const json = answer.json as { summary: string; themes: { label?: unknown; count?: unknown; sentiment?: unknown }[]; confidence?: unknown };
    const result = {
      summary: String(json.summary).trim().slice(0, 1000),
      themes: json.themes.slice(0, 5).map((theme) => ({
        label: String(theme.label ?? '').slice(0, 80),
        count: typeof theme.count === 'number' && Number.isInteger(theme.count) && theme.count >= 0 ? theme.count : 0,
        sentiment: ['positive', 'mixed', 'negative'].includes(theme.sentiment as string) ? (theme.sentiment as string) : 'mixed',
      })),
      confidence: typeof json.confidence === 'number' && json.confidence >= 0 && json.confidence <= 1 ? json.confidence : 0.7,
      comments: prepared.comments.length,
      at: now.toISOString(),
    };
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`UPDATE surveys.surveys SET ai_themes = ai_themes || jsonb_build_object($2::text, $3::jsonb) WHERE id = $1`, [id, language, JSON.stringify(result)]);
      await this.audit.record(client, { action: 'create', record: { type: 'survey', id, label: prepared.survey.name }, after: { aiThemes: language, comments: result.comments } });
    });
    return { ...result, language, cached: false };
  }

  /**
   * POST /v1/surveys/segments { brandId? }: the Promoters, Passives and Detractors segments (the
   * latest NPS / CSAT answer in the last 365 days). Existing ones with the same name are kept.
   */
  async feedbackSegments(company: CompanyContext, body: unknown) {
    if (!can(company, 'segments:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['brandId']);
    const brandId = isUuid(input.brandId) ? (input.brandId as string) : null;
    if (company.brandIds !== null && (!brandId || !mayUseBrand(company, brandId))) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const names = { promoter: 'Survey promoters', passive: 'Survey passives', detractor: 'Survey detractors' } as const;
    const out: { category: string; id: string; name: string; created: boolean }[] = [];
    for (const category of ['promoter', 'passive', 'detractor'] as const) {
      const existing = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string }>(`SELECT id FROM segments.segments WHERE kind = 'segment' AND name = $1 AND status = 'active'`, [names[category]])).rows[0]?.id);
      if (existing) {
        out.push({ category, id: existing, name: names[category], created: false });
        continue;
      }
      const made = await this.segments.create(company, 'segment', {
        name: names[category],
        description: `Contacts whose latest survey score (last 365 days) makes them ${category}s.`,
        brandId,
        rules: { version: 1, root: { op: 'and', rules: [{ type: 'survey', did: true, category: [category], lastDays: 365 }] } },
      });
      out.push({ category, id: made.id, name: made.name, created: true });
    }
    return { items: out };
  }

  /** GET /v1/surveys/contacts/:contactId: the contact's answers (contact page). */
  async ofContact(company: CompanyContext, contactId: string) {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (
        await client.query<{ id: string; survey_id: string; name: string; brand_id: string; kind: string; score: number | null; category: string | null; via: string; submitted_at: Date }>(
          `SELECT r.id, r.survey_id, s.name, s.brand_id, s.kind, r.score, r.category, r.via, r.submitted_at FROM surveys.responses r JOIN surveys.surveys s ON s.id = r.survey_id
            WHERE r.contact_id = $1 ORDER BY r.submitted_at DESC LIMIT 20`,
          [contactId],
        )
      ).rows.filter((row) => mayUseBrand(company, row.brand_id));
      const latest = rows.find((row) => row.category);
      return {
        latest: latest ? { score: latest.score, category: latest.category, kind: latest.kind, survey: latest.name, at: latest.submitted_at.toISOString() } : null,
        items: rows.map((row) => ({ id: row.id, survey: { id: row.survey_id, name: row.name }, kind: row.kind, score: row.score, category: row.category, via: row.via, at: row.submitted_at.toISOString() })),
      };
    });
  }

  /** Words for a survey in one language (tests and the seed). */
  static titleIn(survey: Pick<SurveyRow, 'title'>, language: Lang) {
    return textIn(survey.title, language);
  }
}
