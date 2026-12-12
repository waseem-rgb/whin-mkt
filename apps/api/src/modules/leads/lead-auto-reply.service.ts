// M08-09: the instant auto-reply. A new lead whose consent basis allows a reply is queued at once
// (auto_reply_due_at); the in-API job (every 30 s, so well within 2 minutes) answers it by the
// channel it used (email, WhatsApp, SMS) with the brand's template for that channel and basis
// (Settings › Lead pipeline › Auto-replies). Rules (WD-67):
//  - consent: the "consent" template, else the service one; consent pending (double opt-in not
//    confirmed yet) and service-reply-only leads: only a service or transactional template (a
//    WhatsApp utility template); "none": no reply at all;
//  - email auto-replies use service / transactional templates only (no per-message unsubscribe
//    link yet), through the email sending gate (sandbox, domain, suppression, Compliance guard);
//  - WhatsApp and SMS go through MessagingSendService (the Compliance guard, the brand's
//    providers); the guard's answer is stored with the result on the lead.
// The auto-reply is not "contact" for the SLA (a person still has to reach the lead).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { renderText, type VariableName } from '../content/template-rules.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { Category } from '../country-packs/pack-types.js';
import { ChannelsService } from '../email/channels.service.js';
import { renderFor, valuesFor } from '../email/send-render.js';
import { SendingGateService } from '../email/sending-gate.service.js';
import { SendsService } from '../email/sends.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { replyCategory } from '../messaging/conversation-rules.js';
import { MessagingSendService } from '../messaging/messaging-send.service.js';
import { WhatsAppTemplatesService } from '../messaging/whatsapp-templates.service.js';
import { LeadPipelineService } from './lead-pipeline.service.js';
import { personalNamesIn } from '../personal/personal-send.service.js';

export const REPLY_CHANNELS = ['email', 'whatsapp', 'sms'] as const;
type ReplyChannel = (typeof REPLY_CHANNELS)[number];
const BASES = ['consent', 'service_reply_only'] as const;
type Basis = (typeof BASES)[number];

type RuleRow = { id: string; brand_id: string; channel: ReplyChannel; basis: Basis; template_id: string | null; whatsapp_template: string | null; whatsapp_language: string | null; enabled: boolean; updated_by: string | null; updated_by_name: string };
export type AutoReplyResult = {
  status: 'sent' | 'blocked' | 'failed' | 'skipped';
  channel: ReplyChannel | null;
  template: string | null;
  reasons: { code: string; outcome?: string; message?: string }[];
  failure: string | null;
  messageId: string | null;
  at: string;
};

type LeadForReply = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name: string;
  contact_id: string | null;
  consent_basis: string;
  channel: ReplyChannel | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  company_name: string | null;
  city: string | null;
  language: string | null;
};

@Injectable()
export class LeadAutoReplyService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(MessagingSendService) private readonly sender: MessagingSendService,
    @Inject(WhatsAppTemplatesService) private readonly templates: WhatsAppTemplatesService,
    @Inject(LeadPipelineService) private readonly pipeline: LeadPipelineService,
  ) {
    this.pipeline.addJob((tenantId, now) => this.runDue(tenantId, now));
  }

  // ------------------------------------------------------------ the mapping (settings)

  /** GET /v1/leads/auto-replies?brandId=: the brand's templates per channel and basis, and what may be chosen. */
  async rules(company: CompanyContext, brandId: unknown) {
    if (!isUuid(brandId) || !mayUseBrand(company, brandId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await client.query('SELECT 1 FROM tenant.brands WHERE id = $1', [brandId]);
      if (!brand.rowCount) throw ApiError.notFound();
      const { rows } = await client.query<RuleRow>('SELECT * FROM leads.auto_replies WHERE brand_id = $1 ORDER BY channel, basis', [brandId]);
      // M26 review fix: whether an email template uses personal variables (auto-replies send their fallbacks).
      const items = await client.query<{ id: string; name: string; channel: string; category: string; body: unknown }>(
        `SELECT i.id, i.name, i.channel, i.category, CASE WHEN i.channel = 'email' THEN (SELECT v.body FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved' ORDER BY v.version DESC LIMIT 1) END AS body FROM content.items i
          WHERE i.brand_id = $1 AND i.channel IN ('email', 'sms') AND i.archived_at IS NULL
            AND EXISTS (SELECT 1 FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved') ORDER BY i.name`,
        [brandId],
      );
      const whatsapp = await client.query<{ meta_name: string; language: string; category: string; meta_category: string | null; item_name: string }>(
        `SELECT s.meta_name, s.language, s.category, s.meta_category, i.name AS item_name FROM messaging.whatsapp_template_submissions s JOIN content.items i ON i.id = s.item_id
          WHERE s.brand_id = $1 AND s.status = 'approved' ORDER BY i.name, s.language`,
        [brandId],
      );
      return {
        brandId,
        rules: rows.map((row) => ({ channel: row.channel, basis: row.basis, templateId: row.template_id, whatsappTemplate: row.whatsapp_template, whatsappLanguage: row.whatsapp_language, enabled: row.enabled, updatedBy: row.updated_by_name })),
        options: {
          email: items.rows.filter((item) => item.channel === 'email').map((item) => ({ id: item.id, name: item.name, category: item.category, allowed: item.category !== 'promotional' ? BASES : [], personal: personalNamesIn(item.body).length > 0 })),
          sms: items.rows.filter((item) => item.channel === 'sms').map((item) => ({ id: item.id, name: item.name, category: item.category, allowed: item.category === 'promotional' ? ['consent'] : BASES })),
          whatsapp: whatsapp.rows.map((item) => {
            const category = item.meta_category ?? item.category;
            return { name: item.meta_name, language: item.language, label: item.item_name, category, allowed: category === 'marketing' ? ['consent'] : BASES };
          }),
        },
        canEdit: can(company, 'company:edit'),
      };
    });
  }

  /** PUT /v1/leads/auto-replies { brandId, rules: [{ channel, basis, templateId | whatsappTemplate + whatsappLanguage, enabled }] }. */
  async saveRules(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'rules']);
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) throw ApiError.notFound();
    if (!Array.isArray(input.rules) || input.rules.length > 6) throw ApiError.invalidFields([{ field: 'rules', code: 'field_invalid' }]);
    const brandId = input.brandId;
    await this.database.inTenant(company.tenantId, async (client) => {
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const problems: FieldProblem[] = [];
      const seen = new Set<string>();
      const clean: { channel: ReplyChannel; basis: Basis; templateId: string | null; whatsappTemplate: string | null; whatsappLanguage: string | null; enabled: boolean }[] = [];
      for (const [index, raw] of (input.rules as unknown[]).entries()) {
        const at = `rules.${index}`;
        const rule = (raw ?? {}) as Record<string, unknown>;
        const channel = rule.channel as ReplyChannel;
        const basis = rule.basis as Basis;
        if (!(REPLY_CHANNELS as readonly unknown[]).includes(channel) || !(BASES as readonly unknown[]).includes(basis) || seen.has(`${channel}:${basis}`)) {
          problems.push({ field: at, code: 'invalid_choice' });
          continue;
        }
        seen.add(`${channel}:${basis}`);
        const enabled = rule.enabled !== false;
        if (channel === 'whatsapp') {
          const name = typeof rule.whatsappTemplate === 'string' ? rule.whatsappTemplate : '';
          const language = typeof rule.whatsappLanguage === 'string' ? rule.whatsappLanguage : '';
          const stored = name && language ? await this.templates.forSend(client, brandId, name, language) : null;
          if (!stored || stored.status !== 'approved') problems.push({ field: `${at}.whatsappTemplate`, code: 'invalid_choice' });
          // A service-reply-only lead never gets a marketing template (WD-67).
          else if (basis === 'service_reply_only' && stored.whatsappCategory === 'marketing') problems.push({ field: `${at}.whatsappTemplate`, code: 'lead_auto_reply_not_allowed' });
          else clean.push({ channel, basis, templateId: null, whatsappTemplate: name, whatsappLanguage: language, enabled });
          continue;
        }
        const item = isUuid(rule.templateId)
          ? (
              await client.query<{ category: string; dlt_template_id: string | null }>(
                `SELECT i.category, i.dlt_template_id FROM content.items i WHERE i.id = $1 AND i.brand_id = $2 AND i.channel = $3 AND i.archived_at IS NULL
                   AND EXISTS (SELECT 1 FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved')`,
                [rule.templateId, brandId, channel],
              )
            ).rows[0]
          : undefined;
        if (!item) problems.push({ field: `${at}.templateId`, code: 'invalid_choice' });
        else if ((channel === 'email' || basis === 'service_reply_only') && item.category === 'promotional') problems.push({ field: `${at}.templateId`, code: 'lead_auto_reply_not_allowed' });
        else if (channel === 'sms' && country === 'IN' && !item.dlt_template_id) problems.push({ field: `${at}.templateId`, code: 'lead_auto_reply_dlt_missing' });
        else clean.push({ channel, basis, templateId: rule.templateId as string, whatsappTemplate: null, whatsappLanguage: null, enabled });
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      const before = await client.query<RuleRow>('SELECT * FROM leads.auto_replies WHERE brand_id = $1', [brandId]);
      await client.query('DELETE FROM leads.auto_replies WHERE brand_id = $1', [brandId]);
      for (const rule of clean) {
        await client.query(
          `INSERT INTO leads.auto_replies (brand_id, channel, basis, template_id, whatsapp_template, whatsapp_language, enabled, updated_by, updated_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [brandId, rule.channel, rule.basis, rule.templateId, rule.whatsappTemplate, rule.whatsappLanguage, rule.enabled, company.userId, company.userName],
        );
      }
      const describe = (rows: { channel: string; basis: string; template_id?: string | null; whatsapp_template?: string | null; templateId?: string | null; whatsappTemplate?: string | null }[]) =>
        rows.map((row) => `${row.channel}/${row.basis}: ${row.template_id ?? row.templateId ?? row.whatsapp_template ?? row.whatsappTemplate}`).join('; ') || null;
      await this.audit.record(client, { action: 'update', record: { type: 'lead_auto_reply', id: brandId, label: 'Auto-replies' }, before: { rules: describe(before.rows) }, after: { rules: describe(clean) } });
    });
    return this.rules(company, brandId);
  }

  // ------------------------------------------------------------ the queue

  /** Answers every queued lead of the company that is due (the job; tests call it with their clock). */
  async runDue(tenantId: string, now = new Date(), only?: string): Promise<number> {
    const claimed = await this.database.inTenant(tenantId, async (client) =>
      (
        await client.query<{ id: string }>(
          `UPDATE pipeline.records SET auto_reply = jsonb_build_object('status', 'sending', 'at', $1::text)
            WHERE id IN (SELECT id FROM pipeline.records WHERE kind = 'lead' AND auto_reply IS NULL AND auto_reply_due_at <= $1 AND quality_review IS DISTINCT FROM 'pending' AND ($2::uuid IS NULL OR id = $2)
                          ORDER BY auto_reply_due_at LIMIT 20 FOR UPDATE SKIP LOCKED) RETURNING id`,
          [now.toISOString(), only ?? null],
        )
      ).rows,
    );
    for (const { id } of claimed) {
      let result: AutoReplyResult;
      try {
        result = await this.replyTo(tenantId, id, now);
      } catch (error) {
        const code = error instanceof ApiError ? error.code : 'auto_reply_error';
        result = { status: 'failed', channel: null, template: null, reasons: [], failure: code, messageId: null, at: now.toISOString() };
      }
      await this.database.inTenant(tenantId, async (client) => {
        await client.query('UPDATE pipeline.records SET auto_reply = $2 WHERE id = $1', [id, JSON.stringify(result)]);
        await this.pipeline.event(client, id, 'auto_reply', { status: result.status, channel: result.channel, ...(result.failure ? { failure: result.failure } : {}) }, null, now);
        await this.audit.record(client, {
          action: 'send',
          actor: SYSTEM,
          record: { type: 'pipeline_record', id, label: 'lead' },
          after: { autoReply: result.status, channel: result.channel, template: result.template, reasons: result.reasons.map((reason) => reason.code).join(', ') || null, failure: result.failure },
        });
      });
    }
    return claimed.length;
  }

  /** POST /v1/leads/:id/auto-reply: answer now (a queued lead) or again (one that failed or was blocked). */
  async sendNow(company: CompanyContext, id: string, now = new Date()) {
    if (!can(company, 'contacts:edit') || !can(company, 'sends:send')) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ brand_id: string; auto_reply: { status?: string } | null; consent_basis: string }>(`SELECT brand_id, auto_reply, consent_basis FROM pipeline.records WHERE id = $1 AND kind = 'lead' FOR UPDATE`, [id]);
      const row = rows[0];
      if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
      if (row.auto_reply?.status === 'sent' || row.auto_reply?.status === 'sending') throw new ApiError(409, 'lead_auto_reply_done');
      await client.query('UPDATE pipeline.records SET auto_reply = NULL, auto_reply_due_at = $2 WHERE id = $1', [id, now]);
    });
    await this.runDue(company.tenantId, now, id);
  }

  private async replyTo(tenantId: string, leadId: string, now: Date): Promise<AutoReplyResult> {
    const at = now.toISOString();
    const skipped = (code: string, channel: ReplyChannel | null = null): AutoReplyResult => ({ status: 'skipped', channel, template: null, reasons: [{ code }], failure: null, messageId: null, at });
    const prepared = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<LeadForReply>(
        `SELECT r.id, r.tenant_id, r.brand_id, b.name AS brand_name, r.contact_id, r.consent_basis, r.channel, c.email, c.phone, c.whatsapp, c.first_name, c.last_name, c.display_name, c.company_name, c.city, c.language
           FROM pipeline.records r JOIN tenant.brands b ON b.id = r.brand_id LEFT JOIN contacts.contacts c ON c.id = r.contact_id AND c.status = 'active' AND c.erased_at IS NULL WHERE r.id = $1`,
        [leadId],
      );
      const lead = rows[0];
      if (!lead?.contact_id) return { skip: 'lead_no_contact' as const };
      if (lead.consent_basis === 'none') return { skip: 'lead_no_basis' as const };
      const channel: ReplyChannel | null = lead.channel ?? (lead.email ? 'email' : lead.whatsapp ? 'whatsapp' : lead.phone ? 'sms' : null);
      if (!channel) return { skip: 'lead_no_channel' as const };
      const bases: Basis[] = lead.consent_basis === 'consent' ? ['consent', 'service_reply_only'] : ['service_reply_only'];
      const found = await client.query<RuleRow>(`SELECT * FROM leads.auto_replies WHERE brand_id = $1 AND channel = $2 AND enabled AND basis = ANY($3::text[])`, [lead.brand_id, channel, bases]);
      const rule = bases.map((basis) => found.rows.find((row) => row.basis === basis)).find(Boolean);
      if (!rule) return { skip: 'lead_no_template' as const, channel };
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      return { lead, channel, rule, country };
    });
    if (!('rule' in prepared) || !prepared.rule) return skipped(('skip' in prepared && prepared.skip) || 'lead_no_template', 'channel' in prepared ? (prepared.channel ?? null) : null);
    const { lead, channel, rule, country } = prepared as { lead: LeadForReply; channel: ReplyChannel; rule: RuleRow; country: string };
    const result = channel === 'email' ? await this.email(tenantId, lead, rule, now) : await this.message(tenantId, lead, channel, rule, country, now);
    if (result.status === 'sent') {
      await this.database.inTenant(tenantId, (client) =>
        this.events.record(client, { contactId: lead.contact_id!, type: 'message_sent', channel, occurredAt: now, source: 'lead_auto_reply', summary: { template: result.template ?? '' } }),
      );
    }
    return result;
  }

  private values(lead: LeadForReply): Partial<Record<VariableName, string>> {
    return { first_name: lead.first_name ?? lead.display_name?.split(' ')[0] ?? '', last_name: lead.last_name ?? '', name: lead.display_name ?? '', company: lead.company_name ?? '', city: lead.city ?? '', brand_name: lead.brand_name };
  }

  private async email(tenantId: string, lead: LeadForReply, rule: RuleRow, now: Date): Promise<AutoReplyResult> {
    const at = now.toISOString();
    const setup = await this.database.inTenant(tenantId, async (client) => {
      const item = (
        await client.query<{ name: string; category: Category; language: 'en' | 'ar' | 'hi'; version: number }>(
          `SELECT i.name, i.category, i.language, (SELECT max(v.version) FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved') AS version FROM content.items i WHERE i.id = $1`,
          [rule.template_id],
        )
      ).rows[0];
      const domain = (await client.query<{ domain: string }>(`SELECT domain FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [lead.brand_id])).rows[0]?.domain ?? null;
      return { item, domain, config: await this.channels.configRow(client, lead.brand_id) };
    });
    const { item, domain, config } = setup;
    if (!item?.version || item.category === 'promotional') return { status: 'blocked', channel: 'email', template: item?.name ?? null, reasons: [{ code: 'lead_auto_reply_not_allowed' }], failure: null, messageId: null, at };
    if (!domain || !config) return { status: 'blocked', channel: 'email', template: item.name, reasons: [{ code: 'email_no_domain' }], failure: null, messageId: null, at };
    const from = `hello@${domain}`;
    const decision = await this.gate.check(tenantId, { brandId: lead.brand_id, from, recipients: [{ email: lead.email!, contactId: lead.contact_id }], category: item.category, hasUnsubscribeLink: false }, 'en', now);
    const verdict = decision.recipients[0];
    if (!decision.allowed || !verdict?.allowed) {
      return { status: 'blocked', channel: 'email', template: item.name, reasons: [...decision.reasons, ...(verdict?.reasons ?? [])].map((reason) => ({ code: reason.code, ...(reason.message ? { message: reason.message } : {}) })), failure: null, messageId: null, at };
    }
    // M20 fix round 1: the Send Governor's place is released unless the email went out.
    const admitted = verdict.governorRef ?? null;
    let sent = false;
    try {
      const kit = await this.sends.renderKit(tenantId, { brand_id: lead.brand_id, template_id: rule.template_id!, template_version: item.version, language: item.language, created_by: rule.updated_by });
      const links = { unsubscribe: '', preferences: '' };
      const rendered = renderFor(kit, { ...valuesFor(kit, lead, {}, links), ...this.values(lead) }, links);
      const answer = await this.sends.deliver(config, {
        from: { email: from, name: lead.brand_name },
        to: { email: lead.email!, name: lead.display_name ?? '' },
        subject: rendered.subject.slice(0, 300),
        html: rendered.html,
        text: rendered.text,
        metadata: { whin_lead_auto_reply: lead.id },
      });
      sent = !answer.failure;
      return { status: answer.failure ? 'failed' : 'sent', channel: 'email', template: item.name, reasons: [], failure: answer.failure, messageId: answer.messageId, at };
    } finally {
      if (!sent) await this.gate.release(tenantId, admitted);
    }
  }

  private async message(tenantId: string, lead: LeadForReply, channel: 'whatsapp' | 'sms', rule: RuleRow, country: string, now: Date): Promise<AutoReplyResult> {
    const at = now.toISOString();
    const values = this.values(lead);
    const request = await this.database.inTenant(tenantId, async (client) => {
      if (channel === 'whatsapp') {
        const stored = await this.templates.forSend(client, lead.brand_id, rule.whatsapp_template!, rule.whatsapp_language!);
        if (!stored || stored.status !== 'approved') return { refused: 'conversation_template_not_approved', label: rule.whatsapp_template };
        const version = await client.query<{ body: { body?: string } }>(
          `SELECT v.body FROM messaging.whatsapp_template_submissions s JOIN content.item_versions v ON v.item_id = s.item_id AND v.version = s.version WHERE s.brand_id = $1 AND s.meta_name = $2 AND s.language = $3 AND s.status = 'approved' LIMIT 1`,
          [lead.brand_id, rule.whatsapp_template, rule.whatsapp_language],
        );
        const ordered = [...(stored.mapping.body ?? [])].sort((a, b) => a.position - b.position);
        const parameters = ordered.map((item) => values[item.variable as VariableName] ?? '');
        if (parameters.some((value) => !value.trim())) return { refused: 'conversation_template_values_missing', label: stored.name };
        return {
          label: stored.name,
          category: (stored.whatsappCategory ?? 'utility') as Category,
          text: renderText(version.rows[0]?.body.body ?? '', values),
          language: stored.language ?? rule.whatsapp_language,
          template: { ...stored, parameters },
          dltTemplateId: null,
        };
      }
      const item = (
        await client.query<{ name: string; category: 'promotional' | 'transactional' | 'service'; dlt_template_id: string | null; dlt_template_text: string | null; body: { body?: string } }>(
          `SELECT i.name, i.category, i.dlt_template_id, i.dlt_template_text, v.body FROM content.items i JOIN content.item_versions v ON v.item_id = i.id AND v.status = 'approved'
            WHERE i.id = $1 ORDER BY v.version DESC LIMIT 1`,
          [rule.template_id],
        )
      ).rows[0];
      if (!item) return { refused: 'conversation_template_not_approved', label: null };
      const category: Category = item.category === 'service' ? replyCategory('sms', this.packs.get(country)) : item.category;
      return {
        label: item.name,
        category,
        text: renderText(item.body.body ?? '', values),
        language: lead.language,
        template: { id: rule.template_id, status: 'approved' as const, dltTemplateId: item.dlt_template_id, dltText: item.dlt_template_text, category: item.category, parameters: [] as string[] },
        dltTemplateId: item.dlt_template_id,
      };
    });
    if ('refused' in request) return { status: 'blocked', channel, template: request.label ?? null, reasons: [{ code: request.refused! }], failure: null, messageId: null, at };
    const sent = await this.sender.send(
      tenantId,
      { brandId: lead.brand_id, channel, category: request.category, kind: 'reply', contactId: lead.contact_id, phone: null, text: request.text, language: request.language, template: request.template, dltTemplateId: request.dltTemplateId, campaignId: null },
      null,
      'en',
      now,
    );
    return {
      status: sent.status === 'sent' ? 'sent' : sent.status === 'blocked' ? 'blocked' : 'failed',
      channel,
      template: request.label,
      reasons: sent.compliance.reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome, message: reason.message })),
      failure: sent.failure,
      messageId: sent.messageId,
      at,
    };
  }
}
