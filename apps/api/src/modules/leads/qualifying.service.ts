// M08-08 follow-up: the WhatsApp qualifying flow (FR-08.8). Per brand, up to 5 questions (free
// text, or up to 3 buttons sent as numbered choices), each filling one lead field (name, city,
// need, budget, timeline, company). After a new click-to-WhatsApp or missed-call lead (the sources
// the brand picks), the questions go one by one on WhatsApp:
//  - only inside the 24-hour customer service window (the person's last WhatsApp message to the
//    brand under 24 hours old): otherwise nothing is sent and the run stops "window closed" — a
//    missed call alone never opens the window (WD-88);
//  - only through MessagingSendService, so the Compliance guard decides every question (consent
//    basis, DND, quiet hours, sender rules) and its answer is kept with the run;
//  - the next question waits for the answer; a button question answered with something else is
//    asked once more, then the words are taken as they are; no answer within 24 hours: expired.
// Answers go on the lead (need, budget, timeline as urgency) and the contact (an empty name, city or
// company), the Lead agent's line is worked out again and the contact's score is recalculated.
// Questions are sent by the in-API job (every 30 s) and, on this computer, nudged a moment after an
// answer; the mock WhatsApp provider is the only one used locally.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { SERVICE_WINDOW_HOURS, serviceWindow } from '../messaging/conversation-rules.js';
import { ConversationsService } from '../messaging/conversations.service.js';
import { MessagingSendService } from '../messaging/messaging-send.service.js';
import { type LeadEvent, LeadIntakeService } from './lead-intake.service.js';
import { LeadPipelineService } from './lead-pipeline.service.js';
import { ScoringService } from './scoring.service.js';

export const QUALIFYING_FIELDS = ['name', 'city', 'need', 'budget', 'timeline', 'company'] as const;
type QualifyingField = (typeof QUALIFYING_FIELDS)[number];
export const QUALIFYING_SOURCES = ['click_to_whatsapp', 'missed_call'] as const;
const MAX_QUESTIONS = 5;
const MAX_OPTIONS = 3;
const background = process.env.NODE_ENV !== 'test' && !process.env.VITEST;

export type Question = { id: string; kind: 'text' | 'buttons'; text: string; options: string[]; field: QualifyingField };
type FlowRow = { brand_id: string; enabled: boolean; questions: Question[]; sources: string[]; updated_by_name: string; updated_at: Date };
type RunRow = { id: string; tenant_id: string; brand_id: string; lead_id: string; contact_id: string; phone: string | null; questions: Question[]; step: number; state: string; answers: Record<string, string>; retries: number; due_at: Date | null; asked_at: Date | null; reasons: { code: string; message?: string }[]; created_at: Date; updated_at: Date };

/** A question as it goes on WhatsApp: the text, then numbered choices for a button question. */
export function questionText(question: Question): string {
  if (question.kind !== 'buttons') return question.text;
  return `${question.text}\n${question.options.map((option, index) => `${index + 1}. ${option}`).join('\n')}`;
}

/** The answer to a question: a button question takes the choice's number or its words; null when no choice matches. */
export function answerOf(question: Question, text: string): string | null {
  const said = text.trim().slice(0, 200);
  if (!said) return null;
  if (question.kind !== 'buttons') return said;
  const number = /^\s*(\d)\s*[.)]?\s*$/.exec(said);
  if (number) return question.options[Number(number[1]) - 1] ?? null;
  return question.options.find((option) => option.trim().toLowerCase() === said.toLowerCase()) ?? null;
}

/** Reads and checks a flow's questions (at most 5; buttons 2–3 choices of up to 20 characters; one field each). */
export function readQuestions(value: unknown): Question[] {
  if (!Array.isArray(value) || value.length > MAX_QUESTIONS) throw ApiError.invalidFields([{ field: 'questions', code: 'field_invalid' }]);
  const problems: FieldProblem[] = [];
  const out: Question[] = [];
  const used = new Set<string>();
  value.forEach((raw, index) => {
    const at = `questions.${index}`;
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const kind = item.kind === 'buttons' ? 'buttons' : item.kind === 'text' ? 'text' : null;
    if (!kind) problems.push({ field: `${at}.kind`, code: 'invalid_choice' });
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text || text.length > 300) problems.push({ field: `${at}.text`, code: text ? 'field_too_long' : 'field_required' });
    const field = (QUALIFYING_FIELDS as readonly unknown[]).includes(item.field) ? (item.field as QualifyingField) : null;
    if (!field || used.has(field)) problems.push({ field: `${at}.field`, code: 'invalid_choice' });
    if (field) used.add(field);
    let options: string[] = [];
    if (kind === 'buttons') {
      options = Array.isArray(item.options) ? (item.options as unknown[]).map((option) => (typeof option === 'string' ? option.trim() : '')) : [];
      if (options.length < 2 || options.length > MAX_OPTIONS || options.some((option) => !option || option.length > 20) || new Set(options.map((o) => o.toLowerCase())).size !== options.length) problems.push({ field: `${at}.options`, code: 'field_invalid' });
    }
    out.push({ id: `q${index + 1}`, kind: kind ?? 'text', text, options, field: field ?? 'need' });
  });
  if (problems.length) throw ApiError.invalidFields(problems);
  return out;
}

@Injectable()
export class QualifyingService {
  private readonly logger = new Logger('Qualifying');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(LeadPipelineService) private readonly pipeline: LeadPipelineService,
    @Inject(ConversationsService) private readonly conversations: ConversationsService,
    @Inject(MessagingSendService) private readonly sender: MessagingSendService,
    @Inject(ScoringService) private readonly scoring: ScoringService,
  ) {
    this.intake.onLead((client, tenantId, lead, now) => this.start(client, tenantId, lead, now));
    this.conversations.onInbound((client, input) => this.answer(client, input));
    this.pipeline.addJob((tenantId, now) => this.runDue(tenantId, now));
  }

  // ------------------------------------------------------------ settings

  private flowView(brandId: string, row: FlowRow | undefined, company: CompanyContext) {
    return {
      brandId,
      enabled: row?.enabled ?? false,
      questions: row?.questions ?? [],
      sources: row?.sources ?? [...QUALIFYING_SOURCES],
      updatedBy: row?.updated_by_name ?? null,
      updatedAt: row?.updated_at.toISOString() ?? null,
      fields: QUALIFYING_FIELDS,
      allSources: QUALIFYING_SOURCES,
      maxQuestions: MAX_QUESTIONS,
      canEdit: can(company, 'company:edit'),
    };
  }

  private async brand(client: pg.PoolClient, company: CompanyContext, brandId: unknown): Promise<string> {
    if (!isUuid(brandId) || !mayUseBrand(company, brandId)) throw ApiError.notFound();
    if (!(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount) throw ApiError.notFound();
    return brandId;
  }

  /** GET /v1/qualifying-flows/:brandId */
  async get(company: CompanyContext, brandId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const id = await this.brand(client, company, brandId);
      const row = (await client.query<FlowRow>('SELECT * FROM leads.qualifying_flows WHERE brand_id = $1', [id])).rows[0];
      return this.flowView(id, row, company);
    });
  }

  /** PUT /v1/qualifying-flows/:brandId { enabled, questions, sources } (company:edit). */
  async save(company: CompanyContext, brandId: string, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['enabled', 'questions', 'sources']);
    const questions = readQuestions(input.questions ?? []);
    const enabled = input.enabled === true;
    if (enabled && !questions.length) throw ApiError.invalidFields([{ field: 'questions', code: 'field_required' }]);
    const sources = input.sources === undefined ? [...QUALIFYING_SOURCES] : Array.isArray(input.sources) ? [...new Set(input.sources as unknown[])] : [];
    if (!sources.length || sources.some((source) => !(QUALIFYING_SOURCES as readonly unknown[]).includes(source))) throw ApiError.invalidFields([{ field: 'sources', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const id = await this.brand(client, company, brandId);
      const before = (await client.query<FlowRow>('SELECT * FROM leads.qualifying_flows WHERE brand_id = $1 FOR UPDATE', [id])).rows[0];
      await client.query(
        `INSERT INTO leads.qualifying_flows (brand_id, enabled, questions, sources, updated_by, updated_by_name, updated_at) VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (tenant_id, brand_id) DO UPDATE SET enabled = EXCLUDED.enabled, questions = EXCLUDED.questions, sources = EXCLUDED.sources, updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [id, enabled, JSON.stringify(questions), sources, company.userId, company.userName],
      );
      await this.audit.record(client, {
        action: before ? 'update' : 'create',
        record: { type: 'qualifying_flow', id, label: 'WhatsApp qualifying flow' },
        before: before ? { enabled: before.enabled, questions: JSON.stringify(before.questions), sources: before.sources.join(', ') } : null,
        after: { enabled, questions: JSON.stringify(questions), sources: (sources as string[]).join(', ') },
      });
      const row = (await client.query<FlowRow>('SELECT * FROM leads.qualifying_flows WHERE brand_id = $1', [id])).rows[0];
      return this.flowView(id, row, company);
    });
  }

  /** GET /v1/qualifying-flows/leads/:leadId: the lead's run (answers masked without contacts:view). */
  async forLead(company: CompanyContext, leadId: string) {
    if (!isUuid(leadId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const lead = (await client.query<{ brand_id: string }>(`SELECT brand_id FROM pipeline.records WHERE id = $1 AND kind = 'lead'`, [leadId])).rows[0];
      if (!lead || !mayUseBrand(company, lead.brand_id)) throw ApiError.notFound();
      const run = (await client.query<RunRow>('SELECT * FROM leads.qualifying_runs WHERE lead_id = $1', [leadId])).rows[0];
      if (!run) return { run: null };
      const masked = !can(company, 'contacts:view');
      return {
        run: {
          state: run.state,
          step: run.step,
          total: run.questions.length,
          questions: run.questions.map((question) => ({ id: question.id, field: question.field, text: question.text, answer: run.answers[question.field] === undefined ? null : masked ? '•••' : run.answers[question.field] })),
          reasons: run.reasons,
          askedAt: run.asked_at?.toISOString() ?? null,
          updatedAt: run.updated_at.toISOString(),
        },
      };
    });
  }

  // ------------------------------------------------------------ the flow

  /** A new lead from a picked source of a brand with the flow on: a run waits to send question 1. */
  private async start(client: pg.PoolClient, _tenantId: string, lead: LeadEvent, now: Date): Promise<void> {
    if (!lead.created) return;
    const flow = (await client.query<FlowRow>('SELECT * FROM leads.qualifying_flows WHERE brand_id = $1', [lead.brandId])).rows[0];
    if (!flow?.enabled || !flow.questions.length || !flow.sources.includes(lead.source)) return;
    const contact = (await client.query<{ whatsapp: string | null; phone: string | null }>('SELECT whatsapp, phone FROM contacts.contacts WHERE id = $1', [lead.contactId])).rows[0];
    const phone = contact?.whatsapp ?? contact?.phone;
    if (!phone) return;
    await client.query(`INSERT INTO leads.qualifying_runs (brand_id, lead_id, contact_id, phone, questions, state, due_at) VALUES ($1, $2, $3, $4, $5, 'queued', $6) ON CONFLICT (lead_id) DO NOTHING`, [
      lead.brandId,
      lead.leadId,
      lead.contactId,
      phone,
      JSON.stringify(flow.questions),
      now,
    ]);
    await this.pipeline.event(client, lead.leadId, 'qualifying', { status: 'queued', total: flow.questions.length }, null, now);
  }

  /** A WhatsApp message from a person with a question waiting: the answer, then the next question. */
  private async answer(client: pg.PoolClient, input: { brandId: string; channel: 'whatsapp' | 'sms'; phone: string; at: Date; text: string | null }): Promise<void> {
    if (input.channel !== 'whatsapp' || !input.text?.trim()) return;
    const run = (await client.query<RunRow>(`SELECT * FROM leads.qualifying_runs WHERE brand_id = $1 AND phone = $2 AND state = 'waiting' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [input.brandId, input.phone])).rows[0];
    if (!run) return;
    const question = run.questions[run.step];
    if (!question) return;
    let value = answerOf(question, input.text);
    if (value === null && run.retries < 1) {
      // A button question answered with something else: asked once more.
      await client.query(`UPDATE leads.qualifying_runs SET state = 'queued', due_at = $2, retries = retries + 1, updated_at = $2 WHERE id = $1`, [run.id, input.at]);
      this.nudge(run.tenant_id);
      return;
    }
    value ??= input.text.trim().slice(0, 200);
    const answers = { ...run.answers, [question.field]: value };
    const next = run.step + 1;
    const done = next >= run.questions.length;
    await client.query(`UPDATE leads.qualifying_runs SET answers = $2, step = $3, state = $4, due_at = $5, retries = 0, updated_at = $6 WHERE id = $1`, [run.id, JSON.stringify(answers), next, done ? 'done' : 'queued', done ? null : input.at, input.at]);
    await this.apply(client, run, question.field, value, input.at);
    await this.pipeline.event(client, run.lead_id, 'qualifying', { status: done ? 'done' : 'answered', field: question.field, step: next, total: run.questions.length }, null, input.at);
    await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'pipeline_record', id: run.lead_id, label: 'lead' }, after: { qualifying: question.field, step: next, done } });
    await this.scoring.scoreContact(client, run.tenant_id, run.contact_id, input.at, 'activity');
    if (!done) this.nudge(run.tenant_id);
  }

  /** An answer onto the lead (need, budget, timeline) or the contact (only an empty name, city, company). */
  private async apply(client: pg.PoolClient, run: RunRow, field: QualifyingField, value: string, now: Date): Promise<void> {
    if (field === 'need' || field === 'budget' || field === 'timeline') {
      const key = field === 'timeline' ? 'urgency' : field;
      await client.query(`UPDATE pipeline.records SET details = details || jsonb_build_object($2::text, $3::text), ai_line = '{}', ai_summary = '{}', last_activity_at = $4, updated_at = $4 WHERE id = $1`, [run.lead_id, key, value, now]);
      return;
    }
    const contact = (await client.query<{ display_name: string; first_name: string | null; city: string | null; company_name: string | null; phone: string | null; whatsapp: string | null }>('SELECT display_name, first_name, city, company_name, phone, whatsapp FROM contacts.contacts WHERE id = $1 FOR UPDATE', [run.contact_id])).rows[0];
    if (!contact) return;
    if (field === 'name' && (!contact.first_name && (contact.display_name === contact.phone || contact.display_name === contact.whatsapp))) {
      const [first, ...rest] = value.split(/\s+/).filter(Boolean);
      await client.query('UPDATE contacts.contacts SET first_name = $2, last_name = $3, display_name = $4, updated_at = now() WHERE id = $1', [run.contact_id, first?.slice(0, 80) ?? null, rest.join(' ').slice(0, 80) || null, value.slice(0, 200)]);
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'contact', id: run.contact_id, label: value.slice(0, 200) }, before: { name: contact.display_name }, after: { name: value.slice(0, 200), via: 'WhatsApp qualifying flow' } });
    } else if (field === 'city' && !contact.city) {
      await client.query('UPDATE contacts.contacts SET city = $2, updated_at = now() WHERE id = $1', [run.contact_id, value.slice(0, 80)]);
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'contact', id: run.contact_id, label: contact.display_name }, before: { city: null }, after: { city: value.slice(0, 80), via: 'WhatsApp qualifying flow' } });
    } else if (field === 'company' && !contact.company_name) {
      await client.query('UPDATE contacts.contacts SET company_name = $2, updated_at = now() WHERE id = $1', [run.contact_id, value.slice(0, 160)]);
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'contact', id: run.contact_id, label: contact.display_name }, before: { company: null }, after: { company: value.slice(0, 160), via: 'WhatsApp qualifying flow' } });
    }
    await client.query(`UPDATE pipeline.records SET ai_line = '{}', ai_summary = '{}', last_activity_at = $2, updated_at = $2 WHERE id = $1`, [run.lead_id, now]);
  }

  private nudge(tenantId: string): void {
    if (!background) return;
    setTimeout(() => void this.runDue(tenantId, new Date()).catch((error: Error) => this.logger.warn(`Qualifying flow failed: ${error.message.split('\n')[0]}`)), 1500).unref();
  }

  /** The job: questions due now are sent; runs with no answer for 24 hours expire. */
  async runDue(tenantId: string, now = new Date(), leadId?: string): Promise<number> {
    const due = await this.database.inTenant(tenantId, async (client) => {
      const cutoff = new Date(now.getTime() - SERVICE_WINDOW_HOURS * 3_600_000);
      const expired = await client.query<{ lead_id: string }>(`UPDATE leads.qualifying_runs SET state = 'expired', updated_at = $1 WHERE state = 'waiting' AND asked_at < $2 RETURNING lead_id`, [now, cutoff]);
      for (const row of expired.rows) await this.pipeline.event(client, row.lead_id, 'qualifying', { status: 'expired' }, null, now);
      return (await client.query<{ id: string }>(`SELECT id FROM leads.qualifying_runs WHERE state = 'queued' AND due_at <= $1 ${leadId ? 'AND lead_id = $2' : ''} ORDER BY due_at LIMIT 50`, leadId ? [now, leadId] : [now])).rows;
    });
    for (const { id } of due) await this.ask(tenantId, id, now);
    return due.length;
  }

  /** Sends the run's current question (inside the 24-hour window, through the Compliance guard). */
  private async ask(tenantId: string, runId: string, now: Date): Promise<void> {
    const prepared = await this.database.inTenant(tenantId, async (client) => {
      const run = (await client.query<RunRow>(`SELECT * FROM leads.qualifying_runs WHERE id = $1 AND state = 'queued' FOR UPDATE SKIP LOCKED`, [runId])).rows[0];
      if (!run) return null;
      const question = run.questions[run.step];
      if (!question) {
        await client.query(`UPDATE leads.qualifying_runs SET state = 'done', due_at = NULL, updated_at = $2 WHERE id = $1`, [run.id, now]);
        return null;
      }
      // The same window MessagingSendService checks: the number's last WhatsApp message to the brand.
      const last = (await client.query<{ at: Date | null }>(`SELECT max(received_at) AS at FROM messaging.inbound_messages WHERE brand_id = $1 AND channel = 'whatsapp' AND from_phone = $2 AND received_at <= $3`, [run.brand_id, run.phone, now])).rows[0]?.at ?? null;
      const open = serviceWindow(last, now).open;
      if (!open) {
        // Never a free-form WhatsApp outside the window (WD-54, WD-88): the flow stops here.
        await this.stop(client, run, 'window_closed', [{ code: 'whatsapp_window_closed' }], now);
        return null;
      }
      // Claimed: another job run will not send it twice.
      await client.query(`UPDATE leads.qualifying_runs SET state = 'waiting', asked_at = $2, due_at = NULL, updated_at = $2 WHERE id = $1`, [run.id, now]);
      return { run, question };
    });
    if (!prepared) return;
    const { run, question } = prepared;
    const sent = await this.sender.send(
      tenantId,
      { brandId: run.brand_id, channel: 'whatsapp', category: 'service', kind: 'reply', contactId: run.contact_id, phone: null, text: questionText(question), language: null, template: null, dltTemplateId: null, campaignId: null },
      null,
      'en',
      now,
    );
    await this.database.inTenant(tenantId, async (client) => {
      if (sent.status === 'sent') {
        await this.pipeline.event(client, run.lead_id, 'qualifying', { status: 'asked', field: question.field, step: run.step + 1, total: run.questions.length }, null, now);
        await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'pipeline_record', id: run.lead_id, label: 'lead' }, after: { qualifying: question.field, step: run.step + 1, messageId: sent.messageId } });
        return;
      }
      const reasons = sent.compliance.reasons.filter((reason) => reason.outcome === 'block').map((reason) => ({ code: reason.code, ...(reason.message ? { message: reason.message } : {}) }));
      const locked = (await client.query<RunRow>('SELECT * FROM leads.qualifying_runs WHERE id = $1 FOR UPDATE', [run.id])).rows[0]!;
      await this.stop(client, locked, sent.status === 'blocked' ? 'blocked' : 'failed', reasons.length ? reasons : sent.failure ? [{ code: sent.failure }] : [], now);
    });
  }

  private async stop(client: pg.PoolClient, run: RunRow, state: 'window_closed' | 'blocked' | 'failed', reasons: { code: string; message?: string }[], now: Date): Promise<void> {
    await client.query(`UPDATE leads.qualifying_runs SET state = $2, reasons = $3, due_at = NULL, updated_at = $4 WHERE id = $1`, [run.id, state, JSON.stringify(reasons), now]);
    await this.pipeline.event(client, run.lead_id, 'qualifying', { status: state, ...(reasons[0] ? { reason: reasons[0].code } : {}) }, null, now);
    await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'pipeline_record', id: run.lead_id, label: 'lead' }, after: { qualifying: state, reasons: reasons.map((reason) => reason.code).join(', ') } });
  }
}
