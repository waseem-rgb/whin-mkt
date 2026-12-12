// M26-01: per-person content blocks (WD-350). A brand's block has versions in priority order, each a
// rule (lifetime-value band, discount sensitivity, a product they are likely to want, a segment or
// list, language, best channel, next purchase, or the default, always last) and text in EN/AR/HI.
// The version is chosen per person at send time ({{block_<key>}} in an email, after the Compliance
// guard and the Send Governor passed it) or at open time (the SDK endpoint). People without
// profiling consent get the default and are not profiled; an always-on control group gets the
// default so the difference can be measured. Every real decision is logged with the time it took.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { parseSdkBody, type SdkMeta, sdkPerson, sdkSource } from '../cdp/sdk-person.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { DecisionsService, since } from './decisions.service.js';
import { loadPeople, loadPerson } from './person-context.js';
import { anonymous, blockAsText, type BlockText, chooseVariant, DEFAULT_CONTROL_PCT, HTTPS, KEY, LANGUAGES, type Language, MAX_CONTROL_PCT, MIN_CONTROL_PCT, type PersonContext, RULE_KINDS, RULE_VALUES, type Rule, type RuleKind, textIn, type Variant } from './personal-rules.js';

export type Status = 'draft' | 'live' | 'paused' | 'archived';
export const MOVES: Record<Status, Status[]> = { draft: ['live', 'archived'], live: ['paused', 'archived'], paused: ['live', 'archived'], archived: [] };
const SDK_ID = /^[A-Za-z0-9_.:@+-]{1,100}$/;

type BlockRow = {
  id: string;
  brand_id: string;
  key: string;
  name: string;
  variants: Variant[];
  control_pct: number;
  status: Status;
  created_at: Date;
  updated_at: Date;
};

export const blockView = (row: BlockRow) => ({
  id: row.id,
  brandId: row.brand_id,
  key: row.key,
  variable: `{{block_${row.key}}}`,
  name: row.name,
  variants: row.variants,
  controlPct: row.control_pct,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** Brand-limited people (Agency) see and change only their brands. */
export const visibleBrand = (company: CompanyContext, brandId: string | null) => !brandId || !company.brandIds || company.brandIds.includes(brandId);

/** The SDK's ids (any other value is ignored). */
export function sdkIds(body: Record<string, unknown>) {
  const pick = (value: unknown) => (typeof value === 'string' && SDK_ID.test(value) ? value : null);
  return { userId: pick(body.userId), anonymousId: pick(body.anonymousId), deviceId: pick(body.deviceId) };
}

/** Reads one language's text of a block or an offer (problems are added under `field`). */
export function readTexts(raw: unknown, field: string, problems: FieldProblem[], limits = { title: 80, text: 500 }): Partial<Record<Language, BlockText>> {
  const content: Partial<Record<Language, BlockText>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    problems.push({ field, code: 'field_required' });
    return content;
  }
  for (const [language, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(LANGUAGES as readonly string[]).includes(language)) {
      problems.push({ field: `${field}.${language}`, code: 'invalid_choice' });
      continue;
    }
    if (value === null) continue;
    const item = objectWithOnly(value, ['title', 'text', 'button', 'url', 'imageUrl']);
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!title && !text) continue;
    const button = typeof item.button === 'string' && item.button.trim() ? item.button.trim() : null;
    const link = (input: unknown, name: string) => {
      if (input === undefined || input === null || input === '') return null;
      if (typeof input !== 'string' || !HTTPS.test(input.trim()) || input.length > 500) {
        problems.push({ field: `${field}.${language}.${name}`, code: 'field_invalid' });
        return null;
      }
      return input.trim();
    };
    if (!title) problems.push({ field: `${field}.${language}.title`, code: 'field_required' });
    else if (title.length > limits.title) problems.push({ field: `${field}.${language}.title`, code: 'field_too_long' });
    if (text.length > limits.text) problems.push({ field: `${field}.${language}.text`, code: 'field_too_long' });
    if (button && button.length > 30) problems.push({ field: `${field}.${language}.button`, code: 'field_too_long' });
    const url = link(item.url, 'url');
    if (button && !url) problems.push({ field: `${field}.${language}.url`, code: 'field_required' });
    content[language as Language] = { title, text, button, url, imageUrl: link(item.imageUrl, 'imageUrl') };
  }
  if (!Object.keys(content).length) problems.push({ field: `${field}.en.title`, code: 'field_required' });
  return content;
}

export function readControl(value: unknown, current: number | null, problems: FieldProblem[]): number {
  if (value === undefined) return current ?? DEFAULT_CONTROL_PCT;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_CONTROL_PCT || value > MAX_CONTROL_PCT) {
    problems.push({ field: 'controlPct', code: 'field_invalid' });
    return current ?? DEFAULT_CONTROL_PCT;
  }
  return value;
}

/**
 * A person named by id or email (for previews and "Try for a person"), who must belong to the brand (when given);
 * a brand-limited person may name only people of their brands.
 */
export async function findContact(client: pg.PoolClient, company: CompanyContext, raw: unknown, brandId: string | null): Promise<string> {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) throw ApiError.invalidFields([{ field: 'contact', code: 'field_required' }]);
  const byId: boolean = isUuid(String(value));
  if (!byId && (!value.includes('@') || value.length > 254)) throw ApiError.invalidFields([{ field: 'contact', code: 'invalid_choice' }]);
  const found = (
    await client.query<{ id: string; brand_ids: string[] }>(
      `SELECT id, brand_ids FROM contacts.contacts WHERE ${byId ? 'id = $1' : 'lower(email) = lower($1)'} AND erased_at IS NULL AND merged_into IS NULL ORDER BY created_at LIMIT 1`,
      [value],
    )
  ).rows[0];
  if (!found || (brandId && !found.brand_ids.includes(brandId)) || (company.brandIds && !found.brand_ids.some((brand) => company.brandIds!.includes(brand)))) throw ApiError.invalidFields([{ field: 'contact', code: 'invalid_choice' }]);
  return found.id;
}

@Injectable()
export class BlocksService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
  ) {}

  /** GET /v1/personal/options: the brands, segments and lists a rule may name. */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows.filter((row) => visibleBrand(company, row.id));
      const audiences = (await client.query<{ id: string; name: string; kind: string }>(`SELECT id, name, kind FROM segments.segments WHERE status = 'active' ORDER BY name LIMIT 500`)).rows;
      return { brands, audiences, ruleKinds: RULE_KINDS, ruleValues: RULE_VALUES, can: { edit: can(company, 'content:edit'), preview: can(company, 'contacts:view'), train: can(company, 'scores:train') } };
    });
  }

  /** GET /v1/personal/blocks[?brandId=]. */
  async list(company: CompanyContext, brandId?: string) {
    if (brandId && !isUuid(brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (await client.query<BlockRow>(`SELECT * FROM personal.blocks WHERE ($1::uuid IS NULL OR brand_id = $1) AND status <> 'archived' ORDER BY updated_at DESC LIMIT 200`, [brandId ?? null])).rows;
      return { items: rows.filter((row) => visibleBrand(company, row.brand_id)).map(blockView) };
    });
  }

  private async read(client: pg.PoolClient, company: CompanyContext, body: unknown, partial: BlockRow | null) {
    const input = objectWithOnly(body, ['brandId', 'key', 'name', 'variants', 'controlPct']);
    const problems: FieldProblem[] = [];
    const brandId = partial ? partial.brand_id : typeof input.brandId === 'string' && isUuid(input.brandId) ? input.brandId : null;
    if (!brandId) problems.push({ field: 'brandId', code: 'field_required' });
    else if (!partial && (!visibleBrand(company, brandId) || !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    // The key is the email variable: fixed once made.
    const key = partial ? partial.key : typeof input.key === 'string' ? input.key.trim() : '';
    if (!partial && !KEY.test(key)) problems.push({ field: 'key', code: key ? 'field_invalid' : 'field_required' });
    const name = typeof input.name === 'string' ? input.name.trim() : (partial?.name ?? '');
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const controlPct = readControl(input.controlPct, partial?.control_pct ?? null, problems);
    const variants = input.variants === undefined && partial ? partial.variants : await this.readVariants(client, input.variants, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId: brandId!, key, name, controlPct, variants };
  }

  private async readVariants(client: pg.PoolClient, raw: unknown, problems: FieldProblem[]): Promise<Variant[]> {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > 12) {
      problems.push({ field: 'variants', code: 'field_invalid' });
      return [];
    }
    const out: Variant[] = [];
    const segmentIds: string[] = [];
    raw.forEach((value, index) => {
      const field = `variants.${index}`;
      const item = objectWithOnly(value, ['id', 'name', 'rule', 'content']);
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name) problems.push({ field: `${field}.name`, code: 'field_required' });
      else if (name.length > 80) problems.push({ field: `${field}.name`, code: 'field_too_long' });
      const rule = objectWithOnly(item.rule ?? {}, ['kind', 'value']);
      const kind = rule.kind as RuleKind;
      let ruleValue: string | null = null;
      if (typeof kind !== 'string' || !(RULE_KINDS as readonly string[]).includes(kind)) problems.push({ field: `${field}.rule.kind`, code: 'invalid_choice' });
      else if (kind !== 'default') {
        ruleValue = typeof rule.value === 'string' ? rule.value.trim() : '';
        const allowed = RULE_VALUES[kind];
        if (!ruleValue) problems.push({ field: `${field}.rule.value`, code: 'field_required' });
        else if (allowed && !allowed.includes(ruleValue)) problems.push({ field: `${field}.rule.value`, code: 'invalid_choice' });
        else if (kind === 'affinity' && ruleValue.length > 120) problems.push({ field: `${field}.rule.value`, code: 'field_too_long' });
        else if (kind === 'segment') {
          if (!isUuid(ruleValue)) problems.push({ field: `${field}.rule.value`, code: 'invalid_choice' });
          else segmentIds.push(ruleValue);
        }
      }
      // The default is the last version, and only the last.
      const last = index === raw.length - 1;
      if (last && kind !== 'default') problems.push({ field: `${field}.rule.kind`, code: 'personal_default_last' });
      if (!last && kind === 'default') problems.push({ field: `${field}.rule.kind`, code: 'personal_default_last' });
      const content = readTexts(item.content, `${field}.content`, problems);
      const id = typeof item.id === 'string' && /^[a-z0-9]{1,12}$/.test(item.id) && !out.some((other) => other.id === item.id) ? item.id : randomUUID().replace(/-/g, '').slice(0, 8);
      out.push({ id, name, rule: { kind, value: ruleValue } as Rule, content });
    });
    if (segmentIds.length) {
      const found = new Set((await client.query<{ id: string }>(`SELECT id FROM segments.segments WHERE id = ANY($1::uuid[]) AND status = 'active'`, [segmentIds])).rows.map((row) => row.id));
      out.forEach((variant, index) => {
        if (variant.rule.kind === 'segment' && !found.has(variant.rule.value!)) problems.push({ field: `variants.${index}.rule.value`, code: 'invalid_choice' });
      });
    }
    return out;
  }

  /** POST /v1/personal/blocks (content:edit). */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const value = await this.read(client, company, body, null);
      const taken = (await client.query(`SELECT 1 FROM personal.blocks WHERE brand_id = $1 AND key = $2`, [value.brandId, value.key])).rowCount;
      if (taken) throw new ApiError(409, 'personal_key_taken');
      const row = (
        await client.query<BlockRow>(`INSERT INTO personal.blocks (brand_id, key, name, variants, control_pct, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [
          value.brandId,
          value.key,
          value.name,
          JSON.stringify(value.variants),
          value.controlPct,
          company.userId,
        ])
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'personal_block', id: row.id, label: row.name }, after: { key: row.key, versions: row.variants.length, controlPct: row.control_pct, status: row.status } });
      return blockView(row);
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<BlockRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<BlockRow>('SELECT * FROM personal.blocks WHERE id = $1', [id])).rows[0];
    if (!row || !visibleBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  async get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => blockView(await this.row(client, company, id)));
  }

  /** PUT /v1/personal/blocks/:id (content:edit; an archived block is kept as it was). */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (before.status === 'archived') throw new ApiError(409, 'personal_archived');
      const value = await this.read(client, company, body, before);
      const row = (
        await client.query<BlockRow>(`UPDATE personal.blocks SET name = $2, variants = $3, control_pct = $4, updated_at = now() WHERE id = $1 RETURNING *`, [id, value.name, JSON.stringify(value.variants), value.controlPct])
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'personal_block', id, label: row.name },
        before: { name: before.name, versions: before.variants.map((item) => item.name).join(', '), controlPct: before.control_pct },
        after: { name: row.name, versions: row.variants.map((item) => item.name).join(', '), controlPct: row.control_pct },
      });
      return blockView(row);
    });
  }

  /** POST /v1/personal/blocks/:id/status { status } (content:edit). */
  async setStatus(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const status = objectWithOnly(body, ['status']).status as Status;
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (!MOVES[before.status].includes(status)) throw new ApiError(409, 'personal_status_not_allowed');
      const row = (await client.query<BlockRow>('UPDATE personal.blocks SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, status])).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'personal_block', id, label: row.name }, before: { status: before.status }, after: { status } });
      return blockView(row);
    });
  }

  /** GET /v1/personal/blocks/:id/preview?contact=<id or email> (contacts:view too): the version and why. */
  async preview(company: CompanyContext, id: string, contact: unknown) {
    if (!can(company, 'contacts:view') || !can(company, 'campaigns:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const block = await this.row(client, company, id);
      const contactId = await findContact(client, company, contact, block.brand_id);
      const person = await loadPerson(client, contactId);
      if (!person) throw ApiError.invalidFields([{ field: 'contact', code: 'invalid_choice' }]);
      const choice = chooseVariant(block, person, person.contactId);
      const text = textIn(choice.variant.content, person.language);
      return {
        version: { id: choice.variant.id, name: choice.variant.name, rule: choice.variant.rule },
        arm: choice.arm,
        reason: choice.reason,
        language: text?.language ?? null,
        text: text?.text ?? null,
        person: { profiling: person.profiling, clvBand: person.clvBand, discountBand: person.discountBand, favourite: person.favourite, bestChannel: person.bestChannel, nextPurchase: person.nextPurchase, language: person.language },
      };
    });
  }

  // ------------------------------------------------------------ deciding

  /** A brand's live block by key, or null. */
  private async liveBlock(client: pg.PoolClient, brandId: string, key: string): Promise<BlockRow | null> {
    return (await client.query<BlockRow>(`SELECT * FROM personal.blocks WHERE brand_id = $1 AND key = $2 AND status = 'live'`, [brandId, key])).rows[0] ?? null;
  }

  /**
   * Send time: the {{block_<key>}} values of the recipients (the email's language when the version
   * has it, else the person's, else English). A block that is not live gives nothing (the fallback).
   */
  async valuesForSend(client: pg.PoolClient, brandId: string, keys: string[], recipients: { contactId: string | null; ref: string }[], language: Language, now = new Date()): Promise<Map<string, Record<string, string>>> {
    const out = new Map<string, Record<string, string>>();
    if (!keys.length || !recipients.length) return out;
    const start = performance.now();
    const blocks = (await client.query<BlockRow>(`SELECT * FROM personal.blocks WHERE brand_id = $1 AND key = ANY($2::text[]) AND status = 'live'`, [brandId, keys])).rows;
    if (!blocks.length) return out;
    const people = await loadPeople(client, recipients.map((item) => item.contactId).filter((id): id is string => Boolean(id)));
    const base = since(start) / recipients.length;
    const log = [];
    for (const recipient of recipients) {
      const person = (recipient.contactId && people.get(recipient.contactId)) || anonymous(language);
      const values: Record<string, string> = {};
      for (const block of blocks) {
        const one = performance.now();
        const choice = chooseVariant(block, person, person.contactId || recipient.ref);
        const text = textIn(choice.variant.content, choice.variant.content[language] ? language : person.language);
        if (text) values[`block_${block.key}`] = blockAsText(text.text);
        if (person.contactId) log.push({ brandId, kind: 'block' as const, subjectId: block.id, contactId: person.contactId, arm: choice.arm, choice: choice.variant.id, channel: 'email' as const, context: { version: choice.variant.name.slice(0, 80) }, latencyMs: base + since(one) });
      }
      out.set(recipient.ref, values);
    }
    await this.decisions.log(client, log, now);
    return out;
  }

  /**
   * POST /v1/public/cdp/block { writeKey, key, userId? (server keys only), anonymousId?, deviceId?, language? }:
   * the version for this visitor at open time. A public key finds the person only from their own
   * visitor or device id; the answer carries only the block's text.
   */
  async fetch(raw: unknown, meta: SdkMeta, now = new Date()) {
    const start = performance.now();
    const body = objectWithOnly(parseSdkBody(raw), ['writeKey', 'key', 'userId', 'anonymousId', 'deviceId', 'language']);
    if (typeof body.key !== 'string' || !KEY.test(body.key)) throw ApiError.invalidFields([{ field: 'key', code: 'field_required' }]);
    const source = await sdkSource(this.database, body, meta, 'personal-block', 6000);
    if (!source.brand_id) return { block: null, reason: 'no_brand' };
    const key = body.key;
    return this.database.inTenant(source.tenant_id, async (client) => {
      const block = await this.liveBlock(client, source.brand_id!, key);
      if (!block) return { block: null };
      const who = await sdkPerson(client, this.config.authSecret, source, sdkIds(body));
      const requested = typeof body.language === 'string' && (LANGUAGES as readonly string[]).includes(body.language) ? (body.language as Language) : null;
      const person: PersonContext = (who.contactId && (await loadPerson(client, who.contactId))) || anonymous(requested ?? 'en');
      const choice = chooseVariant(block, person, person.contactId || who.device || 'visitor');
      const text = textIn(choice.variant.content, requested ?? person.language);
      const [decisionId] = await this.decisions.log(client, [{ brandId: block.brand_id, kind: 'block', subjectId: block.id, contactId: person.contactId || null, arm: choice.arm, choice: choice.variant.id, channel: 'sdk', latencyMs: since(start) }], now);
      if (!text) return { block: null };
      return { block: { decisionId, language: text.language, dir: text.language === 'ar' ? 'rtl' : 'ltr', ...text.text } };
    });
  }
}
