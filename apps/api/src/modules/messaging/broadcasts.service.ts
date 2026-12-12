// M07-03 (WhatsApp broadcast and cost estimate), M07-05 (SMS India, DLT), M07-06 (SMS UAE, TDRA).
// A broadcast sends one approved template to a list or segment of a brand, now or at a time:
// - set-up: brand, channel, sender (WhatsApp number / SMS sender name or DLT header), the template
//   (WhatsApp: approved at Meta in its language; SMS: approved, India: with its registered DLT id
//   and wording), the offer values and the audience; from a campaign activity or standalone;
// - preview: the consent filter (channel consent), then the Compliance guard over everyone left
//   (DND / NCPR / DNCR, sender, template, opt-out, promotional window) with the exclusion breakdown;
//   people outside the promotional window are MOVED to its next opening, never dropped;
// - cost estimate: recipients × the price for each person's country and the category (WhatsApp:
//   Meta's synced rate card; SMS: the provider's rate per part × parts, GSM-7 / UCS-2), per currency,
//   compared with what is left of the campaign budget (over: refused, WD-51);
// - the dispatcher (broadcast-dispatcher.ts) sends each message through MessagingSendService (the
//   guard again, primary → failover), stores the result and posts the actual cost as campaign spend.
import { Inject, Injectable } from '@nestjs/common';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { csvCell } from '../../security/csv-cell.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ComplianceGuardService, type GuardContext, type GuardResult, type GuardSummary, summarise } from '../compliance/compliance-guard.service.js';
import { categoriesForTemplate, TEMPLATE_CATEGORY_VALUES, type TemplateCategory } from '../compliance/template-category.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { readLink } from '../content/email-blocks.js';
import { renderText, sampleValues, type TemplateBody, type VariableName } from '../content/template-rules.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { CATEGORIES_BY_CHANNEL, type Category, type LoadedPack } from '../country-packs/pack-types.js';
import { localOf, MAX_RECIPIENTS, validTimeZone, zonedInstant } from '../email/sends.service.js';
import { clickToken } from '../email/report-rules.js';
import { normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { budgetCheck, type CostLine, CurrencyTotals, optOutLine, remainingOf, smsParts, unitsToAmount, windowMove, withOptOut } from './broadcast-rules.js';
import { type ConfigRow, MessagingChannelsService } from './messaging-channels.service.js';
import { type ChannelSender, headerTypeFor, type SmsHeader, UAE_PROMO_PREFIX, UAE_SENDER_MAX } from './messaging-input.js';
import { maskPhone } from './messaging-send.service.js';
import type { MessagingChannel } from './providers/types.js';
import { RateCardService } from './rate-card.service.js';
import { OPT_OUT_PAYLOAD } from './whatsapp-template-rules.js';
import { ApprovalLimitsService } from '../identity/approval-limits.service.js';
import { SendApprovals } from '../inbox/send-approval.js';

export type BroadcastStatus = 'draft' | 'awaiting_approval' | 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
export type BroadcastRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  channel: MessagingChannel;
  campaign_id: string | null;
  activity_id: string | null;
  name: string;
  template_id: string;
  template_version: number;
  language: Language;
  category: Category;
  number_id: string | null;
  sender: string | null;
  segment_id: string;
  offer_values: Record<string, string>;
  status: BroadcastStatus;
  inbox_request_id: string | null;
  requested_at: Date | null;
  scheduled_at: Date | null;
  time_zone: string;
  send_now: boolean;
  estimate: Estimate | null;
  compliance_summary: GuardSummary | null;
  audience: Breakdown | null;
  started_at: Date | null;
  finished_at: Date | null;
  cancelled_at: Date | null;
  failure: string | null;
  sample: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

/** Who in the audience gets it, and why the others do not (exclusions are counted once, by their first blocking reason). */
export type Breakdown = {
  members: number;
  noConsent: number;
  notThisBrand: number;
  noNumber: number;
  dnd: number;
  sender: number;
  template: number;
  optOut: number;
  window: number;
  other: number;
  willSend: number;
  /** Of willSend: moved to the next opening of the promotional window. */
  moved: number;
};

export type Estimate = {
  lines: CostLine[];
  /** People with no known price for their country and category (not in the lines). */
  unpriced: number;
  recipients: number;
  /** SMS: parts in all; WhatsApp: messages. */
  parts: number;
  source: 'meta_rate_card' | 'provider_rate' | 'mixed' | 'none';
  rateCardSyncedAt: string | null;
};

export type Budget = ReturnType<typeof budgetCheck> & { currency: string; budget: string | null; campaign: { id: string; name: string } | null };

export type Context = {
  row: BroadcastRow;
  company: { country: string; currency: string; timeZone: string };
  pack: LoadedPack;
  brandName: string;
  body: TemplateBody;
  versionStatus: string | null;
  /** MF-1: the template's own category (promotional, transactional, service). */
  templateCategory: TemplateCategory | null;
  /** SMS: the item's DLT registration. */
  dlt: { templateId: string | null; text: string | null };
  /** WhatsApp: Meta's template in the language. */
  meta: { name: string; language: string; status: string; category: Category; hasOptOutButton: boolean; mapping: { body?: { position: number; variable: VariableName }[] } } | null;
  number: { id: string; phoneNumberId: string; displayPhone: string; limit: string; status: string } | null;
  sender: ChannelSender;
  header: SmsHeader | null;
  primary: ConfigRow | null;
};

export type ContactFacts = { id: string; phone: string | null; whatsapp: string | null; country: string | null; first_name: string | null; last_name: string | null; display_name: string | null; company_name: string | null; city: string | null; brand_ids: string[]; active: boolean };

const INPUT_FIELDS = ['activityId', 'brandId', 'channel', 'name', 'templateId', 'numberId', 'sender', 'category', 'segmentId', 'offer'];
const OFFER_KEYS = ['offer_code', 'offer_end_date', 'store_link'] as const;
/** A message waiting for a reply this long after it went is said to have been answered (WD-52). */
export const REPLY_HOURS = 72;
const ZERO_UUID = '00000000-0000-4000-8000-000000000000';

const EXCLUSION: Record<string, keyof Breakdown> = {
  recipient_address_missing: 'noNumber',
  consent_missing: 'noConsent',
  consent_withdrawn: 'noConsent',
  marketing_objection: 'noConsent',
  dnd_registered: 'dnd',
  dnd_status_unknown: 'dnd',
  sender_id_missing: 'sender',
  sender_prefix_missing: 'sender',
  sender_id_too_long: 'sender',
  registration_ids_missing: 'sender',
  local_entity_required: 'sender',
  template_not_approved: 'template',
  dlt_template_mismatch: 'template',
  dlt_text_mismatch: 'template',
  whatsapp_template_missing: 'template',
  whatsapp_category_mismatch: 'template',
  template_category_mismatch: 'template',
  whatsapp_opt_out_button_required: 'template',
  opt_out_text_missing: 'optOut',
  outside_promotional_window_no_next: 'window',
  outside_recipient_window_no_next: 'window',
};

@Injectable()
export class BroadcastsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
    @Inject(RateCardService) private readonly rateCard: RateCardService,
    @Inject(ApprovalLimitsService) private readonly limits: ApprovalLimitsService,
    @Inject(SendApprovals) private readonly approvals: SendApprovals,
  ) {}

  // ------------------------------------------------------------ reading

  private async companyInfo(client: pg.PoolClient) {
    const { rows } = await client.query<{ country: string; currency: string; time_zone: string }>(`SELECT country, currency, time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`);
    const row = rows[0]!;
    return { country: row.country, currency: row.currency, timeZone: row.time_zone };
  }

  /** The categories a channel's messages may have in the company's country (India SMS: the DLT ones). */
  categoriesFor(channel: MessagingChannel, country: string): Category[] {
    if (channel === 'whatsapp') return ['marketing', 'utility', 'authentication'];
    try {
      const own = this.packs.get(country).channels.sms?.categories as Category[] | undefined;
      if (own?.length) return own;
    } catch {
      // No pack: the defaults.
    }
    return [...CATEGORIES_BY_CHANNEL.sms];
  }

  /** GET /v1/messaging/broadcast-options?channel=&activityId= — everything the set-up page offers. */
  async options(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.companyInfo(client);
      const brands = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM tenant.brands WHERE status = 'active' AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY lower(name)`,
        [company.brandIds],
      );
      const ids = brands.rows.map((row) => row.id);
      const settings = await client.query<{ brand_id: string; channel: MessagingChannel; sender: ChannelSender }>('SELECT brand_id, channel, sender FROM messaging.channel_settings WHERE brand_id = ANY($1::uuid[])', [ids]);
      const configs = await client.query<{ brand_id: string; channel: MessagingChannel; role: string; status: string }>('SELECT brand_id, channel, role, status FROM messaging.provider_configs WHERE brand_id = ANY($1::uuid[])', [ids]);
      const numbers = await client.query<{ id: string; brand_id: string; display_phone: string; display_name: string; is_default: boolean; quality_rating: string; messaging_limit: string }>(
        `SELECT id, brand_id, display_phone, display_name, is_default, quality_rating, messaging_limit FROM messaging.whatsapp_numbers WHERE brand_id = ANY($1::uuid[]) AND status = 'connected' ORDER BY is_default DESC, display_phone`,
        [ids],
      );
      const templates = await client.query<{ id: string; name: string; brand_id: string; channel: MessagingChannel; language: Language; category: string; whatsapp_category: string | null; dlt_template_id: string | null; dlt_template_text: string | null; version: number; body: TemplateBody }>(
        `SELECT i.id, i.name, i.brand_id, i.channel, i.language, i.category, i.whatsapp_category, i.dlt_template_id, i.dlt_template_text, v.version, v.body
           FROM content.items i
           JOIN LATERAL (SELECT version, body FROM content.item_versions WHERE item_id = i.id AND status = 'approved' ORDER BY version DESC LIMIT 1) v ON true
          WHERE i.kind = 'template' AND i.channel IN ('whatsapp', 'sms') AND i.archived_at IS NULL AND i.brand_id = ANY($1::uuid[])
          ORDER BY lower(i.name)`,
        [ids],
      );
      const meta = await client.query<{ item_id: string; language: string; status: string; meta_name: string; category: string; meta_category: string | null }>(
        `SELECT item_id, language, status, meta_name, category, meta_category FROM messaging.whatsapp_template_submissions WHERE brand_id = ANY($1::uuid[])`,
        [ids],
      );
      const lists = await client.query<{ id: string; kind: string; name: string; brand_id: string | null; member_count: number }>(
        `SELECT id, kind, name, brand_id, member_count FROM segments.segments s WHERE status = 'active' AND ($1::uuid[] IS NULL OR s.brand_id = ANY($1::uuid[])) ORDER BY kind, lower(name)`,
        [company.brandIds],
      );
      let activity = null;
      if (typeof query.activityId === 'string' && query.activityId) activity = await this.activityInfo(client, company, query.activityId);
      return {
        country: info.country,
        currency: info.currency,
        timeZone: info.timeZone,
        categories: { whatsapp: this.categoriesFor('whatsapp', info.country), sms: this.categoriesFor('sms', info.country) },
        brands: brands.rows.map((brand) => {
          const sms = settings.rows.find((row) => row.brand_id === brand.id && row.channel === 'sms')?.sender ?? {};
          return {
            ...brand,
            whatsapp: {
              configured: configs.rows.some((row) => row.brand_id === brand.id && row.channel === 'whatsapp' && row.role === 'primary'),
              numbers: numbers.rows.filter((row) => row.brand_id === brand.id).map((row) => ({ id: row.id, displayPhone: row.display_phone, displayName: row.display_name, isDefault: row.is_default, quality: row.quality_rating, limit: row.messaging_limit })),
            },
            sms: {
              configured: configs.rows.some((row) => row.brand_id === brand.id && row.channel === 'sms' && row.role === 'primary'),
              senders: sendersOf(sms),
              dltEntityId: sms.dltEntityId ?? null,
              localEntity: sms.localEntity ? { status: sms.localEntity.status, entityName: sms.localEntity.entityName } : null,
            },
          };
        }),
        templates: templates.rows.map((row) => {
          const atMeta = meta.rows.find((item) => item.item_id === row.id && item.language.slice(0, 2) === row.language);
          return {
            id: row.id,
            name: row.name,
            brandId: row.brand_id,
            channel: row.channel,
            language: row.language,
            category: row.category,
            version: row.version,
            text: row.body.body,
            whatsappCategory: row.channel === 'whatsapp' ? (atMeta?.meta_category ?? atMeta?.category ?? row.whatsapp_category) : null,
            meta: atMeta ? { name: atMeta.meta_name, status: atMeta.status } : null,
            dltTemplateId: row.dlt_template_id,
            dltText: row.dlt_template_text,
          };
        }),
        audiences: lists.rows.map((row) => ({ id: row.id, kind: row.kind, name: row.name, brandId: row.brand_id, memberCount: row.member_count })),
        activity,
      };
    });
  }

  /** A campaign's WhatsApp / SMS activity the person may see. */
  private async activityInfo(client: pg.PoolClient, company: CompanyContext, activityId: string) {
    if (!isUuid(activityId)) throw ApiError.notFound();
    const { rows } = await client.query<{ id: string; name: string; type: string; status: string; campaign_id: string; campaign_name: string; campaign_status: string; brand_id: string | null; segment_ids: string[]; template_id: string | null }>(
      `SELECT a.id, a.name, a.type, a.status, c.id AS campaign_id, c.name AS campaign_name, c.status AS campaign_status, c.brand_id, c.segment_ids, u.item_id AS template_id
         FROM campaigns.activities a JOIN campaigns.campaigns c ON c.id = a.campaign_id
         LEFT JOIN content.template_usages u ON u.used_by_type = 'activity' AND u.used_by_id = a.id
        WHERE a.id = $1 AND a.removed_at IS NULL`,
      [activityId],
    );
    const row = rows[0];
    if (!row || (company.brandIds !== null && (row.brand_id === null || !company.brandIds.includes(row.brand_id)))) throw ApiError.notFound();
    if (row.type !== 'whatsapp' && row.type !== 'sms') throw ApiError.invalidFields([{ field: 'activityId', code: 'invalid_choice' }]);
    return {
      id: row.id,
      name: row.name,
      channel: row.type as MessagingChannel,
      status: row.status,
      campaign: { id: row.campaign_id, name: row.campaign_name, status: row.campaign_status, brandId: row.brand_id, segmentIds: row.segment_ids },
      templateId: row.template_id,
    };
  }

  /** GET /v1/messaging/broadcasts?campaignId=&channel= */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const campaignId = typeof query.campaignId === 'string' && isUuid(query.campaignId) ? query.campaignId : null;
      const channel = query.channel === 'whatsapp' || query.channel === 'sms' ? query.channel : null;
      const { rows } = await client.query<BroadcastRow & { brand_name: string; campaign_name: string | null; sent: number; total: number }>(
        `SELECT b.*, br.name AS brand_name, c.name AS campaign_name,
                counts.sent, counts.total
           FROM messaging.broadcasts b JOIN tenant.brands br ON br.id = b.brand_id LEFT JOIN campaigns.campaigns c ON c.id = b.campaign_id
           -- QA-16: a finished broadcast keeps its final totals (migration 1770900000000); only broadcasts
           -- still running are counted live, in one pass.
           LEFT JOIN LATERAL (SELECT (count(*) FILTER (WHERE r.status = 'sent'))::int AS sent, count(*)::int AS total FROM messaging.broadcast_recipients r WHERE r.broadcast_id = b.id AND b.final_total IS NULL) live ON true
           CROSS JOIN LATERAL (SELECT coalesce(b.final_sent, live.sent) AS sent, coalesce(b.final_total, live.total) AS total) counts
          WHERE ($1::uuid[] IS NULL OR b.brand_id = ANY($1::uuid[])) AND ($2::uuid IS NULL OR b.campaign_id = $2) AND ($3::text IS NULL OR b.channel = $3)
          ORDER BY coalesce(b.scheduled_at, b.created_at) DESC LIMIT 200`,
        [company.brandIds, campaignId, channel],
      );
      return {
        items: rows.map((row) => ({
          id: row.id,
          name: row.name,
          channel: row.channel,
          status: row.status,
          category: row.category,
          brand: { id: row.brand_id, name: row.brand_name },
          campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name } : null,
          activityId: row.activity_id,
          requestedAt: row.requested_at?.toISOString() ?? null,
          scheduledAt: row.scheduled_at?.toISOString() ?? null,
          timeZone: row.time_zone,
          estimate: row.estimate?.lines ?? null,
          sent: row.sent,
          total: row.total,
        })),
      };
    });
  }

  async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<BroadcastRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<BroadcastRow>(`SELECT * FROM messaging.broadcasts WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  // ------------------------------------------------------------ the context of a broadcast

  /** Everything a broadcast needs to render, check and price its messages. */
  async context(tenantId: string, row: BroadcastRow): Promise<Context> {
    return this.database.inTenant(tenantId, async (client) => {
      const company = await this.companyInfo(client);
      const item = (
        await client.query<{ name: string; category: string; dlt_template_id: string | null; dlt_template_text: string | null; body: TemplateBody | null; status: string | null; brand: string }>(
          `SELECT i.name, i.category, i.dlt_template_id, i.dlt_template_text, v.body, v.status, (SELECT name FROM tenant.brands WHERE id = i.brand_id) AS brand
             FROM content.items i LEFT JOIN content.item_versions v ON v.item_id = i.id AND v.version = $2 WHERE i.id = $1`,
          [row.template_id, row.template_version],
        )
      ).rows[0];
      let meta: Context['meta'] = null;
      if (row.channel === 'whatsapp') {
        const found = await client.query<{ meta_name: string; language: string; status: string; category: Category; meta_category: Category | null; has_opt_out_button: boolean; mapping: NonNullable<Context['meta']>['mapping'] }>(
          `SELECT meta_name, language, status, category, meta_category, has_opt_out_button, mapping FROM messaging.whatsapp_template_submissions
            WHERE item_id = $1 AND left(language, 2) = $2 ORDER BY (status = 'approved') DESC, submitted_at DESC LIMIT 1`,
          [row.template_id, row.language],
        );
        const m = found.rows[0];
        if (m) meta = { name: m.meta_name, language: m.language, status: m.status, category: m.meta_category ?? m.category, hasOptOutButton: m.has_opt_out_button, mapping: m.mapping };
      }
      const number = row.number_id
        ? ((
            await client.query<{ id: string; phone_number_id: string; display_phone: string; messaging_limit: string; status: string }>(
              'SELECT id, phone_number_id, display_phone, messaging_limit, status FROM messaging.whatsapp_numbers WHERE id = $1',
              [row.number_id],
            )
          ).rows.map((n) => ({ id: n.id, phoneNumberId: n.phone_number_id, displayPhone: n.display_phone, limit: n.messaging_limit, status: n.status }))[0] ?? null)
        : null;
      const sender = await this.channels.sender(client, row.brand_id, row.channel);
      const header = row.channel === 'sms' && row.sender ? (sendersOf(sender).find((item) => item.name === row.sender) ?? null) : null;
      const configs = await this.channels.configs(client, row.brand_id, row.channel);
      return {
        row,
        company,
        pack: this.packOf(company.country),
        brandName: item?.brand ?? '',
        body: item?.body ?? { body: '' },
        versionStatus: item?.status ?? null,
        templateCategory: (TEMPLATE_CATEGORY_VALUES as readonly string[]).includes(item?.category ?? '') ? (item!.category as TemplateCategory) : null,
        dlt: { templateId: item?.dlt_template_id ?? null, text: item?.dlt_template_text ?? null },
        meta,
        number,
        sender,
        header,
        primary: configs.primary,
      };
    });
  }

  private packOf(country: string): LoadedPack {
    try {
      return this.packs.get(country);
    } catch {
      return this.packs.get('IN');
    }
  }

  /** The guard's view of the broadcast (sender, template, a representative text). */
  guardContext(ctx: Context, stage: GuardContext['stage'], at: Date, text: string): GuardContext {
    const { row } = ctx;
    const approved = ctx.versionStatus === 'approved';
    if (row.channel === 'whatsapp') {
      const status = !approved ? 'draft' : !ctx.meta ? 'draft' : ctx.meta.status === 'approved' ? 'approved' : ctx.meta.status === 'paused' ? 'paused' : ctx.meta.status === 'pending' ? 'pending' : 'rejected';
      return {
        channel: 'whatsapp',
        category: row.category,
        stage,
        scheduledAt: at.toISOString(),
        sender: {},
        template: { id: ctx.meta?.name ?? row.template_id, status, whatsappCategory: ctx.meta?.category ?? null, language: ctx.meta?.language ?? row.language, hasOptOutButton: ctx.meta?.hasOptOutButton ?? false, category: ctx.templateCategory },
        content: { text, language: row.language },
      };
    }
    const header = ctx.header;
    return {
      channel: 'sms',
      category: row.category,
      stage,
      scheduledAt: at.toISOString(),
      sender: {
        ...(row.sender ? { smsSenderId: row.sender } : {}),
        ...(ctx.sender.dltEntityId ? { dltEntityId: ctx.sender.dltEntityId } : {}),
        ...((header?.dltHeaderId ?? ctx.sender.dltHeaderId) ? { dltHeaderId: header?.dltHeaderId ?? ctx.sender.dltHeaderId } : {}),
      },
      template: { id: row.template_id, status: approved ? 'approved' : 'draft', category: ctx.templateCategory, ...(ctx.dlt.templateId ? { dltTemplateId: ctx.dlt.templateId } : {}), ...(ctx.dlt.text ? { dltText: ctx.dlt.text } : {}) },
      content: { text, language: row.language },
      ...(ctx.sender.localEntity ? { company: { hasLocalEntity: ctx.sender.localEntity.status === 'verified' } } : {}),
    };
  }

  /** Links are tracked (WD-52) on WhatsApp and on SMS outside India (DLT fixes the wording and its links). */
  tracksLinks(ctx: Context): boolean {
    return ctx.row.channel === 'whatsapp' || ctx.company.country !== 'IN';
  }

  /** The variable values for a person (null: the sample person of the language). */
  valuesFor(ctx: Context, person: ContactFacts | null, link: string | null): Partial<Record<VariableName, string>> {
    const base: Partial<Record<VariableName, string>> = person
      ? { first_name: person.first_name ?? '', last_name: person.last_name ?? '', name: person.display_name ?? '', company: person.company_name ?? '', city: person.city ?? '' }
      : sampleValues(ctx.row.language, ctx.brandName);
    const offer = ctx.row.offer_values;
    return { ...base, brand_name: ctx.brandName, offer_code: offer.offer_code ?? '', offer_end_date: offer.offer_end_date ?? '', store_link: link ?? offer.store_link ?? '', unsubscribe_link: '', preferences_link: '' };
  }

  /**
   * One person's message. SMS: the text (UAE promotional: the pack's opt-out line added when it is
   * missing). WhatsApp: the template body as text (for the checks) and Meta's parameters in order.
   */
  render(ctx: Context, person: ContactFacts | null, link: string | null): { text: string; parameters: string[]; optOutAdded: boolean } {
    const values = this.valuesFor(ctx, person, link);
    const text = renderText(ctx.body.body ?? '', values);
    if (ctx.row.channel === 'whatsapp') {
      const parameters = [...(ctx.meta?.mapping.body ?? [])].sort((a, b) => a.position - b.position).map((item) => values[item.variable] ?? '');
      return { text, parameters, optOutAdded: false };
    }
    const line = optOutLine(ctx.pack, ctx.row.category, text, ctx.row.language);
    return { text: withOptOut(text, line), parameters: [], optOutAdded: line !== null };
  }

  /** The address a tracked link of this length would have (for the estimate's SMS parts). */
  sampleTrackedLink(tenantId: string): string {
    return `${this.config.webOrigin}/r/${clickToken(this.config.authSecret, tenantId, ZERO_UUID, ZERO_UUID)}`;
  }

  trackedLink(tenantId: string, recipientId: string, linkId: string): string {
    return `${this.config.webOrigin}/r/${clickToken(this.config.authSecret, tenantId, recipientId, linkId)}`;
  }

  /** The tracked link row of a broadcast (its store_link), made once. */
  async linkId(client: pg.PoolClient, broadcastId: string, url: string): Promise<string> {
    await client.query(`INSERT INTO messaging.broadcast_links (broadcast_id, url) VALUES ($1, $2) ON CONFLICT (tenant_id, broadcast_id, url) DO NOTHING`, [broadcastId, url]);
    return (await client.query<{ id: string }>('SELECT id FROM messaging.broadcast_links WHERE broadcast_id = $1 AND url = $2', [broadcastId, url])).rows[0]!.id;
  }

  /** The members with current consent for the channel (the consent filter), up to MAX_RECIPIENTS. */
  async consentedIds(tenantId: string, segmentId: string, channel: MessagingChannel): Promise<string[]> {
    const out: string[] = [];
    let after: string | undefined;
    while (out.length < MAX_RECIPIENTS) {
      const page = await this.segments.members(tenantId, segmentId, { marketableFor: [channel], limit: 5000, ...(after ? { after } : {}) });
      out.push(...page);
      if (page.length < 5000) break;
      after = page[page.length - 1];
    }
    return out.slice(0, MAX_RECIPIENTS);
  }

  async facts(tenantId: string, ids: string[]): Promise<Map<string, ContactFacts>> {
    const out = new Map<string, ContactFacts>();
    for (let index = 0; index < ids.length; index += 5000) {
      const { rows } = await this.database.inTenant(tenantId, (client) =>
        client.query<ContactFacts & { status: string; erased_at: Date | null; merged_into: string | null }>(
          `SELECT id, phone, whatsapp, country, first_name, last_name, display_name, company_name, city, brand_ids, status, erased_at, merged_into FROM contacts.contacts WHERE id = ANY($1::uuid[])`,
          [ids.slice(index, index + 5000)],
        ),
      );
      for (const row of rows) out.set(row.id, { ...row, active: row.status === 'active' && !row.erased_at && !row.merged_into });
    }
    return out;
  }

  addressOf(channel: MessagingChannel, person: ContactFacts): string | null {
    return channel === 'whatsapp' ? (person.whatsapp ?? person.phone) : person.phone;
  }

  countryOf(person: ContactFacts | null, phone: string | null, fallback: string): string {
    return (person?.country ?? (phone ? parsePhoneNumberFromString(phone)?.country : null) ?? fallback).toUpperCase();
  }

  // ------------------------------------------------------------ preview: audience, estimate, window, budget

  /**
   * The audience at `at`: the consent filter, the brand's contacts, the Compliance guard per person
   * (exclusions by their first blocking reason; the promotional window MOVES people), the cost
   * estimate per currency and the campaign budget. `due` holds each person's send time.
   */
  async preview(tenantId: string, ctx: Context, at: Date, language: Language, now: Date) {
    const { row } = ctx;
    const segment = await this.database.inTenant(tenantId, async (client) => (await client.query<{ kind: string; excluded_count: number }>('SELECT kind, excluded_count FROM segments.segments WHERE id = $1', [row.segment_id])).rows[0]);
    const breakdown: Breakdown = { members: 0, noConsent: 0, notThisBrand: 0, noNumber: 0, dnd: 0, sender: 0, template: 0, optOut: 0, window: 0, other: 0, willSend: 0, moved: 0 };
    const empty = { breakdown, summary: summarise('schedule', [], now), estimate: emptyEstimate(), due: new Map<string, { at: Date; moved: boolean }>(), results: [] as GuardResult[], sampleText: '' };
    if (!segment) return empty;
    const all = await this.segments.count(tenantId, row.segment_id, { marketableFor: [] });
    const ids = await this.consentedIds(tenantId, row.segment_id, row.channel);
    breakdown.members = all + (segment.kind === 'segment' ? segment.excluded_count : 0);
    breakdown.noConsent = Math.max(0, breakdown.members - ids.length);
    const facts = await this.facts(tenantId, ids);
    const people = ids.map((id) => facts.get(id)).filter((person): person is ContactFacts => Boolean(person && person.active && person.brand_ids.includes(row.brand_id)));
    breakdown.notThisBrand = ids.length - people.length;
    const link = this.tracksLinks(ctx) && row.offer_values.store_link ? this.sampleTrackedLink(tenantId) : null;
    const sample = this.render(ctx, people[0] ?? null, link);
    const context = { ...this.guardContext(ctx, 'schedule', at, sample.text), brandId: row.brand_id };
    const { results } = await this.guard.checkAudience(tenantId, context, people.map((person) => ({ contactId: person.id })), language, now);
    const due = new Map<string, { at: Date; moved: boolean }>();
    const totals = new CurrencyTotals();
    const prices = new Map<string, Awaited<ReturnType<RateCardService['priceFor']>>>();
    let unpriced = 0;
    let parts = 0;
    const sources = new Set<string>();
    const kept: GuardResult[] = [];
    for (const [index, result] of results.entries()) {
      const person = people[index]!;
      const move = windowMove(result);
      if (result.decision === 'block' && (move.blocked || !move.next)) {
        const first = result.reasons.find((reason) => reason.outcome === 'block');
        const key = (first && EXCLUSION[first.code]) || 'other';
        breakdown[key] += 1;
        kept.push(result);
        continue;
      }
      kept.push(result);
      breakdown.willSend += 1;
      if (move.next) breakdown.moved += 1;
      due.set(person.id, { at: move.next ?? at, moved: Boolean(move.next) });
      // The price of this person's message: their country and the category.
      const phone = result.address;
      const country = this.countryOf(person, phone, ctx.company.country);
      const key = `${country}:${row.category}`;
      if (!prices.has(key)) prices.set(key, await this.database.inTenant(tenantId, (client) => this.rateCard.priceFor(client, { channel: row.channel, configId: ctx.primary?.id ?? null, country, category: row.category })));
      const price = prices.get(key);
      const count = row.channel === 'sms' ? smsParts(this.render(ctx, person, link).text) : 1;
      parts += count;
      if (!price) {
        unpriced += 1;
        continue;
      }
      sources.add(price.source);
      const cost = RateCardService.costOf(price, count);
      totals.add(cost.currency, cost.amount);
    }
    const syncedAt = await this.database.inTenant(tenantId, async (client) => (await client.query<{ at: Date | null }>(`SELECT max(synced_at) AS at FROM messaging.rate_card WHERE channel = 'whatsapp'`)).rows[0]!.at);
    const estimate: Estimate = {
      lines: totals.lines(),
      unpriced,
      recipients: breakdown.willSend,
      parts,
      source: sources.size === 0 ? 'none' : sources.size > 1 ? 'mixed' : (sources.values().next().value as Estimate['source']),
      rateCardSyncedAt: row.channel === 'whatsapp' ? (syncedAt?.toISOString() ?? null) : null,
    };
    return { breakdown, summary: summarise('schedule', kept, now), estimate, due, results: kept, sampleText: sample.text };
  }

  /** What is left of the campaign's budget for this broadcast (company currency), or no budget. */
  async budget(tenantId: string, row: BroadcastRow, estimate: Estimate): Promise<Budget> {
    return this.database.inTenant(tenantId, (client) => this.budgetIn(client, row, estimate));
  }

  /**
   * The budget check inside a transaction (schedule runs it with the campaign row locked, MF-3).
   * Used: every spend entry charged to the campaign (this broadcast's own too, so a sent broadcast
   * shows what is really left, CW-5), plus what the campaign's OTHER scheduled or sending
   * broadcasts may still spend: their estimate minus the cost they already posted (never below 0).
   */
  async budgetIn(client: pg.PoolClient, row: BroadcastRow, estimate: Estimate): Promise<Budget> {
    const info = await this.companyInfo(client);
    if (!row.campaign_id) return { ...budgetCheck(estimate.lines, info.currency, null), currency: info.currency, budget: null, campaign: null };
    const campaign = (await client.query<{ id: string; name: string; budget: string | null }>('SELECT id, name, budget::text AS budget FROM campaigns.campaigns WHERE id = $1', [row.campaign_id])).rows[0];
    if (!campaign || campaign.budget === null) return { ...budgetCheck(estimate.lines, info.currency, null), currency: info.currency, budget: null, campaign: campaign ? { id: campaign.id, name: campaign.name } : null };
    const spent = await client.query<{ amount: string }>(`SELECT amount::text AS amount FROM spend.entries WHERE campaign_id = $1 AND NOT removed AND currency = $2`, [row.campaign_id, info.currency]);
    const others = await client.query<{ estimate: Estimate | null; posted: string | null }>(
      `SELECT b.estimate, (SELECT sum(e.amount)::text FROM spend.entries e WHERE e.broadcast_id = b.id AND NOT e.removed AND e.currency = $3) AS posted
         FROM messaging.broadcasts b WHERE b.campaign_id = $1 AND b.id <> $2 AND b.status IN ('scheduled', 'sending')`,
      [row.campaign_id, row.id, info.currency],
    );
    const reserved = others.rows.map((item) => {
      const planned = toUnits(normaliseAmount(item.estimate?.lines.find((line) => line.currency === info.currency)?.amount ?? '0'));
      const posted = item.posted ? toUnits(normaliseAmount(item.posted)) : 0n;
      return unitsToAmount(planned > posted ? planned - posted : 0n);
    });
    const used = [...spent.rows.map((item) => normaliseAmount(item.amount)), ...reserved];
    const remaining = remainingOf(campaign.budget, used);
    return { ...budgetCheck(estimate.lines, info.currency, remaining), currency: info.currency, budget: normaliseAmount(campaign.budget), campaign: { id: campaign.id, name: campaign.name } };
  }

  // ------------------------------------------------------------ the page

  /** GET /v1/messaging/broadcasts/:id — set-up, live preview while draft / scheduled, progress. */
  async get(company: CompanyContext, id: string, language: Language = 'en', now = new Date()) {
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    const ctx = await this.context(company.tenantId, row);
    let live: Awaited<ReturnType<BroadcastsService['preview']>> | null = null;
    if (row.status === 'draft' || row.status === 'scheduled') live = await this.preview(company.tenantId, ctx, row.status === 'scheduled' && row.requested_at ? row.requested_at : now, language, now);
    const estimate = row.status === 'draft' || !row.estimate ? (live?.estimate ?? null) : row.estimate;
    const budget = estimate ? await this.budget(company.tenantId, row, estimate) : null;
    const waitingForCampaign = (row.status === 'scheduled' || row.status === 'sending') && Boolean(row.campaign_id) && !(await this.campaignReady(company.tenantId, row));
    return this.database.inTenant(company.tenantId, async (client) => {
      const named = (
        await client.query<{ brand: string; template: string | null; audience: string | null; kind: string | null; campaign: string | null; activity: string | null }>(
          `SELECT (SELECT name FROM tenant.brands WHERE id = $1) AS brand, (SELECT name FROM content.items WHERE id = $2) AS template,
                  (SELECT name FROM segments.segments WHERE id = $3) AS audience, (SELECT kind FROM segments.segments WHERE id = $3) AS kind,
                  (SELECT name FROM campaigns.campaigns WHERE id = $4) AS campaign, (SELECT name FROM campaigns.activities WHERE id = $5) AS activity`,
          [row.brand_id, row.template_id, row.segment_id, row.campaign_id, row.activity_id],
        )
      ).rows[0]!;
      const progress = await this.progress(client, row.id);
      const editable = can(company, 'sends:send');
      const window = live && live.breakdown.moved > 0 ? this.windowInfo(ctx, live.due) : null;
      return {
        id: row.id,
        name: row.name,
        channel: row.channel,
        status: row.status,
        category: row.category,
        language: row.language,
        country: ctx.company.country,
        currency: ctx.company.currency,
        brand: { id: row.brand_id, name: named.brand },
        campaign: row.campaign_id ? { id: row.campaign_id, name: named.campaign } : null,
        activity: row.activity_id ? { id: row.activity_id, name: named.activity } : null,
        template: {
          id: row.template_id,
          name: named.template,
          version: row.template_version,
          approved: ctx.versionStatus === 'approved',
          meta: ctx.meta ? { name: ctx.meta.name, status: ctx.meta.status, category: ctx.meta.category, hasOptOutButton: ctx.meta.hasOptOutButton } : null,
          dlt: ctx.dlt,
        },
        number: ctx.number ? { id: ctx.number.id, displayPhone: ctx.number.displayPhone, limit: ctx.number.limit } : null,
        sender: row.sender,
        senderType: ctx.header?.type ?? null,
        localEntity: ctx.sender.localEntity ? { status: ctx.sender.localEntity.status, entityName: ctx.sender.localEntity.entityName } : null,
        audience: { id: row.segment_id, name: named.audience, kind: named.kind },
        offer: row.offer_values,
        preview: live ? { text: live.sampleText, optOutAdded: row.channel === 'sms' && optOutLine(ctx.pack, row.category, renderText(ctx.body.body ?? '', this.valuesFor(ctx, null, null)), row.language) !== null } : null,
        requestedAt: row.requested_at?.toISOString() ?? null,
        scheduledAt: row.scheduled_at?.toISOString() ?? null,
        scheduledLocal: row.scheduled_at ? localOf(row.scheduled_at, row.time_zone) : null,
        timeZone: row.time_zone,
        sendNow: row.send_now,
        breakdown: live?.breakdown ?? row.audience,
        compliance: live?.summary ?? row.compliance_summary,
        estimate,
        budget,
        window,
        progress,
        startedAt: row.started_at?.toISOString() ?? null,
        finishedAt: row.finished_at?.toISOString() ?? null,
        cancelledAt: row.cancelled_at?.toISOString() ?? null,
        failure: row.failure,
        waitingForCampaign,
        createdBy: row.created_by_name,
        createdAt: row.created_at.toISOString(),
        can: {
          edit: editable && row.status === 'draft',
          schedule: editable && row.status === 'draft',
          cancel: editable && (row.status === 'awaiting_approval' || row.status === 'scheduled' || row.status === 'sending'),
          seeNumbers: can(company, 'contacts:view'),
          export: can(company, 'campaigns:view'),
        },
      };
    });
  }

  /** The window move in words: the earliest and latest new send times, in the pack's zone. */
  private windowInfo(ctx: Context, due: Map<string, { at: Date; moved: boolean }>) {
    const moved = [...due.values()].filter((item) => item.moved).map((item) => item.at.getTime());
    if (!moved.length) return null;
    const window = ctx.pack.quietHours.promotional;
    const zone = window?.timeZone ?? ctx.pack.timeZone;
    const first = new Date(Math.min(...moved));
    const last = new Date(Math.max(...moved));
    return { moved: moved.length, first: first.toISOString(), last: last.toISOString(), firstLocal: localOf(first, zone), timeZone: zone, start: window?.start ?? null, end: window?.end ?? null };
  }

  async progress(client: pg.PoolClient, id: string) {
    const { rows } = await client.query<Record<string, number | Date | null>>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE r.status = 'queued')::int AS queued, count(*) FILTER (WHERE r.status = 'sending')::int AS sending,
              count(*) FILTER (WHERE r.status = 'sent')::int AS sent, count(*) FILTER (WHERE r.status = 'failed')::int AS failed,
              count(*) FILTER (WHERE r.status = 'skipped')::int AS skipped, count(*) FILTER (WHERE r.status = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE r.moved)::int AS moved,
              count(*) FILTER (WHERE m.status IN ('delivered', 'read'))::int AS delivered, count(*) FILTER (WHERE m.status = 'read')::int AS read,
              count(*) FILTER (WHERE m.status = 'failed')::int AS undelivered,
              count(*) FILTER (WHERE r.clicked_at IS NOT NULL)::int AS clicked,
              min(r.due_at) FILTER (WHERE r.status = 'queued') AS next_due
         FROM messaging.broadcast_recipients r LEFT JOIN messaging.messages m ON m.id = r.message_id WHERE r.broadcast_id = $1`,
      [id],
    );
    const replies = await this.replies(client, id);
    const { next_due: nextDue, ...counts } = rows[0]!;
    return { ...(counts as Record<string, number>), replied: replies.replied, optedOut: replies.optedOut, nextDue: nextDue ? new Date(nextDue as Date).toISOString() : null };
  }

  /** Replies (WD-52): an answer to the message (the provider's context id), or within 72 hours of it from the person. Opt-outs: STOP or the opt-out button. */
  private async replies(client: pg.PoolClient, id: string): Promise<{ replied: number; optedOut: number }> {
    const { rows } = await client.query<{ replied: number; opted_out: number }>(
      `SELECT count(DISTINCT r.id)::int AS replied,
              count(DISTINCT r.id) FILTER (WHERE i.keyword = 'stop' OR i.button_payload = $3)::int AS opted_out
         FROM messaging.broadcast_recipients r JOIN messaging.broadcasts b ON b.id = r.broadcast_id
         JOIN messaging.inbound_messages i ON i.brand_id = b.brand_id AND i.channel = b.channel
              AND (i.reply_to_message_id = r.message_id OR (i.contact_id = r.contact_id AND i.received_at >= r.sent_at AND i.received_at < r.sent_at + make_interval(hours => $2)))
        WHERE r.broadcast_id = $1 AND r.status = 'sent'`,
      [id, REPLY_HOURS, OPT_OUT_PAYLOAD],
    );
    return { replied: rows[0]?.replied ?? 0, optedOut: rows[0]?.opted_out ?? 0 };
  }

  /** GET …/:id/recipients?status= — numbers masked without contacts:view. */
  async recipients(company: CompanyContext, id: string, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const status = typeof query.status === 'string' && ['queued', 'sending', 'sent', 'failed', 'skipped', 'cancelled'].includes(query.status) ? query.status : null;
      const { rows } = await client.query<RecipientRow>(`${RECIPIENTS_SQL} ORDER BY coalesce(r.sent_at, r.due_at) DESC, r.id LIMIT 200`, [row.id, REPLY_HOURS, status]);
      const unmasked = can(company, 'contacts:view');
      return { items: rows.map((item) => recipientView(item, unmasked)) };
    });
  }

  /** GET …/:id/report — stats, failures by reason, estimate vs actual and the spend entry. */
  async report(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const progress = await this.progress(client, row.id);
      const reasons = await client.query<{ status: string; reason: string; count: number }>(
        `SELECT r.status, coalesce(r.reason, m.failure, 'unknown') AS reason, count(*)::int AS count
           FROM messaging.broadcast_recipients r LEFT JOIN messaging.messages m ON m.id = r.message_id
          WHERE r.broadcast_id = $1 AND (r.status IN ('failed', 'skipped') OR m.status = 'failed') GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 50`,
        [row.id],
      );
      const actual = await client.query<{ currency: string; amount: string; messages: number }>(
        `SELECT currency, sum(cost)::text AS amount, count(*)::int AS messages FROM messaging.broadcast_recipients WHERE broadcast_id = $1 AND cost IS NOT NULL GROUP BY currency ORDER BY currency`,
        [row.id],
      );
      const spend = await client.query<{ id: string; amount: string; currency: string; entry_date: string }>(`SELECT id, amount::text AS amount, currency, entry_date::text FROM spend.entries WHERE broadcast_id = $1`, [row.id]);
      const brand = await client.query<{ name: string }>('SELECT name FROM tenant.brands WHERE id = $1', [row.brand_id]);
      const campaign = row.campaign_id ? (await client.query<{ name: string }>('SELECT name FROM campaigns.campaigns WHERE id = $1', [row.campaign_id])).rows[0] : null;
      return {
        id: row.id,
        name: row.name,
        channel: row.channel,
        status: row.status,
        category: row.category,
        brand: { id: row.brand_id, name: brand.rows[0]?.name ?? '' },
        campaign: row.campaign_id ? { id: row.campaign_id, name: campaign?.name ?? '' } : null,
        startedAt: row.started_at?.toISOString() ?? null,
        finishedAt: row.finished_at?.toISOString() ?? null,
        timeZone: row.time_zone,
        stats: progress,
        reasons: reasons.rows,
        estimate: row.estimate,
        actual: actual.rows.map((line) => ({ currency: line.currency, amount: line.amount, messages: line.messages })),
        spend: spend.rows[0] ? { id: spend.rows[0].id, amount: spend.rows[0].amount, currency: spend.rows[0].currency, date: spend.rows[0].entry_date } : null,
      };
    });
  }

  /** GET …/:id/report.csv — one row per recipient (formula-safe cells; numbers masked without contacts:view). */
  async exportCsv(company: CompanyContext, id: string): Promise<{ csv: string; filename: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const { rows } = await client.query<RecipientRow>(`${RECIPIENTS_SQL} ORDER BY coalesce(r.sent_at, r.due_at), r.id LIMIT ${MAX_RECIPIENTS}`, [row.id, REPLY_HOURS, null]);
      const unmasked = can(company, 'contacts:view');
      const head = ['phone', 'country', 'status', 'reason', 'due_at', 'moved_to_window', 'sent_at', 'delivery', 'clicked', 'replied', 'opted_out', 'parts', 'cost', 'currency'];
      const lines = [head.join(',')];
      for (const item of rows) {
        const view = recipientView(item, unmasked);
        lines.push(
          [view.phone, view.country, view.status, view.reason, view.dueAt, view.moved ? 'yes' : 'no', view.sentAt, view.delivery, view.clicked ? 'yes' : 'no', view.replied ? 'yes' : 'no', view.optedOut ? 'yes' : 'no', view.parts, view.cost?.amount ?? '', view.cost?.currency ?? '']
            .map((cell) => csvCell(cell ?? ''))
            .join(','),
        );
      }
      await this.audit.record(client, { action: 'export', record: { type: 'messaging_broadcast', id: row.id, label: row.name }, after: { rows: rows.length, masked: !unmasked } });
      const slug = row.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'broadcast';
      return { csv: `${lines.join('\r\n')}\r\n`, filename: `${row.channel}-broadcast-${slug}.csv` };
    });
  }

  // ------------------------------------------------------------ set-up

  private async readInput(client: pg.PoolClient, company: CompanyContext, body: unknown, current: BroadcastRow | null) {
    const raw = objectWithOnly(body ?? {}, INPUT_FIELDS);
    const merged: Record<string, unknown> = current
      ? {
          activityId: current.activity_id,
          brandId: current.brand_id,
          channel: current.channel,
          name: current.name,
          templateId: current.template_id,
          numberId: current.number_id,
          sender: current.sender,
          category: current.category,
          segmentId: current.segment_id,
          offer: current.offer_values,
          ...raw,
        }
      : raw;
    if (current && raw.activityId !== undefined && raw.activityId !== current.activity_id) throw ApiError.invalidFields([{ field: 'activityId', code: 'field_invalid' }]);
    if (current && raw.channel !== undefined && raw.channel !== current.channel) throw ApiError.invalidFields([{ field: 'channel', code: 'field_invalid' }]);
    const problems: FieldProblem[] = [];
    const channel = merged.channel as MessagingChannel;
    if (channel !== 'whatsapp' && channel !== 'sms') problems.push({ field: 'channel', code: merged.channel === undefined ? 'field_required' : 'invalid_choice' });
    const uuid = (field: string) => {
      const value = merged[field];
      if (typeof value !== 'string' || !isUuid(value)) problems.push({ field, code: value === undefined || value === null || value === '' ? 'field_required' : 'invalid_choice' });
      return typeof value === 'string' ? value : '';
    };
    const brandId = uuid('brandId');
    const templateId = uuid('templateId');
    const segmentId = uuid('segmentId');
    const numberId = channel === 'whatsapp' ? uuid('numberId') : null;
    const name = typeof merged.name === 'string' ? merged.name.replace(/\s+/g, ' ').trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    let sender: string | null = null;
    if (channel === 'sms') {
      sender = typeof merged.sender === 'string' ? merged.sender.trim() : '';
      if (!sender) problems.push({ field: 'sender', code: 'field_required' });
    }
    const offer: Record<string, string> = {};
    const offerIn = merged.offer ?? {};
    if (typeof offerIn !== 'object' || offerIn === null || Array.isArray(offerIn)) problems.push({ field: 'offer', code: 'field_invalid' });
    else {
      for (const [key, value] of Object.entries(offerIn)) {
        if (!(OFFER_KEYS as readonly string[]).includes(key) || (typeof value !== 'string' && value !== null)) {
          problems.push({ field: `offer.${key}`, code: 'field_invalid' });
          continue;
        }
        const text = (value ?? '').trim();
        if (!text) continue;
        if (key === 'store_link') {
          const link = readLink(text);
          if (!link || link.startsWith('{{') || !link.startsWith('https://')) problems.push({ field: 'offer.store_link', code: 'field_invalid' });
          else offer.store_link = link;
        } else if (text.length > 30 || /[{}<>]/.test(text)) problems.push({ field: `offer.${key}`, code: 'field_invalid' });
        else offer[key] = text;
      }
    }
    if (problems.length) throw ApiError.invalidFields(problems);

    if (!mayUseBrand(company, brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const brand = await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
    if (!brand.rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    let campaignId: string | null = null;
    const activityId = typeof merged.activityId === 'string' && merged.activityId ? merged.activityId : null;
    if (activityId) {
      const activity = await this.activityInfo(client, company, activityId);
      if (activity.channel !== channel) throw ApiError.invalidFields([{ field: 'channel', code: 'invalid_choice' }]);
      if (activity.campaign.brandId && activity.campaign.brandId !== brandId) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      campaignId = activity.campaign.id;
    }
    const template = (
      await client.query<{ brand_id: string; channel: string; language: Language; category: string; whatsapp_category: Category | null; archived_at: Date | null; version: number | null }>(
        `SELECT i.brand_id, i.channel, i.language, i.category, i.whatsapp_category, i.archived_at,
                (SELECT max(version) FROM content.item_versions WHERE item_id = i.id AND status = 'approved') AS version
           FROM content.items i WHERE i.id = $1 AND i.kind = 'template'`,
        [templateId],
      )
    ).rows[0];
    if (!template || template.channel !== channel || template.brand_id !== brandId || template.archived_at) throw ApiError.invalidFields([{ field: 'templateId', code: 'invalid_choice' }]);
    if (template.version === null) throw new ApiError(409, 'email_send_template_not_approved', [{ field: 'templateId', code: 'email_send_template_not_approved' }]);
    const info = await this.companyInfo(client);
    let category: Category;
    if (channel === 'whatsapp') {
      // Meta's category of the template in its language (WD-44), else the template's own.
      const meta = await client.query<{ category: Category; meta_category: Category | null }>(
        `SELECT category, meta_category FROM messaging.whatsapp_template_submissions WHERE item_id = $1 AND left(language, 2) = $2 ORDER BY (status = 'approved') DESC, submitted_at DESC LIMIT 1`,
        [templateId, template.language],
      );
      category = meta.rows[0]?.meta_category ?? meta.rows[0]?.category ?? template.whatsapp_category ?? 'marketing';
      const number = await client.query(`SELECT 1 FROM messaging.whatsapp_numbers WHERE id = $1 AND brand_id = $2 AND status = 'connected'`, [numberId, brandId]);
      if (!number.rowCount) throw ApiError.invalidFields([{ field: 'numberId', code: 'invalid_choice' }]);
    } else {
      // MF-1 (WD-60): the category comes from the template. A promotional template goes only as
      // promotional; transactional and service templates only as their own kinds. A different
      // category asked for is refused; one kept from before that no longer fits takes the template's.
      const ownCategory = (TEMPLATE_CATEGORY_VALUES as readonly string[]).includes(template.category) ? (template.category as TemplateCategory) : 'promotional';
      const fits = this.categoriesFor('sms', info.country).filter((item) => categoriesForTemplate('sms', ownCategory).includes(item));
      if (!fits.length) throw ApiError.invalidFields([{ field: 'templateId', code: 'invalid_choice' }]);
      const asked = raw.category === undefined || raw.category === null || raw.category === '' ? null : raw.category;
      if (asked !== null && !(fits as unknown[]).includes(asked)) throw ApiError.invalidFields([{ field: 'category', code: 'invalid_choice' }]);
      const kept = current && (fits as unknown[]).includes(current.category) ? current.category : null;
      category = (asked as Category | null) ?? kept ?? (ownCategory === 'service' && fits.includes('service-implicit') ? 'service-implicit' : fits[0]!);
      // The sender must be one of the set-up's, of the type that carries this category (WD-53).
      const settings = await this.channels.sender(client, brandId, 'sms');
      const header = sendersOf(settings).find((item) => item.name === sender);
      if (!header) throw ApiError.invalidFields([{ field: 'sender', code: 'invalid_choice' }]);
      if (settings.headers?.length && header.type !== headerTypeFor(category)) throw ApiError.invalidFields([{ field: 'sender', code: 'sms_sender_wrong_type' }]);
      if (info.country === 'AE' && category === 'promotional') {
        if (!header.name.toUpperCase().startsWith(UAE_PROMO_PREFIX)) throw ApiError.invalidFields([{ field: 'sender', code: 'sms_sender_ad_prefix' }]);
        if (header.name.length > UAE_SENDER_MAX) throw ApiError.invalidFields([{ field: 'sender', code: 'sms_sender_too_long' }]);
      }
    }
    const segment = (await client.query<{ brand_id: string | null; status: string }>(`SELECT brand_id, status FROM segments.segments WHERE id = $1`, [segmentId])).rows[0];
    if (!segment || segment.status !== 'active' || (segment.brand_id !== null && segment.brand_id !== brandId) || (segment.brand_id === null && company.brandIds !== null)) throw ApiError.invalidFields([{ field: 'segmentId', code: 'invalid_choice' }]);
    return { activityId, campaignId, brandId, channel, name, templateId, templateVersion: template.version, language: template.language, category, numberId, sender, segmentId, offer, timeZone: info.timeZone };
  }

  /** POST /v1/messaging/broadcasts — a draft. */
  async create(company: CompanyContext, body: unknown, language: Language) {
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const input = await this.readInput(client, company, body, null);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO messaging.broadcasts (brand_id, channel, campaign_id, activity_id, name, template_id, template_version, language, category, number_id, sender, segment_id, offer_values, time_zone, created_by, created_by_name, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $15) RETURNING id`,
        [input.brandId, input.channel, input.campaignId, input.activityId, input.name, input.templateId, input.templateVersion, input.language, input.category, input.numberId, input.sender, input.segmentId, JSON.stringify(input.offer), input.timeZone, company.userId, company.userName],
      );
      const broadcastId = rows[0]!.id;
      await this.audit.record(client, { action: 'create', record: { type: 'messaging_broadcast', id: broadcastId, label: input.name }, after: auditOf(input) });
      return broadcastId;
    });
    return this.get(company, id, language);
  }

  /** PATCH /v1/messaging/broadcasts/:id — only while it is a draft. */
  async update(company: CompanyContext, id: string, body: unknown, language: Language) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
      const input = await this.readInput(client, company, body, row);
      await client.query(
        `UPDATE messaging.broadcasts SET brand_id = $2, name = $3, template_id = $4, template_version = $5, language = $6, category = $7, number_id = $8, sender = $9, segment_id = $10, offer_values = $11, updated_by = $12, updated_at = now() WHERE id = $1`,
        [row.id, input.brandId, input.name, input.templateId, input.templateVersion, input.language, input.category, input.numberId, input.sender, input.segmentId, JSON.stringify(input.offer), company.userId],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'messaging_broadcast', id: row.id, label: input.name },
        before: auditOf({ ...input, name: row.name, templateId: row.template_id, category: row.category, numberId: row.number_id, sender: row.sender, segmentId: row.segment_id, offer: row.offer_values }),
        after: auditOf(input),
      });
    });
    return this.get(company, id, language);
  }

  // ------------------------------------------------------------ schedule and cancel

  /**
   * POST …/:id/schedule { when: now|later, at?: "YYYY-MM-DDTHH:mm", timeZone? }. Refused when the
   * template is not approved (WhatsApp: at Meta), India SMS has no registered DLT template, the
   * provider is not set, the campaign is not approved, nobody can receive it, or the estimate is
   * over what is left of the campaign budget (WD-51). Outside the promotional window the start
   * moves to the next opening (shown on the page).
   */
  async schedule(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    const input = objectWithOnly(body ?? {}, ['when', 'at', 'timeZone']);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    if (row.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
    if (input.when !== 'now' && input.when !== 'later') throw ApiError.invalidFields([{ field: 'when', code: 'invalid_choice' }]);
    const timeZone = input.timeZone === undefined ? row.time_zone : input.timeZone;
    if (!validTimeZone(timeZone)) throw ApiError.invalidFields([{ field: 'timeZone', code: 'invalid_choice' }]);
    let at = now;
    if (input.when === 'later') {
      const parsed = typeof input.at === 'string' ? zonedInstant(input.at, timeZone) : null;
      if (!parsed) throw ApiError.invalidFields([{ field: 'at', code: input.at === undefined ? 'field_required' : 'field_invalid' }]);
      if (parsed.getTime() < now.getTime() + 5 * 60_000 || parsed.getTime() > now.getTime() + 90 * 86_400_000) throw new ApiError(400, 'email_send_time_past', [{ field: 'at', code: 'email_send_time_past' }]);
      at = parsed;
    }
    const ctx = await this.context(company.tenantId, row);
    if (ctx.versionStatus !== 'approved') throw new ApiError(409, 'email_send_template_not_approved');
    if (row.channel === 'whatsapp' && ctx.meta?.status !== 'approved') throw new ApiError(409, 'messaging_broadcast_template_not_at_meta');
    if (row.channel === 'whatsapp' && ctx.number?.status !== 'connected') throw ApiError.invalidFields([{ field: 'numberId', code: 'invalid_choice' }]);
    if (row.channel === 'sms' && ctx.company.country === 'IN' && (!ctx.dlt.templateId || !ctx.dlt.text)) throw new ApiError(409, 'messaging_dlt_template_missing');
    if (!ctx.primary) throw new ApiError(409, 'messaging_provider_not_set');
    // WF review: the message must not go out as "Use code  for a little extra joy until ." — every
    // offer value the template uses is filled in before it can be scheduled.
    const uses = `${JSON.stringify(ctx.body)} ${ctx.dlt.text ?? ''} ${JSON.stringify(ctx.meta?.mapping ?? {})}`;
    const empty = OFFER_KEYS.filter((key) => uses.includes(key) && !String(row.offer_values[key] ?? '').trim());
    if (empty.length) throw new ApiError(400, 'messaging_offer_missing', empty.map((key) => ({ field: `offer.${key}`, code: 'field_required' as const })));
    if (!(await this.campaignReady(company.tenantId, row))) throw new ApiError(409, 'email_send_campaign_not_ready');
    const preview = await this.preview(company.tenantId, ctx, at, language, now);
    if (preview.breakdown.willSend === 0) {
      if (preview.summary.total > 0) throw new ApiError(409, 'compliance_all_blocked', [], {}, { compliance: preview.summary, breakdown: preview.breakdown });
      throw new ApiError(409, 'messaging_broadcast_no_recipients', [], {}, { breakdown: preview.breakdown });
    }
    // QA-14 (WD-227): outside a campaign, over the sender's audience limit it waits for approval.
    const overLimit = row.campaign_id ? null : await this.limits.sendOverLimit(company, preview.breakdown.willSend);
    // A quick check first (a clear answer before any lock is taken) ...
    const early = await this.budget(company.tenantId, row, preview.estimate);
    if (early.status === 'over') throw new ApiError(409, 'messaging_broadcast_over_budget', [], {}, { budget: early });
    // The start: the requested time, or — when everyone waits for the window — its first opening.
    const starts = Math.min(...[...preview.due.values()].map((item) => item.at.getTime()));
    const scheduledAt = new Date(Math.max(starts, at.getTime()));
    await this.database.inTenant(company.tenantId, async (client) => {
      // ... then again with the campaign row locked, in the transaction that sets "scheduled" (MF-3):
      // two broadcasts scheduled at the same moment queue here, and the second sees the first.
      if (row.campaign_id) await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1 FOR UPDATE', [row.campaign_id]);
      const locked = await this.row(client, company, id, true);
      if (locked.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
      const budget = await this.budgetIn(client, locked, preview.estimate);
      if (budget.status === 'over') throw new ApiError(409, 'messaging_broadcast_over_budget', [], {}, { budget });
      const requestId =
        overLimit === null
          ? null
          : await this.approvals.raise(client, company, { kind: 'messaging_broadcast', id: row.id, name: row.name, previousRequestId: locked.inbox_request_id }, { size: preview.breakdown.willSend, limit: overLimit }, {
              channel: row.channel === 'whatsapp' ? 'WhatsApp' : 'SMS',
              recipients: String(preview.breakdown.willSend),
              when: input.when === 'now' ? 'As soon as approved' : `${scheduledAt.toISOString()} (${timeZone})`,
            });
      const status = requestId ? 'awaiting_approval' : 'scheduled';
      await client.query(
        `UPDATE messaging.broadcasts SET status = $10, inbox_request_id = coalesce($11, inbox_request_id), requested_at = $2, scheduled_at = $3, time_zone = $4, send_now = $5, estimate = $6, compliance_summary = $7, audience = $8,
                cancelled_at = NULL, updated_by = $9, updated_at = now() WHERE id = $1`,
        [row.id, at, scheduledAt, timeZone, input.when === 'now', JSON.stringify(preview.estimate), JSON.stringify(preview.summary), JSON.stringify(preview.breakdown), company.userId, status, requestId],
      );
      await this.audit.record(client, {
        action: requestId ? 'submit' : input.when === 'now' ? 'send' : 'schedule',
        record: { type: 'messaging_broadcast', id: row.id, label: row.name },
        before: { status: 'draft' },
        after: {
          status,
          when: input.when as string,
          requestedAt: at.toISOString(),
          startsAt: scheduledAt.toISOString(),
          timeZone,
          expectedRecipients: preview.breakdown.willSend,
          movedToWindow: preview.breakdown.moved,
          estimate: preview.estimate.lines.map((line) => `${line.amount} ${line.currency}`).join(', ') || null,
          budgetLeft: budget.remaining,
          complianceAllowed: preview.summary.allow,
          complianceWarned: preview.summary.warn,
          complianceBlocked: preview.summary.block,
        },
      });
    });
    return this.get(company, id, language, now);
  }

  /** A campaign's broadcast goes only while the campaign is approved (Scheduled or Running). */
  async campaignReady(tenantId: string, row: Pick<BroadcastRow, 'campaign_id' | 'activity_id'>): Promise<boolean> {
    if (!row.campaign_id) return true;
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ status: string; activity_status: string | null }>(
        `SELECT c.status, (SELECT status FROM campaigns.activities WHERE id = $2 AND removed_at IS NULL) AS activity_status FROM campaigns.campaigns c WHERE c.id = $1`,
        [row.campaign_id, row.activity_id],
      );
      return Boolean(rows[0] && ['scheduled', 'running'].includes(rows[0].status) && (row.activity_id === null || (rows[0].activity_status !== null && rows[0].activity_status !== 'cancelled')));
    });
  }

  /** POST …/:id/cancel — a scheduled broadcast goes back to Draft; one that is going out stops. */
  async cancel(company: CompanyContext, id: string, language: Language) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'scheduled' || row.status === 'awaiting_approval') {
        // WD-227: waiting for approval, its Inbox request is withdrawn too.
        if (row.status === 'awaiting_approval') await this.approvals.withdraw(client, company, row.inbox_request_id);
        await client.query(`UPDATE messaging.broadcasts SET status = 'draft', requested_at = NULL, scheduled_at = NULL, send_now = false, cancelled_at = now(), updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
        await this.audit.record(client, { action: 'cancel', record: { type: 'messaging_broadcast', id: row.id, label: row.name }, before: { status: row.status, scheduledAt: row.scheduled_at?.toISOString() ?? null }, after: { status: 'draft' } });
        return;
      }
      if (row.status !== 'sending') throw new ApiError(409, 'email_send_not_cancellable');
      const stopped = await client.query(`UPDATE messaging.broadcast_recipients SET status = 'cancelled', reason = 'send_cancelled', updated_at = now() WHERE broadcast_id = $1 AND status = 'queued'`, [row.id]);
      await client.query(`UPDATE messaging.broadcasts SET status = 'cancelled', cancelled_at = now(), finished_at = now(), updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
      await this.audit.record(client, { action: 'cancel', record: { type: 'messaging_broadcast', id: row.id, label: row.name }, before: { status: 'sending' }, after: { status: 'cancelled', notSent: stopped.rowCount ?? 0 } });
    });
    return this.get(company, id, language);
  }

  // ------------------------------------------------------------ spend

  /**
   * "Charged to campaign budget" (WD-52): the actual cost of the broadcast's messages in the
   * company currency, as ONE actual spend entry of the campaign (tagged to its budget line), kept
   * in step as more messages go. Costs in another currency are shown on the report, not posted.
   */
  async postSpend(tenantId: string, broadcastId: string, now = new Date()): Promise<void> {
    await this.database.inTenant(tenantId, async (client) => {
      const row = (await client.query<BroadcastRow>('SELECT * FROM messaging.broadcasts WHERE id = $1', [broadcastId])).rows[0];
      if (!row?.campaign_id) return;
      const info = await this.companyInfo(client);
      const total = (await client.query<{ amount: string | null; messages: number }>(`SELECT sum(cost)::text AS amount, count(*)::int AS messages FROM messaging.broadcast_recipients WHERE broadcast_id = $1 AND cost IS NOT NULL AND currency = $2`, [broadcastId, info.currency])).rows[0]!;
      if (!total.amount || normaliseAmount(total.amount) === '0') return;
      const campaign = (await client.query<{ plan_id: string | null; slot_id: string | null; name: string }>('SELECT plan_id, slot_id, name FROM campaigns.campaigns WHERE id = $1', [row.campaign_id])).rows[0]!;
      const existing = (await client.query<{ id: string; amount: string }>('SELECT id, amount::text AS amount FROM spend.entries WHERE broadcast_id = $1 FOR UPDATE', [broadcastId])).rows[0];
      const description = `${row.channel === 'whatsapp' ? 'WhatsApp broadcast' : 'SMS campaign'} "${row.name}": ${total.messages} messages`.slice(0, 500);
      if (existing) {
        if (normaliseAmount(existing.amount) === normaliseAmount(total.amount)) return;
        await client.query(`UPDATE spend.entries SET amount = $2::numeric, description = $3, updated_at = now() WHERE id = $1`, [existing.id, total.amount, description]);
        await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'spend_entry', id: existing.id, label: row.name }, before: { amount: normaliseAmount(existing.amount) }, after: { amount: normaliseAmount(total.amount), currency: info.currency, broadcast: row.name } });
        return;
      }
      const today = localOf(now, info.timeZone).slice(0, 10);
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO spend.entries (entry_date, amount, currency, vendor, description, channel, plan_id, slot_id, status, campaign_id, broadcast_id, created_by_name)
         VALUES ($1, $2::numeric, $3, $4, $5, $6, $7, $8, 'actual', $9, $10, 'WHIN-MKT') RETURNING id`,
        [today, total.amount, info.currency, row.channel === 'whatsapp' ? 'WhatsApp messages' : 'SMS messages', description, row.channel, campaign.plan_id && campaign.slot_id ? campaign.plan_id : null, campaign.plan_id && campaign.slot_id ? campaign.slot_id : null, row.campaign_id, broadcastId],
      );
      await this.audit.record(client, {
        action: 'create',
        actor: SYSTEM,
        record: { type: 'spend_entry', id: inserted.rows[0]!.id, label: row.name },
        after: { amount: normaliseAmount(total.amount), currency: info.currency, channel: row.channel, campaign: campaign.name, broadcast: row.name, status: 'actual' },
      });
    });
  }
}

// ------------------------------------------------------------ helpers

/** The sender names of an SMS set-up: its headers, else the one sender id (type unknown → any). */
export function sendersOf(sender: ChannelSender): SmsHeader[] {
  if (sender.headers?.length) return sender.headers;
  return sender.senderId ? [{ name: sender.senderId, type: sender.senderId.toUpperCase().startsWith(UAE_PROMO_PREFIX) ? 'promotional' : 'transactional', ...(sender.dltHeaderId ? { dltHeaderId: sender.dltHeaderId } : {}) }] : [];
}

function emptyEstimate(): Estimate {
  return { lines: [], unpriced: 0, recipients: 0, parts: 0, source: 'none', rateCardSyncedAt: null };
}

function auditOf(input: { name: string; brandId: string; channel: string; templateId: string; category: string; numberId: string | null; sender: string | null; segmentId: string; offer: Record<string, string> }) {
  return {
    name: input.name,
    brandId: input.brandId,
    channel: input.channel,
    templateId: input.templateId,
    category: input.category,
    numberId: input.numberId,
    sender: input.sender,
    audience: input.segmentId,
    ...Object.fromEntries(Object.entries(input.offer).map(([key, value]) => [`offer.${key}`, value])),
  };
}

type RecipientRow = {
  id: string;
  phone: string | null;
  country: string | null;
  status: string;
  reason: string | null;
  due_at: Date;
  moved: boolean;
  sent_at: Date | null;
  attempts: number;
  parts: number | null;
  cost: string | null;
  currency: string | null;
  clicked_at: Date | null;
  message_status: string | null;
  message_failure: string | null;
  replied: boolean;
  opted_out: boolean;
};

const RECIPIENTS_SQL = `
  SELECT r.id, r.phone, r.country, r.status, r.reason, r.due_at, r.moved, r.sent_at, r.attempts, r.parts, r.cost::text AS cost, r.currency, r.clicked_at,
         m.status AS message_status, m.failure AS message_failure,
         EXISTS (SELECT 1 FROM messaging.inbound_messages i WHERE i.brand_id = r.brand_id AND (i.reply_to_message_id = r.message_id OR (i.contact_id = r.contact_id AND r.sent_at IS NOT NULL AND i.received_at >= r.sent_at AND i.received_at < r.sent_at + make_interval(hours => $2)))) AS replied,
         EXISTS (SELECT 1 FROM messaging.inbound_messages i WHERE i.brand_id = r.brand_id AND (i.keyword = 'stop' OR i.button_payload = '${OPT_OUT_PAYLOAD}') AND (i.reply_to_message_id = r.message_id OR (i.contact_id = r.contact_id AND r.sent_at IS NOT NULL AND i.received_at >= r.sent_at AND i.received_at < r.sent_at + make_interval(hours => $2)))) AS opted_out
    FROM messaging.broadcast_recipients r LEFT JOIN messaging.messages m ON m.id = r.message_id
   WHERE r.broadcast_id = $1 AND ($3::text IS NULL OR r.status = $3)`;

function recipientView(row: RecipientRow, unmasked: boolean) {
  return {
    id: row.id,
    phone: unmasked ? (row.phone ?? '') : maskPhone(row.phone),
    country: row.country,
    status: row.status,
    reason: row.reason ?? (row.message_status === 'failed' ? row.message_failure : null),
    dueAt: row.due_at.toISOString(),
    moved: row.moved,
    sentAt: row.sent_at?.toISOString() ?? null,
    attempts: row.attempts,
    delivery: row.message_status,
    clicked: row.clicked_at !== null,
    replied: row.replied,
    optedOut: row.opted_out,
    parts: row.parts,
    cost: row.cost ? { amount: row.cost, currency: row.currency } : null,
  };
}
