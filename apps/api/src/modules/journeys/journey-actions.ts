// M09-03: what each journey step does. Every message goes through the existing send paths and so
// through the Compliance guard: email through the sending gate (M06), WhatsApp and SMS through
// MessagingSendService (M07-09), push through the guard and the push service (M07-07). A blocked
// send is logged on the enrolment and the contact moves on (never retried); only provider-side
// failures are retried (the engine's back-off). A message outside the promotional window waits for
// its next opening: it is checked before its message row is claimed, so it is neither recorded as
// sent nor counted by the frequency cap until it really goes (M09 fix round 1, MF-1). Changes to
// contacts, lists and leads run inside the engine's transaction, with an audit entry each (the
// system, naming the journey). "Test with a contact" (JourneysService.test) uses the same set-up and
// checks as the sends below (previewSend, waitEnd), so the two cannot drift apart (MF-2).
import { LiveSendingService } from '../channels/live-sending.service.js';
import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ComplianceGuardService, storedResult } from '../compliance/compliance-guard.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { renderText, type VariableName } from '../content/template-rules.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { Category, Channel } from '../country-packs/pack-types.js';
import { pinnedRequest } from '../email/delivery.js';
import { ChannelsService } from '../email/channels.service.js';
import { renderFor, valuesFor } from '../email/send-render.js';
import { SendingGateService } from '../email/sending-gate.service.js';
import { SendsService } from '../email/sends.service.js';
import { buildEmail, MAILER, type Mailer } from '../identity/mailer.js';
import type { CompanyContext } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { SecretBox } from '../integrations/secret-box.js';
import { checkAddress } from '../integrations/url-policy.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { ScoringService } from '../leads/scoring.service.js';
import { windowMove } from '../messaging/broadcast-rules.js';
import { replyCategory } from '../messaging/conversation-rules.js';
import { MessagingSendService, type SendRequest } from '../messaging/messaging-send.service.js';
import { PipelineService } from '../messaging/pipeline.service.js';
import { WhatsAppTemplatesService } from '../messaging/whatsapp-templates.service.js';
import { PreferencesService } from '../privacy/preferences.service.js';
import { webPushRequest } from '../push/push-crypto.js';
import { PUSH_DELIVERY, type PushDelivery, type PushOutcome } from '../push/push-delivery.js';
import { pushPayload } from '../push/push-rules.js';
import { PushSettingsService } from '../push/push-settings.service.js';
import { type Language, messageIn, isErrorCode } from '../../errors/messages.js';
import { ALL_GUARD_MESSAGES, type GuardCode, guardMessage } from '../compliance/guard-messages.js';
import { type Definition, evaluate, type JourneyNode, nextNode, nodeOf, waitUntil } from './journey-definition.js';
import { loadFacts } from './journey-facts.js';

/** The journey a step belongs to (all a send's set-up and checks need; also "Test with a contact"). */
export type PlanContext = {
  tenantId: string;
  journey: { id: string; name: string; brand_id: string; brand_name: string; created_by: string | null };
  definition: Definition;
  company: { timeZone: string; country: string };
};

/** The journey, enrolment and step a step runs for. */
export type StepContext = PlanContext & {
  enrolment: { id: string; contact_id: string; entered_at: Date; version: number };
  step: { id: string; node_id: string; attempts: number };
  node: JourneyNode;
};

/** What a send step would do for a contact at a time ("Test with a contact"), as the real send decides it. */
export type SendPreview = {
  result: 'would_send' | 'would_send_with_warning' | 'would_be_blocked' | 'would_be_skipped' | 'template_missing';
  /** When it would go: later than asked when the promotional window is closed then. */
  at: Date;
  movedToWindow: boolean;
  /** Counts against the frequency cap (a marketing message). */
  marketing: boolean;
  reasons: { code: string; outcome: string; message: string }[];
};

/** M20 fix round 1: the Send Governor's reference of a journey step's message (stable: a retry reuses it). */
const journeyRef = (ctx: StepContext, channel: 'email' | 'push' | 'message'): string => `journey-${channel}:${ctx.step.id}`;

/** A reason's sentence in a language: the guard's words, else the error text, else the code. */
export function reasonText(code: string, params: Record<string, string | number>, language: Language): string {
  const bare = code.replace(/^compliance:/, '');
  if (Object.hasOwn(ALL_GUARD_MESSAGES, bare)) return guardMessage(bare as GuardCode, params, language);
  if (isErrorCode(bare)) return messageIn(bare, language);
  return bare;
}

export type StepResult = {
  status: 'done' | 'blocked' | 'skipped' | 'failed';
  outcome: string;
  detail?: Record<string, unknown>;
  /** A branch's side. */
  branch?: 'yes' | 'no';
  /** When the next step is due (a wait); default now. */
  nextDueAt?: Date;
  /** The enrolment ends here (an exit step). */
  end?: 'exited';
  /** A provider-side failure: try again later (the engine's back-off), unless attempts ran out. */
  retry?: boolean;
  /** The promotional window is closed: the same step again at its next opening (not an attempt). */
  deferUntil?: Date;
};

const TRANSIENT = new Set(['provider_unreachable', 'provider_error', 'provider_throttled', 'provider_5xx', 'webhook_unreachable', 'webhook_5xx', 'crm_failed']);
/** Steps that call something outside the database (run outside the engine's transaction). */
export const EXTERNAL_TYPES = new Set(['send_email', 'send_whatsapp', 'send_sms', 'send_push', 'notify', 'crm', 'webhook', 'create_task', 'ad_audience', 'wait', 'branch']);

type ContactRow = {
  id: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  first_name: string | null;
  last_name: string | null;
  display_name: string;
  company_name: string | null;
  city: string | null;
  country: string | null;
  language: string;
  tags: string[];
  custom: Record<string, unknown>;
  owner_id: string | null;
  brand_ids: string[];
  status: string;
  erased_at: Date | null;
  merged_into: string | null;
};

const maskEmail = (email: string) => `${email.slice(0, 1)}***@${email.split('@')[1] ?? ''}`;
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

type MessageExtra = { providerMessageId?: string | null; messagingMessageId?: string | null; channel: string; audit: boolean; label: string; reasons?: unknown[] };

@Injectable()
export class JourneyActions {
  readonly box: SecretBox;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(PreferencesService) private readonly preferences: PreferencesService,
    @Inject(MessagingSendService) private readonly sender: MessagingSendService,
    @Inject(WhatsAppTemplatesService) private readonly templates: WhatsAppTemplatesService,
    @Inject(PushSettingsService) private readonly pushSettings: PushSettingsService,
    @Inject(PUSH_DELIVERY) private readonly pushDelivery: PushDelivery,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
    @Inject(ScoringService) private readonly scoring: ScoringService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {
    this.box = new SecretBox(config.integrationsKey);
  }

  // ------------------------------------------------------------ outside the transaction

  /** Steps that read or call out (sends, waits, branches, CRM, webhooks, notices, tasks). */
  async external(ctx: StepContext, now: Date): Promise<StepResult> {
    const contact = await this.contact(ctx.tenantId, ctx.enrolment.contact_id);
    if (!contact || contact.status !== 'active' || contact.erased_at || contact.merged_into) return { status: 'skipped', outcome: 'contact_not_active' };
    switch (ctx.node.type) {
      case 'wait':
        return this.wait(ctx, contact, now);
      case 'branch': {
        const facts = await this.database.inTenant(ctx.tenantId, (client) => loadFacts(client, contact.id, ctx.enrolment.entered_at, ctx.journey.brand_id));
        const condition = ctx.node.config.condition as Parameters<typeof evaluate>[0];
        const yes = evaluate(condition, facts);
        return { status: 'done', outcome: yes ? 'branch_yes' : 'branch_no', branch: yes ? 'yes' : 'no' };
      }
      case 'send_email':
        return this.sendEmail(ctx, contact, now);
      case 'send_whatsapp':
      case 'send_sms':
        return this.sendMessage(ctx, contact, now);
      case 'send_push':
        return this.sendPush(ctx, contact, now);
      case 'notify':
        return this.once(ctx, () => this.notify(ctx, contact));
      case 'crm':
        return this.toCrm(ctx, contact);
      case 'create_task':
        return this.once(ctx, () => this.createTask(ctx, contact, now));
      case 'ad_audience':
        return this.adAudience(ctx, contact, now);
      case 'webhook':
        return this.once(ctx, () => this.webhook(ctx, now));
      default:
        return { status: 'skipped', outcome: 'unknown_step' };
    }
  }

  // ------------------------------------------------------------ inside the transaction

  /** Changes to the contact, lists and leads, in the engine's transaction (with the step's result). */
  async internal(client: pg.PoolClient, ctx: StepContext, now: Date): Promise<StepResult> {
    const { rows } = await client.query<ContactRow>('SELECT * FROM contacts.contacts WHERE id = $1 FOR UPDATE', [ctx.enrolment.contact_id]);
    const contact = rows[0];
    if (!contact || contact.status !== 'active' || contact.erased_at || contact.merged_into) return { status: 'skipped', outcome: 'contact_not_active' };
    const record = { type: 'contact' as const, id: contact.id, label: contact.display_name };
    const by = { journey: ctx.journey.name, journeyId: ctx.journey.id, step: ctx.node.id };
    const config = ctx.node.config;
    switch (ctx.node.type) {
      case 'exit':
        return { status: 'done', outcome: 'exited', end: 'exited' };
      case 'update_field': {
        const field = config.field as string;
        const value = (config.value as string) || null;
        if (field.startsWith('custom.')) {
          const key = field.slice(7);
          const def = await client.query<{ type: string; options: string[] }>(`SELECT type, options FROM contacts.custom_fields WHERE key = $1 AND status = 'active'`, [key]);
          const type = def.rows[0]?.type;
          if (!type) return { status: 'skipped', outcome: 'field_not_found' };
          if (value && ((type === 'number' && !/^-?\d{1,15}(\.\d{1,6})?$/.test(value)) || (type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) || (type === 'select' && !def.rows[0]!.options.includes(value)))) {
            return { status: 'failed', outcome: 'field_value_invalid' };
          }
          const before = contact.custom[key] ?? null;
          if (String(before ?? '') === String(value ?? '')) return { status: 'done', outcome: 'unchanged' };
          await client.query(`UPDATE contacts.contacts SET custom = CASE WHEN $2::text IS NULL THEN custom - $1 ELSE jsonb_set(custom, ARRAY[$1], to_jsonb($2::text)) END, updated_at = now() WHERE id = $3`, [key, value, contact.id]);
          await this.audit.record(client, { action: 'update', actor: SYSTEM, record, before: { [field]: before as string | null, ...by }, after: { [field]: value } });
          return { status: 'done', outcome: 'field_updated', detail: { field } };
        }
        const column = field as 'city' | 'company_name' | 'language';
        const before = contact[column];
        if ((before ?? '') === (value ?? '')) return { status: 'done', outcome: 'unchanged' };
        if (column === 'language' && !value) return { status: 'failed', outcome: 'field_value_invalid' };
        await client.query(`UPDATE contacts.contacts SET ${column} = $2, updated_at = now() WHERE id = $1`, [contact.id, value]);
        await this.audit.record(client, { action: 'update', actor: SYSTEM, record, before: { [field]: before, ...by }, after: { [field]: value } });
        return { status: 'done', outcome: 'field_updated', detail: { field } };
      }
      case 'tag': {
        const add = (config.add as string[]).filter((tag) => !contact.tags.some((have) => have.toLowerCase() === tag.toLowerCase()));
        const remove = (config.remove as string[]).filter((tag) => contact.tags.some((have) => have.toLowerCase() === tag.toLowerCase()));
        if (!add.length && !remove.length) return { status: 'done', outcome: 'unchanged' };
        const lowered = remove.map((tag) => tag.toLowerCase());
        const tags = [...contact.tags.filter((tag) => !lowered.includes(tag.toLowerCase())), ...add].slice(0, 50);
        await client.query('UPDATE contacts.contacts SET tags = $2, updated_at = now() WHERE id = $1', [contact.id, tags]);
        await this.audit.record(client, { action: 'update', actor: SYSTEM, record, before: { tags: contact.tags.join(', ') || null, ...by }, after: { tags: tags.join(', ') || null } });
        // "Change score" (WD-96): a fit rule on the tag moves the score; scored again now.
        if (config.rescore !== false) await this.scoring.scoreContact(client, ctx.tenantId, contact.id, now, 'activity');
        return { status: 'done', outcome: 'tags_changed', detail: { added: add, removed: remove } };
      }
      case 'list': {
        const list = await client.query<{ id: string; name: string; brand_id: string | null }>(`SELECT id, name, brand_id FROM segments.segments WHERE id = $1 AND kind = 'list' AND status = 'active'`, [config.listId]);
        const found = list.rows[0];
        if (!found || (found.brand_id && found.brand_id !== ctx.journey.brand_id)) return { status: 'skipped', outcome: 'list_not_found' };
        const changed =
          config.action === 'remove'
            ? await client.query('DELETE FROM segments.list_members WHERE list_id = $1 AND contact_id = $2', [found.id, contact.id])
            : await client.query('INSERT INTO segments.list_members (list_id, contact_id, added_by) VALUES ($1, $2, NULL) ON CONFLICT DO NOTHING', [found.id, contact.id]);
        if (!changed.rowCount) return { status: 'done', outcome: 'unchanged' };
        await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'contact_list', id: found.id, label: found.name }, after: { [config.action === 'remove' ? 'removed' : 'added']: contact.display_name, ...by } });
        return { status: 'done', outcome: config.action === 'remove' ? 'list_removed' : 'list_added' };
      }
      case 'lead_stage': {
        const lead = await this.openLead(client, contact.id, ctx.journey.brand_id);
        if (!lead) return { status: 'skipped', outcome: 'no_open_lead' };
        // WD-68: once handed to WHIN-CRM the CRM owns the sales status.
        if (lead.system === 'crm' || lead.crm_status) return { status: 'skipped', outcome: 'lead_crm_owned' };
        if (lead.status === config.status) return { status: 'done', outcome: 'unchanged' };
        await client.query('UPDATE pipeline.records SET status = $2, updated_at = now() WHERE id = $1', [lead.id, config.status]);
        await client.query('INSERT INTO pipeline.lead_events (lead_id, type, data, actor_name, occurred_at) VALUES ($1, $2, $3, $4, $5)', [lead.id, 'journey', JSON.stringify({ status: config.status, journey: ctx.journey.name }), `Journey: ${ctx.journey.name}`.slice(0, 200), now]);
        await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'pipeline_record', id: lead.id, label: 'lead' }, before: { status: lead.status, ...by }, after: { status: config.status as string } });
        return { status: 'done', outcome: 'lead_status_changed', detail: { status: config.status } };
      }
      case 'assign_owner': {
        const member = await client.query<{ id: string; name: string }>('SELECT u.id, u.name FROM identity.users u JOIN identity.memberships m ON m.user_id = u.id WHERE u.id = $1', [config.userId]);
        const person = member.rows[0];
        if (!person) return { status: 'skipped', outcome: 'member_not_found' };
        const lead = await this.openLead(client, contact.id, ctx.journey.brand_id);
        if (contact.owner_id === person.id && (!lead || lead.owner_id === person.id)) return { status: 'done', outcome: 'unchanged' };
        await client.query('UPDATE contacts.contacts SET owner_id = $2, updated_at = now() WHERE id = $1', [contact.id, person.id]);
        if (lead && lead.system !== 'crm') await client.query('UPDATE pipeline.records SET owner_id = $2, owner_name = $3, assigned_at = $4, updated_at = now() WHERE id = $1', [lead.id, person.id, person.name, now]);
        await this.audit.record(client, { action: 'assign', actor: SYSTEM, record, before: { ownerId: contact.owner_id, ...by }, after: { owner: person.name, leadId: lead?.id ?? null } });
        return { status: 'done', outcome: 'owner_assigned', detail: { owner: person.name } };
      }
      default:
        return { status: 'skipped', outcome: 'unknown_step' };
    }
  }

  private async openLead(client: pg.PoolClient, contactId: string, brandId: string) {
    const { rows } = await client.query<{ id: string; status: string; system: string; crm_status: string | null; owner_id: string | null }>(
      `SELECT id, status, system, crm_status, owner_id FROM pipeline.records WHERE contact_id = $1 AND brand_id = $2 AND kind = 'lead' AND status NOT IN ('won', 'lost', 'rejected') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [contactId, brandId],
    );
    return rows[0] ?? null;
  }

  // ------------------------------------------------------------ waits

  /**
   * When a wait ends; with "quiet hours" on, a wait followed by a send of a promotional kind ends
   * no earlier than the guard's next opening for this contact (country pack window, per contact).
   */
  private async wait(ctx: StepContext, contact: ContactRow, now: Date): Promise<StepResult> {
    const { until, moved } = await this.waitEnd(ctx, ctx.node, contact.id, now);
    // The wait step itself waits (so the journey shows who is waiting where): due again at `until`.
    return { status: 'done', outcome: moved ? 'wait_moved_to_window' : 'waiting', deferUntil: until, detail: { until: until.toISOString(), moved } };
  }

  /**
   * When a wait step that starts at `from` ends, for this contact: the engine's wait and "Test with
   * a contact" both use this (the quiet-hours move included).
   */
  async waitEnd(plan: PlanContext, node: JourneyNode, contactId: string, from: Date): Promise<{ until: Date; moved: boolean }> {
    let until = waitUntil(node.config, from, plan.company.timeZone);
    let moved = false;
    if (node.config.quietHours !== false) {
      const next = nextNode(plan.definition, node.id);
      const send = next ? nodeOf(plan.definition, next) : null;
      const kind = send ? await this.sendPlan(plan, send) : null;
      if (kind && kind.channel !== 'email') {
        const result = await this.guard.check(plan.tenantId, { channel: kind.channel, category: kind.category, stage: 'schedule', scheduledAt: until.toISOString() }, { contactId }, 'en', from);
        const move = windowMove(result);
        if (move.next && move.next.getTime() > until.getTime()) {
          until = move.next;
          moved = true;
        }
      }
    }
    return { until, moved };
  }

  /** A send step's channel and category (for the wait before it), as the send itself works them out. */
  private async sendPlan(plan: PlanContext, node: JourneyNode): Promise<{ channel: Channel; category: Category } | null> {
    if (node.type === 'send_push') return { channel: 'push', category: node.config.category as Category };
    if (node.type === 'send_email') return { channel: 'email', category: 'promotional' };
    if (node.type === 'send_whatsapp') {
      const stored = await this.database.inTenant(plan.tenantId, (client) => this.templates.forSend(client, plan.journey.brand_id, node.config.template as string, node.config.language as string));
      return stored ? { channel: 'whatsapp', category: (stored.whatsappCategory ?? 'utility') as Category } : null;
    }
    if (node.type === 'send_sms') {
      const item = await this.database.inTenant(plan.tenantId, async (client) => (await client.query<{ category: Category }>('SELECT category FROM content.items WHERE id = $1 AND brand_id = $2', [node.config.templateId, plan.journey.brand_id])).rows[0]);
      return item ? { channel: 'sms', category: this.smsCategory(item.category, plan.company.country) } : null;
    }
    return null;
  }

  /** An SMS template's category as it is sent: a service SMS goes as the pack's reply category. */
  private smsCategory(category: Category, country: string): Category {
    return category === 'service' ? replyCategory('sms', this.packs.get(country)) : category;
  }

  // ------------------------------------------------------------ sends

  /** Marketing messages counted by the frequency cap for this contact (every journey): sending, sent or interrupted (it may have gone). */
  private async capUsed(client: pg.PoolClient, contactId: string, now: Date): Promise<{ used: number; cap: number; days: number }> {
    const settings = await client.query<{ cap_messages: number; cap_days: number }>('SELECT cap_messages, cap_days FROM journeys.settings');
    const cap = settings.rows[0] ?? { cap_messages: 3, cap_days: 7 };
    const used = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM journeys.messages WHERE contact_id = $1 AND marketing AND status IN ('sending', 'sent', 'interrupted') AND coalesce(sent_at, created_at) > $2`,
      [contactId, new Date(now.getTime() - cap.cap_days * 86_400_000)],
    );
    return { used: used.rows[0]!.count, cap: cap.cap_messages, days: cap.cap_days };
  }

  /**
   * The message row for this step, made before anything is sent: a step whose message is already
   * "sending", "sent" or "interrupted" never sends again (WD-93); a "failed" or "waiting" row (a
   * passing failure, the window was closed) is used again. Also the frequency cap across journeys
   * (WD-95): over it, the message is blocked. Checked under a per-contact lock so two journeys
   * cannot both take the last place.
   */
  private async claimMessage(ctx: StepContext, channel: 'email' | 'whatsapp' | 'sms' | 'push', category: string, marketing: boolean, template: string | null, now: Date): Promise<{ id: string } | { stop: StepResult }> {
    return this.database.inTenant(ctx.tenantId, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`journey-cap:${ctx.enrolment.contact_id}`]);
      const existing = await client.query<{ id: string; status: string }>('SELECT id, status FROM journeys.messages WHERE step_id = $1', [ctx.step.id]);
      const row = existing.rows[0];
      if (row && row.status !== 'failed' && row.status !== 'waiting') return { stop: { status: row.status === 'sent' ? 'done' : 'failed', outcome: row.status === 'sent' ? 'already_sent' : 'interrupted' } as StepResult };
      if (marketing) {
        const cap = await this.capUsed(client, ctx.enrolment.contact_id, now);
        if (cap.used >= cap.cap) {
          await this.writeMessage(client, ctx, row?.id ?? null, { channel, category, marketing, template, status: 'blocked', reasons: [{ code: 'frequency_cap' }] });
          return { stop: { status: 'blocked', outcome: 'frequency_cap', detail: { cap: cap.cap, days: cap.days } } };
        }
      }
      return { id: await this.writeMessage(client, ctx, row?.id ?? null, { channel, category, marketing, template, status: 'sending', reasons: [] }) };
    });
  }

  private async writeMessage(client: pg.PoolClient, ctx: StepContext, id: string | null, input: { channel: string; category: string; marketing: boolean; template: string | null; status: string; reasons: unknown[] }): Promise<string> {
    if (id) {
      await client.query('UPDATE journeys.messages SET status = $2, reasons = $3, updated_at = now() WHERE id = $1', [id, input.status, JSON.stringify(input.reasons)]);
      return id;
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO journeys.messages (journey_id, enrolment_id, step_id, contact_id, channel, category, marketing, status, template, reasons) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [ctx.journey.id, ctx.enrolment.id, ctx.step.id, ctx.enrolment.contact_id, input.channel, input.category, input.marketing, input.status, input.template?.slice(0, 200) ?? null, JSON.stringify(input.reasons)],
    );
    return rows[0]!.id;
  }

  /**
   * The send's outcome on its message row, the timeline (when sent) and, for email and push, the
   * audit log. A deferral comes first: the row is "waiting" (not sent, not counted by the cap) and
   * is used again when the step runs at the window's opening.
   */
  private async finishMessage(ctx: StepContext, messageId: string, result: StepResult, extra: MessageExtra, now: Date): Promise<StepResult> {
    const status = result.deferUntil ? 'waiting' : result.status === 'done' ? 'sent' : result.status === 'blocked' ? 'blocked' : result.status === 'skipped' ? 'skipped' : 'failed';
    await this.database.inTenant(ctx.tenantId, async (client) => {
      await client.query(
        `UPDATE journeys.messages SET status = $2, provider_message_id = $3, messaging_message_id = $4, reasons = $5, sent_at = CASE WHEN $2 = 'sent' THEN $6::timestamptz END, updated_at = now() WHERE id = $1`,
        [messageId, status, extra.providerMessageId ?? null, extra.messagingMessageId ?? null, JSON.stringify(extra.reasons ?? []), now],
      );
      if (status === 'sent' && (extra.channel === 'email' || extra.channel === 'push')) {
        await this.events.record(client, { contactId: ctx.enrolment.contact_id, type: 'message_sent', channel: extra.channel, occurredAt: now, source: 'journey', summary: { journey: ctx.journey.name.slice(0, 120), template: extra.label.slice(0, 120) } });
      }
      if (extra.audit && status !== 'waiting') {
        await this.audit.record(client, {
          action: 'send',
          actor: SYSTEM,
          record: { type: 'journey', id: ctx.journey.id, label: ctx.journey.name },
          after: { channel: extra.channel, step: ctx.node.id, enrolment: ctx.enrolment.id, contactId: ctx.enrolment.contact_id, template: extra.label, result: status, reasons: (extra.reasons as { code: string }[] | undefined)?.map((reason) => reason.code).join(', ') || null },
        });
      }
    });
    return result;
  }

  // ---- email: one set-up and one gate check for the send and for "Test with a contact"

  /** The email step's approved template, the brand's sending domain and set-up. */
  private async emailSetup(plan: PlanContext, node: JourneyNode) {
    return this.database.inTenant(plan.tenantId, async (client) => {
      const item = (
        await client.query<{ name: string; category: Category; language: 'en' | 'ar' | 'hi'; version: number | null }>(
          `SELECT i.name, i.category, i.language, (SELECT max(v.version) FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved') AS version
             FROM content.items i WHERE i.id = $1 AND i.brand_id = $2 AND i.channel = 'email' AND i.archived_at IS NULL`,
          [node.config.templateId, plan.journey.brand_id],
        )
      ).rows[0];
      const domain = (await client.query<{ domain: string }>(`SELECT domain FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [plan.journey.brand_id])).rows[0]?.domain ?? null;
      return { item, domain, config: await this.channels.configRow(client, plan.journey.brand_id) };
    });
  }

  /**
   * The sending gate's verdict for one contact: the brand's from-address, the unsubscribe link every
   * journey email carries, the template's category, at `at`. Blocks and warnings as codes with outcomes.
   */
  private async emailGate(plan: PlanContext, contact: ContactRow, from: string, category: Category, at: Date, language: Language, stage: 'send' | 'check', ref: string | null = null) {
    // M20 fix round 1: "Test with a contact" only looks (stage check: nothing counted by the Send Governor);
    // the send is admitted under the step's own reference, so a retry of the step reuses its place.
    const decision = await this.gate.check(plan.tenantId, { brandId: plan.journey.brand_id, from, recipients: [{ email: contact.email!, contactId: contact.id, ref }], category, hasUnsubscribeLink: true, scheduledAt: at.toISOString(), stage }, language, at);
    const verdict = decision.recipients[0];
    const blocks = [...decision.reasons, ...(verdict?.reasons ?? [])].map((reason) => ({ code: reason.code, outcome: 'block' }));
    const warnings = verdict?.compliance?.reasons.filter((reason) => reason.outcome === 'warn').map((reason) => ({ code: reason.code, outcome: 'warn', params: reason.params })) ?? [];
    return { allowed: Boolean(decision.allowed && verdict?.allowed), governorRef: verdict?.governorRef ?? null, blocks, warnings, params: Object.fromEntries((verdict?.compliance?.reasons ?? []).map((reason) => [reason.code, reason.params])) as Record<string, Record<string, string | number>> };
  }

  private async sendEmail(ctx: StepContext, contact: ContactRow, now: Date): Promise<StepResult> {
    if (!contact.email) return { status: 'skipped', outcome: 'no_address' };
    const { item, domain, config } = await this.emailSetup(ctx, ctx.node);
    if (!item?.version) return { status: 'blocked', outcome: 'journey_template_not_approved' };
    const marketing = item.category === 'promotional';
    const claim = await this.claimMessage(ctx, 'email', item.category, marketing, item.name, now);
    if ('stop' in claim) return claim.stop;
    const done = (result: StepResult, extra: Partial<MessageExtra> = {}) => this.finishMessage(ctx, claim.id, result, { channel: 'email', audit: true, label: item.name, ...extra }, now);
    if (!domain || !config) return done({ status: 'blocked', outcome: 'email_no_domain' }, { reasons: [{ code: 'email_no_domain' }] });
    const from = `hello@${domain}`;
    const gate = await this.emailGate(ctx, contact, from, item.category, now, 'en', 'send', journeyRef(ctx, 'email'));
    if (!gate.allowed) {
      const reasons = gate.blocks.map((reason) => ({ code: reason.code }));
      return done({ status: 'blocked', outcome: reasons[0]?.code ?? 'blocked', detail: { reasons: reasons.map((reason) => reason.code) } }, { reasons });
    }
    // M20 fix round 1: not sent after all (any outcome but "sent", or an error): the Governor's place is given back.
    let sent = false;
    try {
      return await this.deliverEmail(ctx, claim.id, contact, item, from, config, gate.warnings, done).then((result) => {
        sent = result.status === 'done' && result.outcome === 'sent';
        return result;
      });
    } finally {
      if (!sent) await this.gate.release(ctx.tenantId, gate.governorRef);
    }
  }

  private async deliverEmail(
    ctx: StepContext,
    claimId: string,
    contact: ContactRow,
    item: { name: string; category: Category; language: 'en' | 'ar' | 'hi'; version: number | null },
    from: string,
    config: NonNullable<Awaited<ReturnType<JourneyActions['emailSetup']>>['config']>,
    warnings: { code: string }[],
    done: (result: StepResult, extra?: Partial<MessageExtra>) => Promise<StepResult>,
  ): Promise<StepResult> {
    let headers: Awaited<ReturnType<PreferencesService['headersFor']>>;
    try {
      headers = await this.preferences.headersFor(ctx.tenantId, contact.id, ctx.journey.brand_id);
    } catch {
      return done({ status: 'blocked', outcome: 'contact_not_in_brand' }, { reasons: [{ code: 'contact_not_in_brand' }] });
    }
    const links = { unsubscribe: headers['List-Unsubscribe'].replace(/^<|>$/g, ''), preferences: headers.preferencesUrl };
    const kit = await this.sends.renderKit(ctx.tenantId, { brand_id: ctx.journey.brand_id, template_id: ctx.node.config.templateId as string, template_version: item.version!, language: item.language, created_by: ctx.journey.created_by });
    // CW-7: a contact without a first name is greeted by the first word of their name, as on WhatsApp and SMS.
    const rendered = renderFor(kit, valuesFor(kit, { ...contact, first_name: this.firstName(contact) }, {}, links), links);
    const answer = await this.sends.deliver(config, {
      from: { email: from, name: ctx.journey.brand_name },
      to: { email: contact.email!, name: contact.display_name },
      subject: rendered.subject.slice(0, 300),
      html: rendered.html,
      text: rendered.text,
      headers: { 'List-Unsubscribe': headers['List-Unsubscribe'], 'List-Unsubscribe-Post': headers['List-Unsubscribe-Post'] },
      metadata: { whin_journey_message_id: claimId },
    });
    if (answer.failure) return done({ status: 'failed', outcome: answer.failure, retry: TRANSIENT.has(answer.failure) }, { reasons: [{ code: answer.failure }] });
    return done({ status: 'done', outcome: 'sent', detail: { to: maskEmail(contact.email!), template: item.name } }, { providerMessageId: answer.messageId, reasons: warnings.map((reason) => ({ code: reason.code })) });
  }

  private firstName(contact: ContactRow): string {
    return contact.first_name?.trim() || contact.display_name.trim().split(/\s+/)[0] || '';
  }

  private values(contact: ContactRow, brandName: string): Partial<Record<VariableName, string>> {
    return { first_name: this.firstName(contact), last_name: contact.last_name ?? '', name: contact.display_name, company: contact.company_name ?? '', city: contact.city ?? '', brand_name: brandName };
  }

  // ---- WhatsApp and SMS: one request for the send and for "Test with a contact"

  /** The WhatsApp / SMS message the step sends to this contact: the stored template, its values, the DLT ids and text. */
  private async messageRequest(plan: PlanContext, node: JourneyNode, contact: ContactRow): Promise<{ refused: string } | { request: SendRequest; label: string; marketing: boolean }> {
    const channel = node.type === 'send_whatsapp' ? 'whatsapp' : 'sms';
    const offer = (node.config.offer ?? {}) as Record<string, string>;
    const values: Partial<Record<VariableName, string>> = { offer_code: offer.offer_code ?? '', offer_end_date: offer.offer_end_date ?? '', store_link: offer.store_link ?? '', ...this.values(contact, plan.journey.brand_name) };
    const prepared = await this.database.inTenant(plan.tenantId, async (client) => {
      if (channel === 'whatsapp') {
        const stored = await this.templates.forSend(client, plan.journey.brand_id, node.config.template as string, node.config.language as string);
        if (!stored || stored.status !== 'approved') return { refused: 'conversation_template_not_approved' };
        const version = await client.query<{ body: { body?: string } }>(
          `SELECT v.body FROM messaging.whatsapp_template_submissions s JOIN content.item_versions v ON v.item_id = s.item_id AND v.version = s.version WHERE s.brand_id = $1 AND s.meta_name = $2 AND s.language = $3 AND s.status = 'approved' LIMIT 1`,
          [plan.journey.brand_id, stored.name, stored.language],
        );
        const ordered = [...(stored.mapping.body ?? [])].sort((a, b) => a.position - b.position);
        const parameters = ordered.map((part) => values[part.variable as VariableName] ?? '');
        if (parameters.some((value) => !value.trim())) return { refused: 'conversation_template_values_missing' };
        const category = (stored.whatsappCategory ?? 'utility') as Category;
        return { label: stored.name, category, marketing: category === 'marketing', text: renderText(version.rows[0]?.body.body ?? '', values), language: stored.language ?? null, template: { ...stored, parameters }, dltTemplateId: null as string | null };
      }
      const item = (
        await client.query<{ name: string; category: 'promotional' | 'transactional' | 'service'; dlt_template_id: string | null; dlt_template_text: string | null; body: { body?: string } }>(
          `SELECT i.name, i.category, i.dlt_template_id, i.dlt_template_text, v.body FROM content.items i JOIN content.item_versions v ON v.item_id = i.id AND v.status = 'approved'
            WHERE i.id = $1 AND i.brand_id = $2 AND i.channel = 'sms' AND i.archived_at IS NULL ORDER BY v.version DESC LIMIT 1`,
          [node.config.templateId, plan.journey.brand_id],
        )
      ).rows[0];
      if (!item) return { refused: 'journey_template_not_approved' };
      return {
        label: item.name,
        category: this.smsCategory(item.category, plan.company.country),
        marketing: item.category === 'promotional',
        text: renderText(item.body.body ?? '', values),
        language: contact.language,
        template: { id: node.config.templateId as string, status: 'approved' as const, dltTemplateId: item.dlt_template_id, dltText: item.dlt_template_text, category: item.category, parameters: [] as string[] },
        dltTemplateId: item.dlt_template_id,
      };
    });
    if ('refused' in prepared) return { refused: prepared.refused! };
    const request: SendRequest = { brandId: plan.journey.brand_id, channel, category: prepared.category, kind: 'campaign', contactId: contact.id, phone: null, text: prepared.text, language: prepared.language, template: prepared.template, dltTemplateId: prepared.dltTemplateId, campaignId: null, deferOutsideWindow: true };
    return { request, label: prepared.label, marketing: prepared.marketing };
  }

  private async sendMessage(ctx: StepContext, contact: ContactRow, now: Date): Promise<StepResult> {
    const channel = ctx.node.type === 'send_whatsapp' ? 'whatsapp' : 'sms';
    if (!(channel === 'whatsapp' ? (contact.whatsapp ?? contact.phone) : contact.phone)) return { status: 'skipped', outcome: 'no_address' };
    const prepared = await this.messageRequest(ctx, ctx.node, contact);
    if ('refused' in prepared) return { status: 'blocked', outcome: prepared.refused, detail: { reasons: [prepared.refused] } };
    // MF-1: the window first. While it is closed nothing is claimed: no message row, nothing counted
    // by the frequency cap; the step waits for the opening and runs again then.
    const before = await this.sender.check(ctx.tenantId, prepared.request, 'en', now);
    if (before.deferUntil) return { status: 'done', outcome: 'outside_window', deferUntil: before.deferUntil, detail: { nextAllowedAt: before.deferUntil.toISOString() } };
    const claim = await this.claimMessage(ctx, channel, prepared.request.category, prepared.marketing, prepared.label, now);
    if ('stop' in claim) return claim.stop;
    // M20 fix round 1: the step's own Send Governor reference (the sender gives it back when not sent; a retry reuses it).
    const sent = await this.sender.send(ctx.tenantId, { ...prepared.request, governorRef: journeyRef(ctx, 'message') }, null, 'en', now);
    const reasons = sent.compliance.reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome }));
    const finish = (result: StepResult) => this.finishMessage(ctx, claim.id, result, { channel, audit: false, label: prepared.label, providerMessageId: sent.providerMessageId, messagingMessageId: sent.messageId || null, reasons }, now);
    // The window closed between the check and the send (its edge): the row waits, it is used again at the opening.
    if (sent.status === 'deferred' && sent.nextAllowedAt) return finish({ status: 'done', outcome: 'outside_window', deferUntil: new Date(sent.nextAllowedAt), detail: { nextAllowedAt: sent.nextAllowedAt } });
    if (sent.status === 'blocked') return finish({ status: 'blocked', outcome: reasons.find((reason) => reason.outcome === 'block')?.code ?? 'blocked', detail: { reasons: reasons.filter((reason) => reason.outcome === 'block').map((reason) => reason.code) } });
    if (sent.status === 'failed') return finish({ status: 'failed', outcome: sent.failure ?? 'failed', retry: TRANSIENT.has(sent.failure ?? '') });
    return finish({ status: 'done', outcome: 'sent', detail: { template: prepared.label } });
  }

  // ---- "Test with a contact"

  /**
   * What a send step would do for this contact at `at`, worked out by the same set-up and checks as
   * the real send (sendEmail, sendMessage, sendPush): the email's from-address and unsubscribe link,
   * the stored WhatsApp template and its values, the SMS DLT ids and text, a closed promotional
   * window moving the message to its opening. Nothing is sent, recorded or claimed.
   * `capUsedBefore`: marketing messages this test path already sends before this one.
   */
  async previewSend(plan: PlanContext, node: JourneyNode, contactId: string, at: Date, language: Language, capUsedBefore = 0): Promise<SendPreview> {
    const out = (result: SendPreview['result'], reasons: { code: string; outcome: string; params?: Record<string, string | number> }[] = [], extra: Partial<SendPreview> = {}): SendPreview => ({
      result,
      at,
      movedToWindow: false,
      marketing: false,
      reasons: reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome, message: reasonText(reason.code, reason.params ?? {}, language) })),
      ...extra,
    });
    const contact = await this.contact(plan.tenantId, contactId);
    if (!contact || contact.status !== 'active' || contact.erased_at || contact.merged_into) return out('would_be_skipped', [{ code: 'contact_not_active', outcome: 'block' }]);
    const overCap = async (marketing: boolean, when: Date) => {
      if (!marketing) return null;
      const cap = await this.database.inTenant(plan.tenantId, (client) => this.capUsed(client, contactId, when));
      return cap.used + capUsedBefore >= cap.cap ? { code: 'frequency_cap', outcome: 'block', params: { cap: cap.cap, days: cap.days } } : null;
    };
    const verdict = (blocks: { code: string; outcome: string }[], warnings: { code: string; outcome: string }[]) => (blocks.length ? 'would_be_blocked' : warnings.length ? 'would_send_with_warning' : 'would_send');
    if (node.type === 'send_email') {
      if (!contact.email) return out('would_be_skipped', [{ code: 'no_address', outcome: 'block' }]);
      const { item, domain, config } = await this.emailSetup(plan, node);
      if (!item) return out('template_missing');
      if (!item.version) return out('would_be_blocked', [{ code: 'journey_template_not_approved', outcome: 'block' }]);
      const marketing = item.category === 'promotional';
      const cap = await overCap(marketing, at);
      if (cap) return out('would_be_blocked', [cap], { marketing });
      if (!domain || !config) return out('would_be_blocked', [{ code: 'email_no_domain', outcome: 'block' }], { marketing });
      const gate = await this.emailGate(plan, contact, `hello@${domain}`, item.category, at, language, 'check');
      const blocks = gate.blocks.map((reason) => ({ ...reason, params: gate.params[reason.code.replace(/^compliance:/, '')] ?? {} }));
      return out(verdict(blocks, gate.warnings), [...blocks, ...gate.warnings], { marketing });
    }
    if (node.type === 'send_whatsapp' || node.type === 'send_sms') {
      if (!(node.type === 'send_whatsapp' ? (contact.whatsapp ?? contact.phone) : contact.phone)) return out('would_be_skipped', [{ code: 'no_address', outcome: 'block' }]);
      const prepared = await this.messageRequest(plan, node, contact);
      if ('refused' in prepared) return prepared.refused === 'conversation_template_not_approved' || prepared.refused === 'journey_template_not_approved' ? out('template_missing', [{ code: prepared.refused, outcome: 'block' }]) : out('would_be_blocked', [{ code: prepared.refused, outcome: 'block' }]);
      let when = at;
      let checked = await this.sender.check(plan.tenantId, prepared.request, language, when);
      const moved = Boolean(checked.deferUntil);
      if (checked.deferUntil) {
        // As the engine does: the step waits for the opening and is checked again then.
        when = checked.deferUntil;
        checked = await this.sender.check(plan.tenantId, prepared.request, language, when);
      }
      const cap = await overCap(prepared.marketing, when);
      const extra = { at: when, movedToWindow: moved, marketing: prepared.marketing };
      if (cap) return out('would_be_blocked', [cap], extra);
      const blocks = checked.compliance.decision === 'block' ? checked.compliance.reasons.filter((reason) => reason.outcome === 'block') : [];
      const warnings = checked.compliance.reasons.filter((reason) => reason.outcome === 'warn');
      return out(verdict(blocks, warnings), [...blocks, ...warnings], extra);
    }
    if (node.type === 'send_push') {
      const config = node.config as { title: string; body: string; url: string | null; category: Category };
      const subscriptions = await this.database.inTenant(plan.tenantId, async (client) => (await client.query(`SELECT 1 FROM push.subscriptions WHERE brand_id = $1 AND contact_id = $2 AND status = 'active' LIMIT 1`, [plan.journey.brand_id, contact.id])).rowCount);
      if (!subscriptions) return out('would_be_skipped', [{ code: 'no_push_subscription', outcome: 'block' }]);
      let when = at;
      let result = await this.guard.check(plan.tenantId, this.pushGuardInput(config, contact, when, 'check'), { contactId: contact.id }, language, when);
      const move = result.decision === 'block' ? windowMove(result) : null;
      if (move?.next && !move.blocked) {
        when = move.next;
        result = await this.guard.check(plan.tenantId, this.pushGuardInput(config, contact, when, 'check'), { contactId: contact.id }, language, when);
      }
      const marketing = config.category === 'promotional';
      const extra = { at: when, movedToWindow: when !== at, marketing };
      const cap = await overCap(marketing, when);
      if (cap) return out('would_be_blocked', [cap], extra);
      const blocks = result.decision === 'block' ? result.reasons.filter((reason) => reason.outcome === 'block') : [];
      const warnings = result.reasons.filter((reason) => reason.outcome === 'warn');
      return out(verdict(blocks, warnings), [...blocks, ...warnings], extra);
    }
    return out('template_missing');
  }

  /** The guard's input for a push step (the send and the test). */
  private pushGuardInput(config: { title: string; body: string; category: Category }, contact: ContactRow, at: Date, stage: 'send' | 'check') {
    return { channel: 'push' as const, category: config.category, stage, scheduledAt: at.toISOString(), sender: {}, template: null, content: { text: `${config.title}\n${config.body}`, language: contact.language } };
  }

  private async sendPush(ctx: StepContext, contact: ContactRow, now: Date): Promise<StepResult> {
    const config = ctx.node.config as { title: string; body: string; url: string | null; category: Category };
    const setup = await this.database.inTenant(ctx.tenantId, async (client) => ({
      settings: await this.pushSettings.row(client, ctx.journey.brand_id),
      subscriptions: (
        await client.query<{ id: string; platform: 'web' | 'android' | 'ios'; endpoint: string; p256dh: string | null; auth: string | null }>(
          `SELECT id, platform, endpoint, p256dh, auth FROM push.subscriptions WHERE brand_id = $1 AND contact_id = $2 AND status = 'active' ORDER BY id LIMIT 5`,
          [ctx.journey.brand_id, contact.id],
        )
      ).rows,
    }));
    if (!setup.subscriptions.length) return { status: 'skipped', outcome: 'no_push_subscription' };
    const marketing = config.category === 'promotional';
    // M20 fix round 1: admitted under the step's own reference (a retry reuses its place); given back
    // on every outcome but "sent" (failed, live sending off, blocked by the journey's cap, an error).
    const result = await this.guard.check(ctx.tenantId, this.pushGuardInput(config, contact, now, 'send'), { contactId: contact.id, governorRef: journeyRef(ctx, 'push') }, 'en', now);
    const admitted = result.governor?.ref ?? null;
    if (result.decision === 'block') {
      const move = windowMove(result);
      if (move.next && !move.blocked) return { status: 'done', outcome: 'outside_window', deferUntil: move.next, detail: { nextAllowedAt: move.next.toISOString() } };
    }
    let sent = false;
    try {
      const step = await this.deliverPush(ctx, contact, config, setup, result, marketing, now);
      // A step already sent (or interrupted mid-send) keeps the place it was given.
      sent = step.status === 'done' || step.outcome === 'already_sent' || step.outcome === 'interrupted';
      return step;
    } finally {
      if (!sent) await this.gate.release(ctx.tenantId, admitted);
    }
  }

  private async deliverPush(
    ctx: StepContext,
    contact: ContactRow,
    config: { title: string; body: string; url: string | null; category: Category },
    setup: { settings: Awaited<ReturnType<PushSettingsService['row']>>; subscriptions: { id: string; platform: 'web' | 'android' | 'ios'; endpoint: string; p256dh: string | null; auth: string | null }[] },
    result: Awaited<ReturnType<ComplianceGuardService['check']>>,
    marketing: boolean,
    now: Date,
  ): Promise<StepResult> {
    const claim = await this.claimMessage(ctx, 'push', config.category, marketing, config.title, now);
    if ('stop' in claim) return claim.stop;
    const reasons = storedResult(result).reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome }));
    const finish = (step: StepResult, providerMessageId: string | null = null) => this.finishMessage(ctx, claim.id, step, { channel: 'push', audit: true, label: config.title, providerMessageId, reasons }, now);
    if (result.decision === 'block') return finish({ status: 'blocked', outcome: reasons.find((reason) => reason.outcome === 'block')?.code ?? 'blocked' });
    const message = { title: config.title, body: config.body, url: config.url, icon: null, tag: `journey-${ctx.journey.id}` };
    let outcome: PushOutcome = { ok: false, failure: 'provider_unreachable' };
    for (const subscription of setup.subscriptions) {
      const target = { platform: subscription.platform, endpoint: subscription.endpoint, p256dh: subscription.p256dh, auth: subscription.auth };
      if (!setup.settings || setup.settings.mode !== 'live') outcome = await this.pushDelivery.mock(target, message);
      else if (!(await this.live.allowed(ctx.tenantId))) outcome = { ok: false, failure: 'live_sending_off' };
      else if (subscription.platform !== 'web') outcome = { ok: false, failure: 'platform_not_built' };
      else if (!this.pushDelivery.liveAllowed()) outcome = { ok: false, failure: 'live_calls_off' };
      else {
        const vapid = this.pushSettings.vapidOf(setup.settings);
        outcome = vapid && subscription.p256dh && subscription.auth ? await this.pushDelivery.live(webPushRequest({ endpoint: subscription.endpoint, p256dh: subscription.p256dh, auth: subscription.auth }, pushPayload({ ...message, language: contact.language }), vapid, now)) : { ok: false, failure: 'provider_rejected' };
      }
      if (outcome.ok) break;
    }
    if (!outcome.ok) return finish({ status: 'failed', outcome: outcome.failure, retry: outcome.failure === 'provider_unreachable' });
    return finish({ status: 'done', outcome: 'sent' }, outcome.id);
  }

  // ------------------------------------------------------------ other actions

  /**
   * Notify, create task and webhook steps act once per step execution (CW-3): a row is written
   * before they act. Found "started" when the step runs again, the process stopped while acting
   * (the email or task may exist): closed as interrupted, never repeated. A passing failure marks
   * it "failed", so the engine's retry acts again; anything else marks it "done".
   */
  private async once(ctx: StepContext, act: () => Promise<StepResult>): Promise<StepResult> {
    const kind = ctx.node.type as 'notify' | 'create_task' | 'webhook';
    const start = await this.database.inTenant(ctx.tenantId, async (client) => {
      const made = await client.query(`INSERT INTO journeys.step_effects (step_id, kind, status) VALUES ($1, $2, 'started') ON CONFLICT (step_id) DO NOTHING`, [ctx.step.id, kind]);
      if (made.rowCount) return null;
      const row = (await client.query<{ status: string }>('SELECT status FROM journeys.step_effects WHERE step_id = $1 FOR UPDATE', [ctx.step.id])).rows[0];
      if (row?.status === 'failed') {
        await client.query(`UPDATE journeys.step_effects SET status = 'started', updated_at = now() WHERE step_id = $1`, [ctx.step.id]);
        return null;
      }
      return row?.status === 'done' ? ({ status: 'done', outcome: 'already_done' } as StepResult) : ({ status: 'failed', outcome: 'interrupted' } as StepResult);
    });
    if (start) return start;
    const end = (status: 'done' | 'failed', ref: string | null = null) =>
      this.database.inTenant(ctx.tenantId, (client) => client.query('UPDATE journeys.step_effects SET status = $2, ref = $3, updated_at = now() WHERE step_id = $1', [ctx.step.id, status, ref?.slice(0, 200) ?? null]));
    let result: StepResult;
    try {
      result = await act();
    } catch (error) {
      await end('failed');
      throw error;
    }
    await end(result.retry ? 'failed' : 'done', typeof result.detail?.taskId === 'string' ? result.detail.taskId : null);
    return result;
  }

  private async notify(ctx: StepContext, contact: ContactRow): Promise<StepResult> {
    const member = await this.database.inTenant(ctx.tenantId, async (client) =>
      (await client.query<{ email: string; name: string; language: 'en' | 'ar' | 'hi' }>('SELECT u.email, u.name, u.preferred_language AS language FROM identity.users u JOIN identity.memberships m ON m.user_id = u.id WHERE u.id = $1', [ctx.node.config.userId])).rows[0],
    );
    if (!member) return { status: 'skipped', outcome: 'member_not_found' };
    const label = (ctx.node.config.label as string | undefined) ?? ctx.node.id;
    try {
      await this.mailer.send(
        buildEmail('journey_notify', member.email, member.language, { name: member.name, contact: contact.display_name, journey: ctx.journey.name, step: label, note: (ctx.node.config.note as string) ?? '' }, `${this.config.webOrigin}/audience/${contact.id}`),
      );
    } catch {
      return { status: 'failed', outcome: 'provider_unreachable', retry: true };
    }
    await this.database.inTenant(ctx.tenantId, (client) =>
      this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'journey', id: ctx.journey.id, label: ctx.journey.name }, after: { notified: member.name, step: ctx.node.id, contactId: contact.id } }),
    );
    return { status: 'done', outcome: 'notified', detail: { member: member.name } };
  }

  /** "Send to CRM": the contact is pushed to WHIN-CRM (mock or live link); without a CRM link the step is skipped (ADR-0002). */
  private async toCrm(ctx: StepContext, contact: ContactRow): Promise<StepResult> {
    const linked = await this.database.inTenant(ctx.tenantId, async (client) => (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`)).rows[0]?.status === 'connected');
    if (!linked) return { status: 'skipped', outcome: 'crm_not_linked' };
    let crmId: string;
    try {
      const link = await this.integrations.crm(ctx.tenantId);
      crmId = (await link.upsertContact({ marketingContactId: contact.id, firstName: contact.first_name ?? contact.display_name, lastName: contact.last_name ?? '', email: contact.email, phone: contact.phone, companyId: null, country: contact.country ?? '' })).id;
    } catch {
      return { status: 'failed', outcome: 'crm_failed', retry: true };
    }
    await this.database.inTenant(ctx.tenantId, async (client) => {
      await client.query(`UPDATE contacts.contacts SET crm_status = 'synced', crm_id = $2, crm_synced_at = now() WHERE id = $1`, [contact.id, crmId]);
      await this.events.record(client, { contactId: contact.id, type: 'crm_synced', source: 'crm', summary: { direction: 'push' } });
      await this.audit.record(client, { action: 'sync', actor: SYSTEM, record: { type: 'contact', id: contact.id, label: contact.display_name }, after: { crm: 'pushed', crmId, journey: ctx.journey.name } });
    });
    return { status: 'done', outcome: 'crm_synced' };
  }

  /** A task on the built-in pipeline, or in WHIN-CRM when linked (the conversation pipeline's own path). */
  private async createTask(ctx: StepContext, contact: ContactRow, now: Date): Promise<StepResult> {
    const config = ctx.node.config as { title: string; dueInDays: number; ownerId: string | null };
    const owner = config.ownerId
      ? await this.database.inTenant(ctx.tenantId, async (client) => (await client.query<{ id: string; name: string; email: string }>('SELECT u.id, u.name, u.email FROM identity.users u JOIN identity.memberships m ON m.user_id = u.id WHERE u.id = $1', [config.ownerId])).rows[0] ?? null)
      : null;
    const actor: CompanyContext = { tenantId: ctx.tenantId, role: 'owner', userId: ctx.journey.created_by ?? '00000000-0000-0000-0000-000000000000', userName: `Journey: ${ctx.journey.name}`.slice(0, 200), permissions: [], brandIds: null };
    try {
      const task = await this.pipeline.create(actor, {
        kind: 'task',
        brandId: ctx.journey.brand_id,
        contactId: contact.id,
        conversationId: null,
        title: config.title.replace(/\{name\}/g, contact.display_name).slice(0, 200),
        note: `Journey: ${ctx.journey.name}`.slice(0, 2000),
        owner: owner ? { id: owner.id, name: owner.name, email: owner.email } : null,
        dueOn: new Date(now.getTime() + config.dueInDays * 86_400_000).toISOString().slice(0, 10),
      });
      return { status: 'done', outcome: 'task_created', detail: { taskId: task.id, system: task.system } };
    } catch {
      return { status: 'failed', outcome: 'crm_failed', retry: true };
    }
  }

  /**
   * "Add to an ad audience" (mock, WD-98): only with the contact's "profiling" (personalised ads)
   * consent; the email (trimmed, lower case) and phone (E.164 digits, no "+") are kept as SHA-256
   * hashes only, as the platforms take them. Removing needs no consent. No platform is called.
   * Withdrawing profiling consent later takes the contact out of every audience (a database trigger).
   */
  private async adAudience(ctx: StepContext, contact: ContactRow, now: Date): Promise<StepResult> {
    const config = ctx.node.config as { platform: string; audience: string; action: 'add' | 'remove' };
    return this.database.inTenant(ctx.tenantId, async (client) => {
      if (config.action === 'add') {
        const consent = await client.query<{ status: string }>(`SELECT status FROM contacts.consent_current WHERE contact_id = $1 AND purpose = 'profiling'`, [contact.id]);
        if (consent.rows[0]?.status !== 'given') return { status: 'blocked', outcome: 'ad_audience_no_consent' } as StepResult;
        if (!contact.email && !contact.phone) return { status: 'skipped', outcome: 'no_address' } as StepResult;
      }
      const emailHash = contact.email ? sha256(contact.email.trim().toLowerCase()) : null;
      // CW-9: the platforms take the number as digits only (E.164 without the "+").
      const digits = contact.phone?.replace(/\D/g, '') ?? '';
      const phoneHash = digits ? sha256(digits) : null;
      await client.query(
        `INSERT INTO journeys.ad_audience_members (platform, audience, contact_id, email_sha256, phone_sha256, status, journey_id, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (tenant_id, platform, audience, contact_id) DO UPDATE SET status = EXCLUDED.status, email_sha256 = EXCLUDED.email_sha256, phone_sha256 = EXCLUDED.phone_sha256, journey_id = EXCLUDED.journey_id, updated_at = EXCLUDED.updated_at`,
        [config.platform, config.audience, contact.id, config.action === 'add' ? emailHash : null, config.action === 'add' ? phoneHash : null, config.action === 'add' ? 'added' : 'removed', ctx.journey.id, now],
      );
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'contact', id: contact.id, label: contact.display_name }, after: { adAudience: `${config.platform}: ${config.audience}`, change: config.action, journey: ctx.journey.name, mock: true } });
      return { status: 'done', outcome: config.action === 'add' ? 'audience_added' : 'audience_removed', detail: { platform: config.platform, mock: true } } as StepResult;
    });
  }

  /**
   * "Call a webhook" (WD-99): only to a host on the company's allow-list; the body names ids only
   * (no personal data) and is signed with the company's journey webhook secret (Whinora-Signature,
   * HMAC-SHA256 as our own webhooks). Live calls only with JOURNEY_WEBHOOKS_LIVE=on (never in
   * tests); otherwise the call is captured, not sent.
   */
  private async webhook(ctx: StepContext, now: Date): Promise<StepResult> {
    const url = new URL(ctx.node.config.url as string);
    const host = url.port ? `${url.hostname.toLowerCase()}:${url.port}` : url.hostname.toLowerCase();
    const settings = await this.database.inTenant(ctx.tenantId, async (client) => (await client.query<{ webhook_hosts: string[]; webhook_secret_sealed: string | null }>('SELECT webhook_hosts, webhook_secret_sealed FROM journeys.settings')).rows[0]);
    const eventId = `jw_${ctx.step.id}`;
    const log = (status: string, httpStatus: number | null) =>
      this.database.inTenant(ctx.tenantId, (client) =>
        client.query('INSERT INTO journeys.webhook_calls (journey_id, step_id, host, path, status, http_status, event_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [ctx.journey.id, ctx.step.id, host.slice(0, 260), url.pathname.slice(0, 500), status, httpStatus, eventId]),
      );
    if (!settings?.webhook_hosts.includes(host)) {
      await log('refused', null);
      return { status: 'blocked', outcome: 'journey_webhook_not_allowed' };
    }
    if (!settings.webhook_secret_sealed) {
      // Never an unsigned call: an admin makes the signing secret in journey settings first.
      await log('refused', null);
      return { status: 'blocked', outcome: 'webhook_secret_missing' };
    }
    const body = JSON.stringify({ id: eventId, type: 'journey.step', createdAt: now.toISOString(), data: { journeyId: ctx.journey.id, enrolmentId: ctx.enrolment.id, stepId: ctx.node.id, contactId: ctx.enrolment.contact_id } });
    const secret = this.box.open(settings.webhook_secret_sealed, `${ctx.tenantId}/journey-webhook`);
    const headers = { 'content-type': 'application/json', 'whinora-signature': signWebhookBody([secret], body, now), 'idempotency-key': eventId };
    if (process.env.JOURNEY_WEBHOOKS_LIVE !== 'on' || this.config.nodeEnv === 'test' || process.env.VITEST) {
      await log('captured', null);
      return { status: 'done', outcome: 'webhook_captured', detail: { host, live: false } };
    }
    try {
      const target = await checkAddress(`${url.origin}${url.pathname}`, { production: this.config.nodeEnv === 'production', allowPrivateHosts: this.config.integrationsAllowPrivateHosts });
      const answer = await pinnedRequest(target, 'POST', url.pathname, headers, body, 10_000);
      await log(answer.ok ? 'sent' : 'failed', answer.status ?? null);
      if (answer.ok) return { status: 'done', outcome: 'webhook_sent', detail: { host, status: answer.status } };
      return { status: 'failed', outcome: (answer.status ?? 0) >= 500 || answer.status === 429 ? 'webhook_5xx' : 'webhook_refused', retry: (answer.status ?? 0) >= 500 || answer.status === 429 };
    } catch {
      await log('failed', null);
      return { status: 'failed', outcome: 'webhook_unreachable', retry: true };
    }
  }

  // ------------------------------------------------------------ helpers

  private async contact(tenantId: string, contactId: string): Promise<ContactRow | null> {
    return this.database.inTenant(tenantId, async (client) => (await client.query<ContactRow>('SELECT * FROM contacts.contacts WHERE id = $1', [contactId])).rows[0] ?? null);
  }

  /** A fresh webhook signing secret (shown once). */
  newSecret(): string {
    return `jwhsec_${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
}
