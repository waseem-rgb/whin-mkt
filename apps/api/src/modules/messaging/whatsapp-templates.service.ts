// M07-02: WhatsApp templates at Meta. The M05 template (content.items, kind 'template', channel
// 'whatsapp') stays the one template: its internally approved version is submitted to Meta, per
// language, under the WhatsApp Business Account of the brand's default number (mock on this
// computer; Meta Cloud API with the live switch). Meta's name, id and status (pending, approved,
// rejected with the reason, paused, disabled) are kept per submission and change by webhook
// (message_template_status_update) or "Sync now". Marketing templates need the opt-out quick reply
// before they go (WD-43); every variable needs a sample value; media headers come from the brand's
// asset library. The AI suggests the Meta category (an AI chip; the person accepts or ignores it).
// Sends (MessagingSendService) take the template's status from here, never from the caller.
import { LIVE_SENDING_OFF, LiveSendingService } from '../channels/live-sending.service.js';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AgentsService } from '../ai/agents.service.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import type { GuardTemplate } from '../compliance/compliance-guard.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { ContentApprovalService, type ItemRow, type VersionRow } from '../content/content-approval.service.js';
import { isVariable, renderBody, sampleValues, type VariableName, whatsappMapping, type WhatsAppCategory } from '../content/template-rules.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { LIVE_OFF, MESSAGING_DELIVERY, type MessagingDelivery } from './delivery.js';
import { type ConfigRow, MessagingChannelsService } from './messaging-channels.service.js';
import { MOCK_META_TEMPLATES, signedAccountUpdate } from './providers/mock.js';
import { templateStatus } from './providers/meta-cloud.js';
import { adapterFor } from './providers/registry.js';
import { type AccountUpdate, META_TEMPLATE_STATUSES, type MetaTemplateStatus, type ProviderTemplate, type WhatsAppAdapter } from './providers/types.js';
import { WhatsAppNumbersService } from './whatsapp-numbers.service.js';
import { buildComponents, hasOptOutButton, META_NAME, metaNameFrom, samplesFor, WHATSAPP_CATEGORIES } from './whatsapp-template-rules.js';
import { mocksAllowed } from '../../mocks.js';

export type SubmissionRow = {
  id: string;
  tenant_id: string;
  item_id: string;
  version: number;
  brand_id: string;
  number_id: string | null;
  mode: 'mock' | 'live';
  waba_id: string;
  meta_name: string;
  language: string;
  category: WhatsAppCategory;
  meta_category: WhatsAppCategory | null;
  meta_template_id: string | null;
  components: unknown[];
  mapping: { header?: { position: number; variable: VariableName }[]; body?: { position: number; variable: VariableName }[] };
  has_opt_out_button: boolean;
  status: MetaTemplateStatus | 'failed';
  reason: string | null;
  status_changed_at: Date;
  last_synced_at: Date | null;
  sample: boolean;
  submitted_by_name: string;
  submitted_at: Date;
};

const CATEGORY_REASONS = ['code_words', 'offer_words', 'order_words', 'opt_out_button', 'no_offer'] as const;
const SYSTEM_PROMPT =
  'You are the Content agent of WHIN-MKT. Pick the Meta WhatsApp template category for this template: "marketing" (offers, promotions, news, anything to sell), ' +
  '"utility" (about an order, booking, payment or account the person already has, with no offer), or "authentication" (a one-time code). ' +
  'Answer with one JSON object: {"category":"marketing|utility|authentication","confidence":<0 to 1>,"reasons":[{"code":"code_words|offer_words|order_words|opt_out_button|no_offer"}]}.';

/** Meta's statuses in the order "how usable": an approved one wins when several exist. */
const USABLE: Record<string, number> = { approved: 0, paused: 1, pending: 2, rejected: 3, disabled: 4, failed: 5 };

@Injectable()
export class WhatsAppTemplatesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContentApprovalService) private readonly approval: ContentApprovalService,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
    @Inject(WhatsAppNumbersService) private readonly numbers: WhatsAppNumbersService,
    @Inject(MESSAGING_DELIVERY) private readonly delivery: MessagingDelivery,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
  ) {}

  private view(row: SubmissionRow) {
    return {
      id: row.id,
      version: row.version,
      mode: row.mode,
      wabaId: row.waba_id,
      metaName: row.meta_name,
      language: row.language,
      category: row.category,
      metaCategory: row.meta_category,
      metaTemplateId: row.meta_template_id,
      hasOptOutButton: row.has_opt_out_button,
      status: row.status,
      reason: row.reason,
      statusChangedAt: row.status_changed_at.toISOString(),
      lastSyncedAt: row.last_synced_at?.toISOString() ?? null,
      submittedBy: row.submitted_by_name,
      submittedAt: row.submitted_at.toISOString(),
      sample: row.sample,
    };
  }

  private async whatsappItem(client: pg.PoolClient, company: CompanyContext, itemId: string, lock = false): Promise<ItemRow> {
    const item = await this.approval.item(client, company, itemId, lock);
    if (item.channel !== 'whatsapp') throw new ApiError(409, 'whatsapp_template_not_whatsapp');
    return item;
  }

  private async approvedVersion(client: pg.PoolClient, itemId: string): Promise<VersionRow | null> {
    return (await client.query<VersionRow>(`SELECT * FROM content.item_versions WHERE item_id = $1 AND status = 'approved' ORDER BY version DESC LIMIT 1`, [itemId])).rows[0] ?? null;
  }

  /**
   * GET /v1/templates/:id/whatsapp: the template's Meta submissions (newest first), the version that
   * can go next, its sample values, the number (account) it would go to and what this person may do.
   */
  async forItem(company: CompanyContext, itemId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.whatsappItem(client, company, itemId);
      const { rows } = await client.query<SubmissionRow>('SELECT * FROM messaging.whatsapp_template_submissions WHERE item_id = $1 ORDER BY submitted_at DESC', [item.id]);
      const approved = await this.approvedVersion(client, item.id);
      const number = await this.numbers.defaultFor(client, item.brand_id);
      const optOut = approved ? hasOptOutButton(approved.body) : false;
      const category = (item.whatsapp_category ?? 'marketing') as WhatsAppCategory;
      const open = rows.find((row) => row.language === item.language && (row.status === 'pending' || (row.status === 'approved' && row.version === approved?.version)));
      const editable = can(company, 'content:edit') && !item.archived_at;
      return {
        category,
        categoryLocked: Boolean(approved),
        language: item.language,
        approvedVersion: approved?.version ?? null,
        number: number ? { id: number.id, displayPhone: number.display_phone, displayName: number.display_name, wabaId: number.waba_id, mode: number.mode } : null,
        suggestedName: metaNameFrom(item.name),
        samples: approved ? samplesFor(approved.body, item.language as Language, item.brand_name) : [],
        hasOptOutButton: optOut,
        needsOptOutButton: category === 'marketing' && approved !== null && !optOut,
        submissions: rows.map((row) => this.view(row)),
        can: {
          submit: editable && approved !== null && number !== null && !open && !(category === 'marketing' && !optOut),
          sync: editable && rows.length > 0,
          suggestCategory: editable && !approved,
          simulate: editable && mocksAllowed(this.config),
        },
      };
    });
  }

  // ------------------------------------------------------------ submit

  /** POST /v1/templates/:id/whatsapp/submit { metaName?, samples? }: the newest approved version goes to Meta in the template's language. */
  async submit(company: CompanyContext, itemId: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['metaName', 'samples']);
    const problems: FieldProblem[] = [];
    let metaName: string | null = null;
    if (input.metaName !== undefined && input.metaName !== null && input.metaName !== '') {
      if (typeof input.metaName !== 'string' || !META_NAME.test(input.metaName) || input.metaName.length > 512) problems.push({ field: 'metaName', code: 'field_invalid' });
      else metaName = input.metaName;
    }
    const given: Partial<Record<VariableName, string>> = {};
    if (input.samples !== undefined && input.samples !== null) {
      if (typeof input.samples !== 'object' || Array.isArray(input.samples)) problems.push({ field: 'samples', code: 'field_invalid' });
      else
        for (const [name, value] of Object.entries(input.samples as Record<string, unknown>)) {
          if (!isVariable(name) || typeof value !== 'string' || value.length > 200 || /[\n\r{}]/.test(value)) problems.push({ field: `samples.${name}`, code: 'field_invalid' });
          else given[name] = value.trim();
        }
    }
    if (problems.length) throw ApiError.invalidFields(problems);

    // 1. What goes, checked and reserved (a pending row) in one transaction.
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.whatsappItem(client, company, itemId, true);
      if (item.archived_at) throw new ApiError(409, 'content_archived');
      const version = await this.approvedVersion(client, item.id);
      if (!version) throw new ApiError(409, 'whatsapp_template_not_approved');
      const category = (item.whatsapp_category ?? 'marketing') as WhatsAppCategory;
      const optOut = hasOptOutButton(version.body);
      if (category === 'marketing' && !optOut) throw new ApiError(409, 'whatsapp_template_opt_out_required');
      const number = await this.numbers.defaultFor(client, item.brand_id);
      if (!number) throw new ApiError(409, 'whatsapp_number_needed');
      const language = item.language as Language;
      const { rows: existing } = await client.query<SubmissionRow>(`SELECT * FROM messaging.whatsapp_template_submissions WHERE item_id = $1 AND language = $2 AND waba_id = $3`, [item.id, language, number.waba_id]);
      if (existing.some((row) => row.status === 'pending' || (row.status === 'approved' && row.version >= version.version))) throw new ApiError(409, 'whatsapp_template_in_review');
      const samples = samplesFor(version.body, language, item.brand_name, given);
      const missing = samples.filter((sample) => !sample.value.trim());
      if (missing.length) throw ApiError.invalidFields(missing.map((sample) => ({ field: `samples.${sample.variable}`, code: 'field_required' as const })));
      // A media header: an active image / video / document of this brand (or the company) in the library.
      const media = version.body.headerMedia ?? null;
      if (media) {
        const asset = (await client.query<{ kind: string }>(`SELECT kind FROM content.assets WHERE id = $1 AND status = 'active' AND (brand_id = $2 OR brand_id IS NULL)`, [media.assetId, item.brand_id])).rows[0];
        if (!asset || asset.kind !== media.type) throw new ApiError(409, 'whatsapp_template_media_invalid');
        if (number.mode === 'live') throw new ApiError(409, 'whatsapp_template_media_live');
      }
      // Meta's name: the one asked for, else the template's; a new version of an approved one gets "_v<n>".
      const base = metaName ?? existing.find((row) => row.status === 'rejected' || row.status === 'failed')?.meta_name ?? metaNameFrom(item.name);
      const name = metaName ?? (existing.some((row) => row.meta_name === base && row.status !== 'rejected' && row.status !== 'failed') ? `${base}_v${version.version}` : base);
      const taken = await client.query<{ item_id: string; status: string }>('SELECT item_id, status FROM messaging.whatsapp_template_submissions WHERE waba_id = $1 AND meta_name = $2 AND language = $3', [number.waba_id, name, language]);
      const reuse = taken.rows[0];
      if (reuse && (reuse.item_id !== item.id || (reuse.status !== 'rejected' && reuse.status !== 'failed'))) throw new ApiError(409, 'whatsapp_template_name_taken');
      const values = Object.fromEntries(samples.map((sample) => [sample.variable, sample.value]));
      const components = buildComponents(category, version.body, values, media ? { format: media.type.toUpperCase() as 'IMAGE' | 'VIDEO' | 'DOCUMENT', handle: `mock-handle-${media.assetId}` } : null);
      const mapping = whatsappMapping(version.body);
      const { rows } = await client.query<SubmissionRow>(
        `INSERT INTO messaging.whatsapp_template_submissions (item_id, version, brand_id, number_id, mode, waba_id, meta_name, language, category, components, mapping, has_opt_out_button, status, reason,
                                                             submitted_by, submitted_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'pending', NULL, $13, $14)
         ON CONFLICT (tenant_id, waba_id, meta_name, language) DO UPDATE SET version = EXCLUDED.version, number_id = EXCLUDED.number_id, category = EXCLUDED.category, components = EXCLUDED.components,
           mapping = EXCLUDED.mapping, has_opt_out_button = EXCLUDED.has_opt_out_button, status = 'pending', reason = NULL, meta_category = NULL, status_changed_at = now(),
           submitted_by = EXCLUDED.submitted_by, submitted_by_name = EXCLUDED.submitted_by_name, submitted_at = now(), updated_at = now()
         RETURNING *`,
        [item.id, version.version, item.brand_id, number.id, number.mode, number.waba_id, name, language, category, JSON.stringify(components), JSON.stringify({ header: mapping.header, body: mapping.body }), optOut, company.userId, company.userName],
      );
      return { item, row: rows[0]!, number, components };
    });

    // 2. Meta (mock: answered on this computer; live: only with the live switch on).
    const { item, row, number, components } = prepared;
    const adapter = adapterFor('whatsapp', number.mode === 'live' ? 'meta_cloud' : 'mock') as WhatsAppAdapter;
    let token: string | null = null;
    try {
      token = this.numbers.openToken(number);
    } catch {
      token = null;
    }
    const spec = adapter.buildTemplateCreate({ name: row.meta_name, language: row.language, category: row.category, components }, { settings: { wabaId: number.waba_id, phoneNumberId: number.phone_number_id }, secrets: { accessToken: token ?? '' } });
    let outcome: { status: SubmissionRow['status']; id: string | null; reason: string | null; category: string | null };
    try {
      // M20-01: no live provider is called while the company's Live sending switch is off.
      const answer = number.mode === 'live' ? ((await this.live.allowed(company.tenantId)) ? await this.delivery.live(spec) : null) : await this.delivery.mock(spec);
      if (answer === null) outcome = { status: 'failed', id: null, reason: LIVE_SENDING_OFF, category: null };
      else if (answer === LIVE_OFF) outcome = { status: 'failed', id: null, reason: 'live_calls_off', category: null };
      else {
        const created = adapter.parseTemplateCreate(answer);
        const metaError = (JSON.parse(answer.body || '{}') as { error?: { error_user_msg?: string; message?: string } }).error;
        outcome = created ? { status: created.status, id: created.id, reason: null, category: created.category } : { status: 'failed', id: null, reason: (metaError?.error_user_msg ?? metaError?.message ?? `provider_status_${answer.status}`).slice(0, 500), category: null };
      }
    } catch {
      outcome = { status: 'failed', id: null, reason: 'provider_unreachable', category: null };
    }
    const metaCategory = (WHATSAPP_CATEGORIES as readonly string[]).includes(outcome.category ?? '') ? outcome.category : null;
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(
        `UPDATE messaging.whatsapp_template_submissions SET status = $2, meta_template_id = coalesce($3, meta_template_id), reason = $4, meta_category = $5, status_changed_at = now(), updated_at = now() WHERE id = $1`,
        [row.id, outcome.status, outcome.id, outcome.reason, metaCategory],
      );
      await this.audit.record(client, {
        action: 'submit',
        record: { type: 'whatsapp_template', id: row.id, label: `${item.name} · ${row.meta_name} · ${row.language}` },
        after: { templateId: item.id, version: row.version, metaName: row.meta_name, language: row.language, category: row.category, wabaId: row.waba_id, mode: row.mode, status: outcome.status, reason: outcome.reason, optOutButton: row.has_opt_out_button },
      });
    });
    return this.forItem(company, itemId);
  }

  // ------------------------------------------------------------ status: webhooks, sync, simulate

  /** A template status update (webhook or sync), inside the caller's transaction. */
  async applyStatus(client: pg.PoolClient, update: { wabaId: string | null; templateId: string | null; name: string | null; language: string | null; status: MetaTemplateStatus; reason: string | null; category: string | null }, source: 'webhook' | 'sync'): Promise<string> {
    const { rows } = await client.query<SubmissionRow & { item_name: string }>(
      `SELECT s.*, i.name AS item_name FROM messaging.whatsapp_template_submissions s JOIN content.items i ON i.id = s.item_id
        WHERE ($1::text IS NOT NULL AND s.meta_template_id = $1) OR (s.meta_name = $2 AND s.language = $3 AND ($4::text IS NULL OR s.waba_id = $4))
        ORDER BY (s.meta_template_id = $1) DESC NULLS LAST LIMIT 1`,
      [update.templateId, update.name, update.language, update.wabaId],
    );
    const row = rows[0];
    if (!row) return 'template_unknown';
    const category = (WHATSAPP_CATEGORIES as readonly string[]).includes(update.category ?? '') ? (update.category as WhatsAppCategory) : null;
    const reason = update.status === 'rejected' || update.status === 'paused' || update.status === 'disabled' ? (update.reason ?? row.reason) : null;
    if (row.status === update.status && row.reason === reason && (!category || category === row.meta_category)) {
      if (source === 'sync') await client.query('UPDATE messaging.whatsapp_template_submissions SET last_synced_at = now() WHERE id = $1', [row.id]);
      return 'unchanged';
    }
    await client.query(
      `UPDATE messaging.whatsapp_template_submissions SET status = $2, reason = $3, meta_category = coalesce($4, meta_category), meta_template_id = coalesce(meta_template_id, $5),
              status_changed_at = CASE WHEN status <> $2 THEN now() ELSE status_changed_at END, last_synced_at = CASE WHEN $6 THEN now() ELSE last_synced_at END, updated_at = now() WHERE id = $1`,
      [row.id, update.status, reason, category, update.templateId, source === 'sync'],
    );
    await this.audit.record(client, {
      action: 'update',
      actor: SYSTEM,
      record: { type: 'whatsapp_template', id: row.id, label: `${row.item_name} · ${row.meta_name} · ${row.language}` },
      before: { status: row.status, reason: row.reason, metaCategory: row.meta_category },
      after: { status: update.status, reason, metaCategory: category ?? row.meta_category, source },
    });
    return 'status_updated';
  }

  /** From a webhook (MessagingEventsService). */
  applyWebhook(client: pg.PoolClient, update: Extract<AccountUpdate, { kind: 'template' }>): Promise<string> {
    return this.applyStatus(client, update, 'webhook');
  }

  /** POST /v1/templates/:id/whatsapp/sync ("Sync now"): Meta's list for each account the template went to. */
  async sync(company: CompanyContext, itemId: string) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const accounts = await this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.whatsappItem(client, company, itemId);
      const { rows } = await client.query<{ waba_id: string; mode: 'mock' | 'live'; number_id: string | null }>(
        `SELECT DISTINCT ON (waba_id) waba_id, mode, number_id FROM messaging.whatsapp_template_submissions WHERE item_id = $1 ORDER BY waba_id, submitted_at DESC`,
        [item.id],
      );
      const out: { wabaId: string; mode: 'mock' | 'live'; token: string | null; phoneNumberId: string | null; config: ConfigRow | null }[] = [];
      for (const account of rows) {
        const number = account.number_id ? (await client.query<{ id: string; tenant_id: string; token_encrypted: string | null; phone_number_id: string; config_id: string | null }>('SELECT id, tenant_id, token_encrypted, phone_number_id, config_id FROM messaging.whatsapp_numbers WHERE id = $1', [account.number_id])).rows[0] : undefined;
        // M20-02: the number's set-up may use Gupshup or MSG91 instead of Meta directly.
        const config = number?.config_id ? ((await client.query<ConfigRow>('SELECT * FROM messaging.provider_configs WHERE id = $1', [number.config_id])).rows[0] ?? null) : null;
        let token: string | null = null;
        try {
          token = number ? this.numbers.openToken(number) : null;
        } catch {
          token = null;
        }
        out.push({ wabaId: account.waba_id, mode: account.mode, token, phoneNumberId: number?.phone_number_id ?? null, config });
      }
      const names = (await client.query<{ meta_name: string }>('SELECT DISTINCT meta_name FROM messaging.whatsapp_template_submissions WHERE item_id = $1', [item.id])).rows.map((row) => row.meta_name);
      return { item, list: out, names: new Set(names) };
    });
    let changed = 0;
    let reason: string | null = null;
    for (const account of accounts.list) {
      const own = account.mode === 'live' && account.config && account.config.provider !== 'meta_cloud' ? account.config : null;
      const adapter = adapterFor('whatsapp', account.mode === 'live' ? (own?.provider ?? 'meta_cloud') : 'mock') as WhatsAppAdapter;
      let listed: ProviderTemplate[] = [];
      try {
        const spec = adapter.buildTemplateList(own ? this.channels.credentialsOf(own) : { settings: { wabaId: account.wabaId }, secrets: { accessToken: account.token ?? '' } });
        const answer = account.mode === 'live' ? ((await this.live.allowed(company.tenantId)) ? await this.delivery.live(spec) : null) : await this.delivery.mock(spec);
        if (answer === null) reason = LIVE_SENDING_OFF;
        else if (answer === LIVE_OFF) reason = 'live_calls_off';
        else listed = adapter.parseTemplateList(answer);
      } catch {
        reason = 'provider_unreachable';
      }
      await this.database.inTenant(company.tenantId, async (client) => {
        // Only this template's names: "Sync now" on one template does not change the others.
        for (const template of listed.filter((entry) => accounts.names.has(entry.name))) {
          const status = templateStatus(template.status);
          if (!status) continue;
          const mock = account.mode === 'mock' && template.id ? MOCK_META_TEMPLATES.get(template.id) : undefined;
          const result = await this.applyStatus(client, { wabaId: account.wabaId, templateId: template.id, name: template.name, language: template.language, status, reason: mock?.reason ?? null, category: template.category }, 'sync');
          if (result === 'status_updated') changed += 1;
        }
        await client.query('UPDATE messaging.whatsapp_template_submissions SET last_synced_at = now() WHERE item_id = $1 AND waba_id = $2', [accounts.item.id, account.wabaId]);
        await this.audit.record(client, { action: 'sync', record: { type: 'content_template', id: accounts.item.id, label: accounts.item.name }, after: { wabaId: account.wabaId, mode: account.mode, listed: listed.length, changed, result: reason ?? 'ok' } });
      });
    }
    return { changed, reason, whatsapp: await this.forItem(company, itemId) };
  }

  /**
   * POST /v1/messaging/whatsapp/templates/:submissionId/simulate { decision, reason? } — this
   * computer only, mock submissions only: the mock "Meta" decides, and its status webhook comes in
   * through the same webhook path a real one uses.
   */
  async simulate(company: CompanyContext, submissionId: string, body: unknown, receive: (configId: string, raw: Buffer, headers: Record<string, string | undefined>) => Promise<unknown>) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['decision', 'reason']);
    const decision = input.decision as MetaTemplateStatus;
    if (!(META_TEMPLATE_STATUSES as readonly unknown[]).includes(decision)) throw ApiError.invalidFields([{ field: 'decision', code: 'invalid_choice' }]);
    const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim().slice(0, 500) : decision === 'rejected' ? 'INVALID_FORMAT' : null;
    if (!/^[0-9a-f-]{36}$/i.test(submissionId)) throw ApiError.notFound();
    const { row, config } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = (await client.query<SubmissionRow>('SELECT * FROM messaging.whatsapp_template_submissions WHERE id = $1', [submissionId])).rows[0];
      if (!found || (company.brandIds && !company.brandIds.includes(found.brand_id))) throw ApiError.notFound();
      const number = found.number_id ? (await client.query<{ config_id: string | null }>('SELECT config_id FROM messaging.whatsapp_numbers WHERE id = $1', [found.number_id])).rows[0] : undefined;
      const configRow = number?.config_id ? (await client.query<ConfigRow>('SELECT * FROM messaging.provider_configs WHERE id = $1', [number.config_id])).rows[0] : undefined;
      return { row: found, config: configRow ?? null };
    });
    if (row.mode !== 'mock' || !config || config.mode !== 'mock') throw new ApiError(409, 'messaging_mock_only');
    const secret = this.channels.keysOf(config).sharedSecret;
    if (!secret) throw new ApiError(409, 'messaging_mock_only');
    if (row.meta_template_id) {
      const known = MOCK_META_TEMPLATES.get(row.meta_template_id);
      MOCK_META_TEMPLATES.set(row.meta_template_id, { id: row.meta_template_id, name: row.meta_name, language: row.language, category: row.category, ...known, status: decision, reason });
    }
    const update: AccountUpdate = { eventId: `sim_tpl_${row.id}_${decision}_${Date.now()}`, kind: 'template', wabaId: row.waba_id, templateId: row.meta_template_id, name: row.meta_name, language: row.language, status: decision, reason, category: null };
    const request = signedAccountUpdate(secret, update, this.channels.webhookUrl(config.id));
    await receive(config.id, Buffer.from(request.rawBody), request.headers);
    return this.forItem(company, row.item_id);
  }

  // ------------------------------------------------------------ the AI category chip

  /**
   * POST /v1/templates/:id/whatsapp/category-suggestion: the Content agent's Meta category for the
   * newest version, with reasons and confidence (an AI chip: Accept saves it as the template's
   * category through the normal template save; Ignore does nothing). Nothing is saved here.
   */
  async suggestCategory(company: CompanyContext, itemId: string) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const { item, latest, locked } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.whatsappItem(client, company, itemId);
      return { item: found, latest: await this.approval.latest(client, found.id), locked: Boolean(await this.approvedVersion(client, found.id)) };
    });
    if (locked) throw new ApiError(409, 'template_category_locked');
    await this.agents.ensureFeature(company, 'content', 'templates.category');
    const rendered = renderBody('whatsapp', latest.body, sampleValues(item.language as Language, item.brand_name));
    const text = [rendered.header, rendered.body, rendered.footer, ...(latest.body.buttons ?? []).map((button) => button.text)].filter(Boolean).join('\n');
    const facts = { text, optOutButton: hasOptOutButton(latest.body), buttons: (latest.body.buttons ?? []).map((button) => button.type), language: item.language };
    const answer = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'content',
      purpose: 'suggest.whatsapp_category',
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: 'Which Meta category fits this WhatsApp template?' }],
      data: [{ label: 'whatsapp_template', text: JSON.stringify(facts) }],
      json: true,
      schema: { type: 'object', properties: { category: { type: 'string' }, confidence: { type: 'number' }, reasons: { type: 'array', items: { type: 'object' } } }, required: ['category', 'confidence'] },
      validate: (value: unknown) => typeof value === 'object' && value !== null && (WHATSAPP_CATEGORIES as readonly unknown[]).includes((value as { category?: unknown }).category),
      maxTokens: 300,
      meta: { facts },
    });
    const json = answer.json as { category: WhatsAppCategory; confidence?: unknown; reasons?: unknown };
    const reasons = (Array.isArray(json.reasons) ? json.reasons : [])
      .map((reason) => (reason as { code?: unknown })?.code)
      .filter((code): code is (typeof CATEGORY_REASONS)[number] => (CATEGORY_REASONS as readonly unknown[]).includes(code))
      .slice(0, 4);
    const confidence = typeof json.confidence === 'number' && Number.isFinite(json.confidence) ? Math.min(1, Math.max(0, Math.round(json.confidence * 100) / 100)) : 0.5;
    return { category: json.category, current: item.whatsapp_category, confidence: String(confidence), reasons, callId: answer.callId, agentName: 'Content agent' };
  }

  // ------------------------------------------------------------ sending

  /**
   * The template a WhatsApp message uses, as the Compliance guard needs it: Meta's status in that
   * language for the brand's account (never what the caller says). Not submitted = "draft".
   */
  async forSend(client: pg.PoolClient, brandId: string, name: string, language: string): Promise<(GuardTemplate & { name: string; mapping: SubmissionRow['mapping'] }) | null> {
    const { rows } = await client.query<SubmissionRow & { item_category: string | null }>(
      `SELECT s.*, (SELECT i.category FROM content.items i WHERE i.id = s.item_id) AS item_category
         FROM messaging.whatsapp_template_submissions s WHERE s.brand_id = $1 AND s.meta_name = $2 AND s.language = $3`,
      [brandId, name, language],
    );
    const row = rows.sort((a, b) => (USABLE[a.status] ?? 9) - (USABLE[b.status] ?? 9))[0];
    if (!row) return null;
    return {
      // MF-1: the template's own category (the guard checks the send's category against it).
      ...(row.item_category === 'promotional' || row.item_category === 'transactional' || row.item_category === 'service' ? { category: row.item_category } : {}),
      id: row.meta_template_id ?? row.meta_name,
      name: row.meta_name,
      status: row.status === 'approved' ? 'approved' : row.status === 'paused' ? 'paused' : row.status === 'rejected' || row.status === 'disabled' || row.status === 'failed' ? 'rejected' : 'pending',
      whatsappCategory: row.meta_category ?? row.category,
      language: row.language,
      hasOptOutButton: row.has_opt_out_button,
      mapping: row.mapping,
    };
  }

  /** The brand's submitted templates (the test-send picker in Settings › Channels). */
  async forBrand(company: CompanyContext, brandId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      const { rows } = await client.query<SubmissionRow & { item_name: string }>(
        `SELECT s.*, i.name AS item_name FROM messaging.whatsapp_template_submissions s JOIN content.items i ON i.id = s.item_id WHERE s.brand_id = $1 ORDER BY i.name, s.language`,
        [brandId],
      );
      return { items: rows.map((row) => ({ ...this.view(row), templateId: row.item_id, templateName: row.item_name, parameters: [...(row.mapping.header ?? []), ...(row.mapping.body ?? [])].length })) };
    });
  }

  /** The values a test message fills the template with: the language's invented sample contact. */
  static testParameters(mapping: SubmissionRow['mapping'], language: string, brandName: string): string[] {
    const values = sampleValues((['en', 'ar', 'hi'].includes(language) ? language : 'en') as Language, brandName);
    return [...(mapping.body ?? [])].sort((a, b) => a.position - b.position).map((item) => values[item.variable] ?? '');
  }
}
