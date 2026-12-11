// M16-01: survey invites. Each invite goes to one contact of the survey's brand, by email or
// WhatsApp, once per trigger key (a delivery, a quarter, a "send now" run), claimed before anything
// is sent so two runs never send it twice. WD-213: every survey invite is MARKETING — the contact
// needs the channel's consent, the email carries the unsubscribe link, the country's promotional
// window applies, and the Compliance guard and the sending gate decide (sandbox, domain,
// suppression). WD-214: a contact surveyed (any survey) within the survey's throttle days is
// skipped ("throttled"). Triggers: after a delivery (the "order_delivered" timeline event, after
// the survey's delay) and once a quarter (on or after the quarter's first company-local day).
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ChannelsService } from '../email/channels.service.js';
import { SendingGateService } from '../email/sending-gate.service.js';
import { SendsService } from '../email/sends.service.js';
import type { Category as SendCategory } from '../country-packs/pack-types.js';
import { MessagingSendService, type SendRequest } from '../messaging/messaging-send.service.js';
import { WhatsAppTemplatesService } from '../messaging/whatsapp-templates.service.js';
import { PreferencesService } from '../privacy/preferences.service.js';
import { SegmentsService } from '../segments/segments.service.js';
import { composeInvite, fillBrand, type Lang, newInviteToken, type Question, quarterOf, type Texts } from './survey-rules.js';

export const INVITE_DAYS = 30;
/** At most this many invites per survey per run (the rest go in the next run). */
export const RUN_BATCH = 500;

export type SurveyRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name: string;
  kind: 'nps' | 'csat' | 'custom';
  name: string;
  title: Texts;
  intro: Texts;
  thanks: Texts;
  questions: Question[];
  languages: Lang[];
  status: string;
  anonymous: boolean;
  public_key: string;
  link_enabled: boolean;
  channels: ('email' | 'whatsapp')[];
  whatsapp_template: string | null;
  trigger: 'manual' | 'after_delivery' | 'quarterly';
  delay_days: number;
  segment_id: string | null;
  throttle_days: number;
  detractor_task: boolean;
  task_due_days: number;
  promoter_referral: boolean;
  event_cursor: string;
  last_quarter: string | null;
  ai_themes: Record<string, unknown>;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
};

export const SURVEY_COLUMNS = `s.id, s.tenant_id, s.brand_id, b.name AS brand_name, s.kind, s.name, s.title, s.intro, s.thanks, s.questions, s.languages, s.status, s.anonymous, s.public_key,
  s.link_enabled, s.channels, s.whatsapp_template, s.trigger, s.delay_days, s.segment_id, s.throttle_days, s.detractor_task, s.task_due_days, s.promoter_referral,
  s.event_cursor::text, s.last_quarter, s.ai_themes, s.created_by, s.created_at, s.updated_at`;

export async function loadSurvey(client: pg.PoolClient, id: string, lock = false): Promise<SurveyRow | null> {
  return (await client.query<SurveyRow>(`SELECT ${SURVEY_COLUMNS} FROM surveys.surveys s JOIN tenant.brands b ON b.id = s.brand_id WHERE s.id = $1 ${lock ? 'FOR UPDATE OF s' : ''}`, [id])).rows[0] ?? null;
}

type ContactRow = { id: string; email: string | null; phone: string | null; whatsapp: string | null; first_name: string | null; display_name: string; language: Lang };
export type InviteOutcome = 'sent' | 'blocked' | 'failed' | 'throttled' | 'already';
export type RunCounts = { sent: number; blocked: number; failed: number; throttled: number; already: number };
const zero = (): RunCounts => ({ sent: 0, blocked: 0, failed: 0, throttled: 0, already: 0 });

@Injectable()
export class SurveySenderService {
  private readonly logger = new Logger('SurveySender');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(PreferencesService) private readonly preferences: PreferencesService,
    @Inject(MessagingSendService) private readonly messaging: MessagingSendService,
    @Inject(WhatsAppTemplatesService) private readonly templates: WhatsAppTemplatesService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
  ) {}

  surveyUrl(token: string): string {
    return `${this.config.webOrigin}/s/${token}`;
  }

  /** Invites one contact (each of the survey's channels the contact can get; the first that goes wins). Never throws. */
  async invite(survey: SurveyRow, contactId: string, key: string, now = new Date()): Promise<InviteOutcome> {
    let last: InviteOutcome = 'blocked';
    for (const channel of survey.channels) {
      last = await this.inviteBy(survey, contactId, channel, key, now);
      if (last === 'sent' || last === 'throttled' || last === 'already') return last;
    }
    return last;
  }

  private async inviteBy(survey: SurveyRow, contactId: string, channel: 'email' | 'whatsapp', key: string, now: Date): Promise<InviteOutcome> {
    let inviteId: string | null = null;
    try {
      const claimed = await this.database.inTenant(survey.tenant_id, async (client) => {
        const contact = (
          await client.query<ContactRow>(
            `SELECT id, email, phone, whatsapp, first_name, display_name, language FROM contacts.contacts
              WHERE id = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL AND $2::uuid = ANY(brand_ids)`,
            [contactId, survey.brand_id],
          )
        ).rows[0];
        if (!contact) return { skip: 'blocked' as const };
        if ((channel === 'email' && !contact.email) || (channel === 'whatsapp' && !(contact.whatsapp ?? contact.phone))) return { skip: 'blocked' as const };
        // WD-214: surveyed (any survey) within the throttle days: skipped.
        const recent = await client.query(
          `SELECT 1 FROM surveys.invites WHERE contact_id = $1 AND status IN ('sent', 'answered', 'pending') AND coalesce(sent_at, created_at) > $2::timestamptz - make_interval(days => $3) LIMIT 1`,
          [contactId, now, survey.throttle_days],
        );
        const language: Lang = survey.languages.includes(contact.language) ? contact.language : survey.languages[0]!;
        const { token, hash } = newInviteToken();
        const status = recent.rowCount ? 'throttled' : 'pending';
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO surveys.invites (survey_id, contact_id, channel, trigger_key, token_hash, status, language, reasons, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (tenant_id, survey_id, contact_id, trigger_key) DO NOTHING RETURNING id`,
          [survey.id, contactId, channel, `${key}`.slice(0, 120), status === 'pending' ? hash : null, status, language, status === 'throttled' ? JSON.stringify([{ code: 'survey_throttled' }]) : '[]', now],
        );
        if (!rows[0]) return { skip: 'already' as const };
        if (status === 'throttled') return { skip: 'throttled' as const };
        return { id: rows[0].id, token, contact, language };
      });
      if ('skip' in claimed) return claimed.skip!;
      inviteId = claimed.id;
      const link = this.surveyUrl(claimed.token);
      const result = channel === 'email' ? await this.sendEmail(survey, claimed.contact, claimed.language, link, now) : await this.sendWhatsApp(survey, claimed.contact, claimed.language, link, now);
      await this.finish(survey, inviteId, channel, result, now);
      return result.status;
    } catch (error) {
      this.logger.warn(`Survey invite failed: ${(error as Error).message.split('\n')[0]}`);
      if (inviteId) await this.finish(survey, inviteId, channel, { status: 'failed', reasons: [{ code: 'survey_invite_failed' }], messageId: null }, now).catch(() => {});
      return 'failed';
    }
  }

  /** A blocked or failed invite frees its key for the next channel (the row keeps what happened). */
  private async finish(survey: SurveyRow, inviteId: string, channel: string, result: { status: 'sent' | 'blocked' | 'failed'; reasons: { code: string; message?: string }[]; messageId: string | null }, now: Date) {
    await this.database.inTenant(survey.tenant_id, async (client) => {
      const sent = result.status === 'sent';
      await client.query(
        `UPDATE surveys.invites SET status = $2, reasons = $3, provider_message_id = $4, sent_at = CASE WHEN $5 THEN $6::timestamptz END,
                expires_at = CASE WHEN $5 THEN $6::timestamptz + make_interval(days => ${INVITE_DAYS}) END,
                token_hash = CASE WHEN $5 THEN token_hash END,
                trigger_key = CASE WHEN $5 THEN trigger_key ELSE left(trigger_key || ':' || $7 || ':' || left(id::text, 8), 120) END
          WHERE id = $1`,
        [inviteId, result.status, JSON.stringify(result.reasons), result.messageId?.slice(0, 300) ?? null, sent, now, channel],
      );
      await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'survey_invite', id: inviteId, label: survey.name }, after: { surveyId: survey.id, channel, status: result.status, reasons: result.reasons.map((reason) => reason.code).join(', ') || null } });
    });
  }

  private async sendEmail(survey: SurveyRow, contact: ContactRow, language: Lang, link: string, now: Date) {
    const setup = await this.database.inTenant(survey.tenant_id, async (client) => {
      const domain = (await client.query<{ domain: string }>(`SELECT domain FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [survey.brand_id])).rows[0]?.domain ?? null;
      return { domain, config: await this.channels.configRow(client, survey.brand_id) };
    });
    if (!setup.domain || !setup.config) return { status: 'blocked' as const, reasons: [{ code: 'email_no_domain' }], messageId: null };
    const from = `feedback@${setup.domain}`;
    const decision = await this.gate.check(survey.tenant_id, { brandId: survey.brand_id, from, recipients: [{ email: contact.email!, contactId: contact.id }], category: 'promotional', hasUnsubscribeLink: true }, language, now);
    const verdict = decision.recipients[0];
    if (!decision.allowed || !verdict?.allowed) {
      const reasons = [...decision.reasons, ...(verdict?.reasons ?? [])].map((reason) => ({ code: reason.code, ...(reason.message ? { message: reason.message } : {}) }));
      return { status: 'blocked' as const, reasons, messageId: null };
    }
    // M20 fix round 1: the Send Governor's place is released unless the email went out.
    const admitted = verdict.governorRef ?? null;
    let sent = false;
    try {
      const headers = await this.preferences.headersFor(survey.tenant_id, contact.id, survey.brand_id);
      const email = composeInvite(language, {
        brand: survey.brand_name,
        name: contact.first_name || contact.display_name.split(' ')[0] || '',
        title: survey.title,
        intro: survey.intro,
        first: survey.questions[0],
        link,
        unsubscribeUrl: headers['List-Unsubscribe'].replace(/^<|>$/g, ''),
      });
      const answer = await this.sends.deliver(setup.config, {
        headers: { 'List-Unsubscribe': headers['List-Unsubscribe'], 'List-Unsubscribe-Post': headers['List-Unsubscribe-Post'] },
        from: { email: from, name: survey.brand_name },
        to: { email: contact.email!, name: contact.display_name },
        subject: email.subject,
        html: email.html,
        text: email.text,
        metadata: { whin_survey: survey.id },
      });
      sent = !answer.failure;
      return answer.failure ? { status: 'failed' as const, reasons: [{ code: answer.failure }], messageId: null } : { status: 'sent' as const, reasons: [], messageId: answer.messageId };
    } finally {
      if (!sent) await this.gate.release(survey.tenant_id, admitted);
    }
  }

  /**
   * WhatsApp: the survey's approved template in the contact's language (WD-213: Meta's marketing
   * category only); the personal link is the template's {{store_link}} value.
   */
  private async sendWhatsApp(survey: SurveyRow, contact: ContactRow, language: Lang, link: string, now: Date) {
    if (!survey.whatsapp_template) return { status: 'blocked' as const, reasons: [{ code: 'survey_whatsapp_template_missing' }], messageId: null };
    const stored = await this.database.inTenant(survey.tenant_id, (client) => this.templates.forSend(client, survey.brand_id, survey.whatsapp_template!, language));
    if (!stored || stored.status !== 'approved') return { status: 'blocked' as const, reasons: [{ code: 'conversation_template_not_approved' }], messageId: null };
    if (stored.whatsappCategory !== 'marketing') return { status: 'blocked' as const, reasons: [{ code: 'survey_whatsapp_template_marketing_only' }], messageId: null };
    const values: Record<string, string> = { first_name: contact.first_name ?? contact.display_name.split(' ')[0] ?? '', name: contact.display_name, brand_name: survey.brand_name, store_link: link };
    const parameters = [...(stored.mapping.body ?? [])].sort((a, b) => a.position - b.position).map((part) => values[part.variable] ?? '');
    if (parameters.some((value) => !value.trim())) return { status: 'blocked' as const, reasons: [{ code: 'conversation_template_values_missing' }], messageId: null };
    const request: SendRequest = {
      brandId: survey.brand_id,
      channel: 'whatsapp',
      category: 'marketing' as SendCategory,
      kind: 'campaign',
      contactId: contact.id,
      phone: null,
      text: fillBrand(survey.title[language] ?? '', survey.brand_name),
      language: stored.language ?? language,
      template: { ...stored, parameters },
      dltTemplateId: null,
      campaignId: null,
    };
    const sent = await this.messaging.send(survey.tenant_id, request, null, language, now);
    const reasons = sent.compliance.reasons.filter((reason) => reason.outcome === 'block').map((reason) => ({ code: reason.code }));
    if (sent.status === 'sent') return { status: 'sent' as const, reasons: [], messageId: sent.providerMessageId };
    if (sent.status === 'failed') return { status: 'failed' as const, reasons: [{ code: sent.failure ?? 'failed' }], messageId: null };
    return { status: 'blocked' as const, reasons: reasons.length ? reasons : [{ code: 'blocked' }], messageId: null };
  }

  // ------------------------------------------------------------------ audiences and triggers

  /** The survey's audience: its segment's members, else every active contact of its brand. */
  private async audience(survey: SurveyRow, after: string | null, limit: number): Promise<string[]> {
    if (survey.segment_id) return this.segments.members(survey.tenant_id, survey.segment_id, { limit, ...(after ? { after } : {}) });
    return this.database.inTenant(survey.tenant_id, async (client) =>
      (
        await client.query<{ id: string }>(
          `SELECT id FROM contacts.contacts WHERE $1::uuid = ANY(brand_ids) AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL AND ($2::uuid IS NULL OR id > $2::uuid) ORDER BY id LIMIT $3`,
          [survey.brand_id, after, limit],
        )
      ).rows.map((row) => row.id),
    );
  }

  /** Sends to the whole audience under one key (at most RUN_BATCH × 20 contacts per run). */
  async sendToAudience(survey: SurveyRow, key: string, now = new Date()): Promise<RunCounts> {
    const counts = zero();
    let after: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const ids = await this.audience(survey, after, RUN_BATCH);
      for (const id of ids) counts[await this.invite(survey, id, key, now)] += 1;
      if (ids.length < RUN_BATCH) break;
      after = ids[ids.length - 1]!;
    }
    return counts;
  }

  /** The worker's run of one company: after-delivery and quarterly surveys. */
  async runCompany(tenantId: string, now = new Date(), brandIds: string[] | null = null): Promise<RunCounts> {
    const counts = zero();
    const surveys = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<{ id: string }>(`SELECT id FROM surveys.surveys WHERE status = 'active' AND trigger <> 'manual' AND ($1::uuid[] IS NULL OR brand_id = ANY($1::uuid[])) ORDER BY created_at`, [brandIds])).rows.map((row) => row.id),
    );
    for (const id of surveys) {
      const add = (more: RunCounts) => (Object.keys(counts) as (keyof RunCounts)[]).forEach((key) => (counts[key] += more[key]));
      const survey = await this.database.inTenant(tenantId, (client) => loadSurvey(client, id));
      if (!survey) continue;
      if (survey.trigger === 'after_delivery') add(await this.afterDelivery(survey, now));
      else if (survey.trigger === 'quarterly') add(await this.quarterly(survey, now));
    }
    return counts;
  }

  /** Deliveries recorded since the survey's place, older than its delay. */
  private async afterDelivery(survey: SurveyRow, now: Date): Promise<RunCounts> {
    const counts = zero();
    const due = await this.database.inTenant(survey.tenant_id, async (client) =>
      (
        await client.query<{ id: string; seq: string; contact_id: string }>(
          `SELECT e.id, e.seq::text, e.contact_id FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
            WHERE e.type = 'order_delivered' AND e.seq > $1::bigint AND $2::uuid = ANY(c.brand_ids) ORDER BY e.seq LIMIT $3`,
          [survey.event_cursor, survey.brand_id, RUN_BATCH],
        )
      ).rows,
    );
    // Deliveries newer than the survey itself never count from before it started (its cursor starts there).
    let cursor = survey.event_cursor;
    for (const event of due) {
      const at = await this.database.inTenant(survey.tenant_id, async (client) => (await client.query<{ occurred_at: Date }>('SELECT occurred_at FROM contacts.events WHERE id = $1', [event.id])).rows[0]!.occurred_at);
      if (at.getTime() + survey.delay_days * 86_400_000 > now.getTime()) break;
      counts[await this.invite(survey, event.contact_id, `delivery:${event.id}`, now)] += 1;
      cursor = event.seq;
    }
    if (cursor !== survey.event_cursor) await this.database.inTenant(survey.tenant_id, (client) => client.query('UPDATE surveys.surveys SET event_cursor = $2::bigint WHERE id = $1 AND event_cursor < $2::bigint', [survey.id, cursor]));
    return counts;
  }

  /** Once a quarter, on or after its first company-local day. */
  private async quarterly(survey: SurveyRow, now: Date): Promise<RunCounts> {
    const local = await this.database.inTenant(survey.tenant_id, async (client) => (await client.query<{ day: string }>(`SELECT to_char(($1::timestamptz AT TIME ZONE time_zone)::date, 'YYYY-MM-DD') AS day FROM tenant.companies WHERE id = $2`, [now, survey.tenant_id])).rows[0]!.day);
    const quarter = quarterOf(local);
    if (survey.last_quarter === quarter) return zero();
    // Claimed first: a second run at the same time finds the quarter taken.
    const claimed = await this.database.inTenant(survey.tenant_id, async (client) => (await client.query(`UPDATE surveys.surveys SET last_quarter = $2 WHERE id = $1 AND last_quarter IS DISTINCT FROM $2`, [survey.id, quarter])).rowCount);
    if (!claimed) return zero();
    return this.sendToAudience(survey, `quarter:${quarter}`, now);
  }
}
