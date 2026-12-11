// M20-12: channel fallback (WD-306). Per brand, ordered rules from one channel to another; when a
// message failed, was not delivered within the rule's minutes, or the person cannot be reached on
// that channel, ONE fallback message goes — a job with an idempotency key per original message —
// through the Send Governor and the Compliance guard. It is the same touch (no second place under
// the cap) only while the first message still holds its place in the Governor's ledger; a first
// message that failed at once (its place released) or was never admitted makes the fallback a new
// touch, counted under the caps (M20 fix round 1). The category is mapped to the new channel's own
// (WhatsApp marketing → promotional SMS). Never after a compliance block, an opt-out or a refused number. The new message keeps the
// chain (fallback_of) and both are on the person's timeline.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { registerLoop } from '../../background/loops.js';
import { registerJobHandler } from '../../background/jobs.js';
import { JobsService } from '../../background/jobs.service.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { Category, LoadedPack } from '../country-packs/pack-types.js';
import type { CompanyContext } from '../identity/session-context.js';
import { fallbackCategory } from './fallback-category.js';
import { FALLBACK_JOB } from './fallback-request.js';
import { MessagingSendService } from './messaging-send.service.js';

export const FALLBACK_CHANNELS = ['whatsapp', 'sms', 'rcs', 'push', 'email', 'voice'] as const;
export type FallbackChannel = (typeof FALLBACK_CHANNELS)[number];
/** The channels a fallback message can go out on today (through the messaging send path). */
const SENDABLE: readonly FallbackChannel[] = ['sms', 'whatsapp'];
/** A provider's failure that means the number refused us (opted out, blocked, DND): never a fallback. */
const REFUSED = /opt(ed)?[ _-]?out|stop|block|dnd|dncr|unsubscrib/i;

export type FallbackRule = {
  id: string;
  brandId: string;
  position: number;
  fromChannel: FallbackChannel;
  toChannel: FallbackChannel;
  onFailed: boolean;
  afterMinutes: number | null;
  onUnreachable: boolean;
  smsTemplates: Record<string, { dltTemplateId: string; text: string }>;
  /** M20 fix round 1: the wording (SMS: with its DLT template id) used when the first message has no template name. */
  defaultTemplate: { dltTemplateId: string; text: string } | null;
  enabled: boolean;
};

type RuleRow = { id: string; brand_id: string; position: number; from_channel: FallbackChannel; to_channel: FallbackChannel; on_failed: boolean; after_minutes: number | null; on_unreachable: boolean; sms_templates: FallbackRule['smsTemplates']; default_template: FallbackRule['defaultTemplate']; enabled: boolean };
type MessageRow = { id: string; brand_id: string; channel: string; category: Category; contact_id: string | null; status: string; failure: string | null; template_name: string | null; campaign_id: string | null; fallback_of: string | null; body: string | null; compliance: { reasons?: { code: string }[]; pack?: string }; governor_ref: string | null };

const view = (row: RuleRow): FallbackRule => ({ id: row.id, brandId: row.brand_id, position: row.position, fromChannel: row.from_channel, toChannel: row.to_channel, onFailed: row.on_failed, afterMinutes: row.after_minutes, onUnreachable: row.on_unreachable, smsTemplates: row.sms_templates, defaultTemplate: row.default_template ?? null, enabled: row.enabled });

@Injectable()
export class FallbackService implements OnModuleInit {
  private readonly logger = new Logger('Fallback');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(MessagingSendService) private readonly sends: MessagingSendService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
  ) {}

  onModuleInit(): void {
    registerJobHandler({ type: FALLBACK_JOB, maxAttempts: 3, run: (payload, context) => this.run(context.tenantId!, String(payload.messageId), String(payload.reason ?? 'failed')) });
    registerLoop({ name: 'channels.fallback-timeout', everyMs: 60_000, firstAfterMs: 20_000, run: () => this.timeouts() });
  }

  // ------------------------------------------------------------ the rules (Settings › Sending › Fallback)

  async list(company: CompanyContext): Promise<{ items: FallbackRule[]; canChange: boolean }> {
    const rows = await this.database.inTenant(company.tenantId, async (client) => (await client.query<RuleRow>('SELECT * FROM channels.fallback_rules ORDER BY brand_id, position')).rows);
    return { items: rows.filter((row) => !company.brandIds || company.brandIds.includes(row.brand_id)).map(view), canChange: company.permissions.includes('integrations:manage') };
  }

  /** POST (id missing) or PUT a rule. Audited (fallback_rule). */
  async save(company: CompanyContext, body: unknown, id: string | null): Promise<FallbackRule> {
    const input = parseRule(body);
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = (await client.query<{ id: string; name: string }>('SELECT id, name FROM tenant.brands WHERE id = $1', [input.brandId])).rows[0];
      if (!brand || (company.brandIds && !company.brandIds.includes(brand.id))) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const before = id ? (await client.query<RuleRow>('SELECT * FROM channels.fallback_rules WHERE id = $1 FOR UPDATE', [id])).rows[0] : undefined;
      if (id && !before) throw ApiError.notFound();
      const values = [input.brandId, input.position, input.fromChannel, input.toChannel, input.onFailed, input.afterMinutes, input.onUnreachable, JSON.stringify(input.smsTemplates), input.enabled, input.defaultTemplate ? JSON.stringify(input.defaultTemplate) : null];
      let row: RuleRow;
      try {
        row = before
          ? (await client.query<RuleRow>(`UPDATE channels.fallback_rules SET brand_id = $2, position = $3, from_channel = $4, to_channel = $5, on_failed = $6, after_minutes = $7, on_unreachable = $8, sms_templates = $9, enabled = $10, default_template = $11, updated_at = now() WHERE id = $1 RETURNING *`, [id, ...values])).rows[0]!
          : (await client.query<RuleRow>(`INSERT INTO channels.fallback_rules (brand_id, position, from_channel, to_channel, on_failed, after_minutes, on_unreachable, sms_templates, enabled, default_template, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`, [...values, company.userId])).rows[0]!;
      } catch (error) {
        if ((error as { code?: string }).code === '23505') throw ApiError.invalidFields([{ field: 'toChannel', code: 'field_invalid' }]);
        throw error;
      }
      await this.audit.record(client, { action: before ? 'update' : 'create', record: { type: 'fallback_rule', id: row.id, label: `${brand.name} · ${row.from_channel} → ${row.to_channel}` }, before: before ? flat(view(before)) : null, after: flat(view(row)) });
      return view(row);
    });
  }

  async remove(company: CompanyContext, id: string): Promise<void> {
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<RuleRow>('DELETE FROM channels.fallback_rules WHERE id = $1 RETURNING *', [id])).rows[0];
      if (!row || (company.brandIds && !company.brandIds.includes(row.brand_id))) throw ApiError.notFound();
      await this.audit.record(client, { action: 'delete', record: { type: 'fallback_rule', id: row.id, label: `${row.from_channel} → ${row.to_channel}` }, before: flat(view(row)), after: null });
    });
  }

  // ------------------------------------------------------------ when a message needs one

  /** The job: the rule that applies, then one message on the next channel. Returns what happened. */
  async run(tenantId: string, messageId: string, reason: string, now = new Date()): Promise<string> {
    const found = await this.database.inTenant(tenantId, async (client) => {
      const message =
        (await client.query<MessageRow>(`SELECT *, compliance->'governor'->>'ref' AS governor_ref FROM messaging.messages WHERE id = $1`, [messageId])).rows[0] ??
        // M20-05: RCS (and later voice) messages live in channels.messages; "cannot receive RCS" counts as unreachable.
        (
          await client.query<MessageRow>(
            `SELECT id, brand_id, channel, category, contact_id, CASE WHEN failure ~ 'not_capable' THEN 'blocked' ELSE status END AS status, failure, NULL AS template_name, NULL AS campaign_id, NULL AS fallback_of, content->>'text' AS body,
                    CASE WHEN failure ~ 'not_capable' THEN jsonb_build_object('reasons', '[{"code":"recipient_address_missing"}]'::jsonb, 'pack', compliance->'pack') ELSE coalesce(compliance, '{}'::jsonb) END AS compliance,
                    compliance->'governor'->>'ref' AS governor_ref
               FROM channels.messages WHERE id = $1`,
            [messageId],
          )
        ).rows[0];
      if (!message) return null;
      const already = (await client.query('SELECT 1 FROM messaging.messages WHERE fallback_of = $1 LIMIT 1', [messageId])).rowCount;
      const rules = (await client.query<RuleRow>('SELECT * FROM channels.fallback_rules WHERE brand_id = $1 AND from_channel = $2 AND enabled ORDER BY position', [message.brand_id, message.channel])).rows;
      // The first message still holds its place under the cap (admitted, not released): the fallback is the same touch.
      const holds = message.governor_ref
        ? Boolean((await client.query(`SELECT 1 FROM channels.governor_ledger WHERE decision = 'allow' AND ref = $1 LIMIT 1`, [message.governor_ref])).rowCount)
        : false;
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]?.country ?? null;
      return { message, already: Boolean(already), rules, holds, country };
    });
    if (!found) return 'gone';
    const { message, rules, holds } = found;
    if (found.already) return 'already_sent';
    if (!message.contact_id) return 'no_contact';
    // Never after a compliance block (other than "no address on this channel"), an opt-out or a refused number.
    const codes = (message.compliance?.reasons ?? []).map((item) => item.code);
    const unreachable = message.status === 'blocked' && codes.length > 0 && codes.every((code) => code === 'recipient_address_missing');
    if (message.status === 'blocked' && !unreachable) return 'compliance_block';
    if (message.failure && REFUSED.test(message.failure)) return 'refused';
    const rule = rules.find((item) =>
      reason === 'timeout' ? item.after_minutes !== null && message.status === 'sent' : unreachable || reason === 'unreachable' ? item.on_unreachable : item.on_failed && message.status === 'failed',
    );
    if (!rule) return 'no_rule';
    if (!(SENDABLE as readonly string[]).includes(rule.to_channel)) return 'channel_not_sendable';
    // The category on the new channel, under the pack the first message was checked against.
    const category = fallbackCategory(message.category, rule.to_channel, this.packFor(message.compliance?.pack ?? null, found.country));
    if (!category) return 'category_not_mapped';
    // The wording: the one mapped to the first message's template, else (no template name) the rule's default.
    const mapped = message.template_name ? rule.sms_templates[message.template_name] : (rule.default_template ?? undefined);
    const text = mapped?.text ?? (rule.to_channel === 'sms' ? (message.channel === 'sms' || message.channel === 'rcs' ? message.body : null) : message.body);
    if (!text) return 'no_wording';
    const result = await this.sends.send(
      tenantId,
      {
        brandId: message.brand_id,
        channel: rule.to_channel as 'sms' | 'whatsapp',
        category,
        kind: 'campaign',
        contactId: message.contact_id,
        phone: null,
        text,
        language: null,
        template: null,
        dltTemplateId: rule.to_channel === 'sms' ? mapped?.dltTemplateId || null : null,
        campaignId: message.campaign_id,
        deferOutsideWindow: true,
        governorRef: `fallback:${message.id}`,
        sameTouch: holds,
        fallbackOf: { messageId: message.id, ruleId: rule.id },
      },
      null,
      'en',
      now,
    );
    if (result.status === 'deferred' && result.nextAllowedAt) {
      // Quiet hours or the promotional window: the same fallback, later (its own key: one per opening).
      await this.jobs.enqueue({ type: FALLBACK_JOB, tenantId, payload: { messageId: message.id, reason }, runAt: new Date(result.nextAllowedAt), idempotencyKey: `fallback:${message.id}:${result.nextAllowedAt}` });
      return 'deferred';
    }
    await this.database.inTenant(tenantId, (client) =>
      this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'messaging_message', id: message.id, label: `${message.channel} → ${rule.to_channel}` }, after: { fallback: rule.to_channel, reason, result: result.status, newMessage: result.messageId || null } }),
    );
    return result.status;
  }

  private packFor(code: string | null, companyCountry: string | null): LoadedPack | null {
    for (const candidate of [code, companyCountry]) {
      if (!candidate) continue;
      try {
        return this.packs.get(candidate);
      } catch {
        // Not a pack we hold: try the next.
      }
    }
    return null;
  }

  /** The loop: messages still "sent" after a timed rule's minutes get their fallback asked for. */
  private async timeouts(now = new Date()): Promise<void> {
    const companies = (await this.database.pool.query<{ id: string }>('SELECT channels.companies_with_timed_fallback() AS id')).rows.map((row) => row.id);
    for (const tenantId of companies) {
      try {
        await this.database.inTenant(tenantId, async (client) => {
          const { rows } = await client.query<{ id: string; brand_id: string; channel: string }>(
            `SELECT m.id, m.brand_id, m.channel FROM messaging.messages m JOIN channels.fallback_rules r ON r.brand_id = m.brand_id AND r.from_channel = m.channel AND r.enabled AND r.after_minutes IS NOT NULL
              WHERE m.status = 'sent' AND m.fallback_of IS NULL AND m.contact_id IS NOT NULL
                AND m.created_at < $1::timestamptz - make_interval(mins => r.after_minutes) AND m.created_at > $1::timestamptz - make_interval(mins => r.after_minutes) - interval '1 day'
                AND NOT EXISTS (SELECT 1 FROM messaging.messages f WHERE f.fallback_of = m.id)
              LIMIT 500`,
            [now],
          );
          for (const row of rows) await this.jobs.enqueue({ type: FALLBACK_JOB, tenantId, payload: { messageId: row.id, reason: 'timeout' }, idempotencyKey: `fallback:${row.id}` }, client);
        });
      } catch (error) {
        this.logger.warn(`fallback timeouts for a company failed (${(error as Error).name})`);
      }
    }
  }
}

function parseRule(body: unknown): Omit<FallbackRule, 'id'> {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const problems: { field: string; code: 'field_invalid' | 'field_required' | 'invalid_choice' }[] = [];
  const channel = (field: string) => {
    const value = input[field];
    if (!(FALLBACK_CHANNELS as readonly unknown[]).includes(value)) problems.push({ field, code: value === undefined ? 'field_required' : 'invalid_choice' });
    return value as FallbackChannel;
  };
  if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: input.brandId === undefined ? 'field_required' : 'field_invalid' });
  const fromChannel = channel('fromChannel');
  const toChannel = channel('toChannel');
  if (fromChannel && fromChannel === toChannel) problems.push({ field: 'toChannel', code: 'field_invalid' });
  const position = input.position ?? 1;
  if (typeof position !== 'number' || !Number.isInteger(position) || position < 1 || position > 20) problems.push({ field: 'position', code: 'field_invalid' });
  const flag = (field: string, fallback: boolean) => {
    const value = input[field] ?? fallback;
    if (typeof value !== 'boolean') problems.push({ field, code: 'field_invalid' });
    return value === true;
  };
  const onFailed = flag('onFailed', true);
  const onUnreachable = flag('onUnreachable', true);
  const enabled = flag('enabled', true);
  const after = input.afterMinutes ?? null;
  if (after !== null && (typeof after !== 'number' || !Number.isInteger(after) || after < 1 || after > 1440)) problems.push({ field: 'afterMinutes', code: 'field_invalid' });
  if (!onFailed && !onUnreachable && after === null) problems.push({ field: 'onFailed', code: 'field_required' });
  const smsTemplates: FallbackRule['smsTemplates'] = {};
  if (input.smsTemplates !== undefined && input.smsTemplates !== null) {
    if (typeof input.smsTemplates !== 'object' || Array.isArray(input.smsTemplates) || Object.keys(input.smsTemplates).length > 50) problems.push({ field: 'smsTemplates', code: 'field_invalid' });
    else
      for (const [name, value] of Object.entries(input.smsTemplates as Record<string, unknown>)) {
        const item = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
        const dlt = typeof item.dltTemplateId === 'string' ? item.dltTemplateId.trim() : '';
        const text = typeof item.text === 'string' ? item.text.trim() : '';
        if (!/^[a-z0-9_]{1,512}$/.test(name) || !/^[A-Za-z0-9-]{0,40}$/.test(dlt) || !text || text.length > 1000) problems.push({ field: `smsTemplates.${name}`, code: 'field_invalid' });
        else smsTemplates[name] = { dltTemplateId: dlt, text };
      }
  }
  let defaultTemplate: FallbackRule['defaultTemplate'] = null;
  if (input.defaultTemplate !== undefined && input.defaultTemplate !== null) {
    const item = (typeof input.defaultTemplate === 'object' && !Array.isArray(input.defaultTemplate) ? input.defaultTemplate : {}) as Record<string, unknown>;
    const dlt = typeof item.dltTemplateId === 'string' ? item.dltTemplateId.trim() : '';
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!/^[A-Za-z0-9-]{0,40}$/.test(dlt)) problems.push({ field: 'defaultTemplate.dltTemplateId', code: 'field_invalid' });
    else if (!text || text.length > 1000) problems.push({ field: 'defaultTemplate.text', code: text ? 'field_invalid' : 'field_required' });
    else defaultTemplate = { dltTemplateId: dlt, text };
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return { brandId: input.brandId as string, position: position as number, fromChannel, toChannel, onFailed, afterMinutes: after as number | null, onUnreachable, smsTemplates, defaultTemplate, enabled };
}

function flat(rule: FallbackRule): Record<string, string | number | boolean | null> {
  return {
    from: rule.fromChannel,
    to: rule.toChannel,
    position: rule.position,
    onFailed: rule.onFailed,
    afterMinutes: rule.afterMinutes,
    onUnreachable: rule.onUnreachable,
    smsTemplates: Object.entries(rule.smsTemplates).map(([name, item]) => `${name}:${item.dltTemplateId}`).join(', ') || null,
    defaultTemplate: rule.defaultTemplate ? rule.defaultTemplate.dltTemplateId || rule.defaultTemplate.text.slice(0, 40) : null,
    enabled: rule.enabled,
  };
}
