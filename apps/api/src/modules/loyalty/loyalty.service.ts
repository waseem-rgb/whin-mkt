// M15-01, M15-02, M15-03: the Loyalty screen. loyalty:view reads the programme, rules, tiers,
// rewards and the referral report (members' names and balances need contacts:view too; money needs
// budget:view); loyalty:edit changes rules, tiers and rewards, enrols members, redeems rewards, marks
// codes used and records referrals; loyalty:manage changes the programme's settings and points
// source, adjusts points and reviews flagged referrals. WD-205: one programme per company; Agency
// has no loyalty permission (balances are company-wide). Another company's rows are "not found".
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { LinksService } from '../tracking/links.service.js';
import { LoyaltyEngine, type Mail } from './loyalty-engine.service.js';
import { DISCOUNT_CODE, localDate, newDiscountCode, REFERRAL_CODE, textIn, toScaled } from './loyalty-rules.js';
import { balanceOf, creditExpiry, ensureMember, financeConnected, loadProgramme, loadTiers, type ProgrammeRow, post, refreshTier, tierPoints } from './loyalty-store.js';

type Texts = Record<string, string>;
const LANGS = ['en', 'ar', 'hi'];

/** {"en": "...", "ar": "..."}: at least one language, each within `max` characters. */
function readTexts(value: unknown, field: string, problems: FieldProblem[], max: number, required = true): Texts {
  const out: Texts = {};
  if (value !== undefined && value !== null && (typeof value !== 'object' || Array.isArray(value))) {
    problems.push({ field, code: 'field_invalid' });
    return out;
  }
  for (const [key, text] of Object.entries((value as Record<string, unknown>) ?? {})) {
    if (!LANGS.includes(key) || typeof text !== 'string') {
      problems.push({ field, code: 'field_invalid' });
      return out;
    }
    const trimmed = text.trim();
    if (trimmed.length > max) problems.push({ field, code: 'field_too_long' });
    else if (trimmed) out[key] = trimmed;
  }
  if (required && Object.keys(out).length === 0) problems.push({ field, code: 'field_required' });
  return out;
}

function readInt(value: unknown, field: string, problems: FieldProblem[], min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    problems.push({ field, code: 'field_invalid' });
    return undefined;
  }
  return value;
}

function readMoney(value: unknown, field: string, problems: FieldProblem[], nullable = true): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') {
    if (!nullable) problems.push({ field, code: 'field_required' });
    return null;
  }
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d{1,12}(\.\d{1,2})?$/.test(text.trim())) {
    problems.push({ field, code: 'field_invalid' });
    return undefined;
  }
  return text.trim();
}

function readMultiplier(value: unknown, field: string, problems: FieldProblem[]): string | undefined {
  if (value === undefined) return undefined;
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d{1,2}(\.\d{1,2})?$/.test(text) || Number(text) < 1 || Number(text) > 10) {
    problems.push({ field, code: 'field_invalid' });
    return undefined;
  }
  return text;
}

function readDate(value: unknown, field: string, problems: FieldProblem[]): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    problems.push({ field, code: 'field_invalid' });
    return undefined;
  }
  return new Date(value);
}

/** A decimal string with two places ("1499" → "1499.00", "1499.5000" → "1499.50"). */
const money2 = (value: string | null): string | null => {
  if (value === null) return null;
  const [whole, fraction = ''] = value.split('.');
  return `${whole}.${(fraction + '00').slice(0, 2)}`;
};

@Injectable()
export class LoyaltyService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(LoyaltyEngine) private readonly engine: LoyaltyEngine,
    @Inject(LinksService) private readonly links: LinksService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async programmeOrFail(client: pg.PoolClient, lock = false): Promise<ProgrammeRow> {
    const programme = await loadProgramme(client, lock);
    if (!programme) throw new ApiError(409, 'loyalty_no_programme');
    return programme;
  }

  referralPage(code: string): string {
    return `${this.config.webOrigin}/ref/${code}`;
  }

  private programmeView(p: ProgrammeRow) {
    return {
      id: p.id,
      name: p.name,
      status: p.status,
      brand: { id: p.brand_id, name: p.brand_name },
      source: p.source,
      sourceSince: p.source_since.toISOString(),
      expiryKind: p.expiry_kind,
      expiryMonths: p.expiry_months,
      warnDays: p.warn_days,
      tierPeriodMonths: p.tier_period_months,
      referral: { enabled: p.referral_enabled, referrerPoints: p.referrer_points, friendPoints: p.friend_points, refundDays: p.referral_refund_days, dailyLimit: p.referral_daily_limit, yearlyCap: p.referral_yearly_cap },
      currency: p.currency,
      timeZone: p.time_zone,
      lastDailyRun: p.daily_run_on,
    };
  }

  // ------------------------------------------------------------------ overview

  /** GET /v1/loyalty: the programme, KPIs, tiers, earn rules and rewards. */
  async overview(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await loadProgramme(client);
      const brands = (await client.query<{ id: string; name: string; default_language: string }>(`SELECT id, name, default_language FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows;
      const finance = await financeConnected(client);
      const can_ = { edit: can(company, 'loyalty:edit'), manage: can(company, 'loyalty:manage'), seeMembers: can(company, 'contacts:view'), seeMoney: can(company, 'budget:view') };
      if (!programme) return { programme: null, financeConnected: finance, brands: brands.map((b) => ({ id: b.id, name: b.name, defaultLanguage: b.default_language })), can: can_, kpis: null, tiers: [], rules: [], rewards: [] };
      const kpis = (
        await client.query<{ members: number; active: number; outstanding: number; issued: number; redeemed: number; rewarded: number; flagged: number }>(
          `SELECT (SELECT count(*)::int FROM loyalty.members WHERE status = 'active') AS members,
                  (SELECT count(DISTINCT member_id)::int FROM loyalty.ledger WHERE kind IN ('earn', 'redeem', 'referral') AND created_at > $1::timestamptz - interval '90 days') AS active,
                  (SELECT coalesce(sum(l.points), 0)::int FROM loyalty.ledger l JOIN loyalty.members m ON m.id = l.member_id WHERE m.status = 'active') AS outstanding,
                  (SELECT coalesce(sum(points), 0)::int FROM loyalty.ledger WHERE kind IN ('earn', 'referral') AND created_at > $1::timestamptz - interval '30 days') AS issued,
                  (SELECT coalesce(-sum(points), 0)::int FROM loyalty.ledger WHERE kind = 'redeem' AND created_at > $1::timestamptz - interval '30 days') AS redeemed,
                  (SELECT count(*)::int FROM loyalty.referrals WHERE status = 'rewarded') AS rewarded,
                  (SELECT count(*)::int FROM loyalty.referrals WHERE status = 'flagged') AS flagged`,
          [now],
        )
      ).rows[0]!;
      const tiers = (
        await client.query<{ id: string; name: Texts; min_points: number; multiplier: string; benefits: Texts; members: number }>(
          `SELECT t.id, t.name, t.min_points, t.multiplier::text, t.benefits, (SELECT count(*)::int FROM loyalty.members m WHERE m.tier_id = t.id AND m.status = 'active') AS members
             FROM loyalty.tiers t WHERE t.status = 'active' ORDER BY t.min_points`,
        )
      ).rows.map((row) => ({ id: row.id, name: row.name, minPoints: row.min_points, multiplier: row.multiplier, benefits: row.benefits, members: row.members }));
      const rules = (
        await client.query<{ id: string; name: string; kind: string; points: number; per_amount: string | null; min_amount: string | null; max_amount: string | null; match_field: string | null; match_text: string | null; multiplier: string; active: boolean }>(
          `SELECT id, name, kind, points, per_amount::text, min_amount::text, max_amount::text, match_field, match_text, multiplier::text, active FROM loyalty.earn_rules ORDER BY position, created_at`,
        )
      ).rows.map((row) => ({ id: row.id, name: row.name, kind: row.kind, points: row.points, perAmount: row.per_amount, minAmount: row.min_amount, maxAmount: row.max_amount, matchField: row.match_field, matchText: row.match_text, multiplier: row.multiplier, active: row.active }));
      const rewards = await this.rewardRows(client, now);
      return { programme: this.programmeView(programme), financeConnected: finance, brands: brands.map((b) => ({ id: b.id, name: b.name, defaultLanguage: b.default_language })), can: can_, kpis, tiers, rules, rewards };
    });
  }

  private async rewardRows(client: pg.PoolClient, now: Date) {
    const rows = (
      await client.query<{ id: string; name: Texts; description: Texts; points_cost: number; kind: string; value: string; currency: string; stock: number | null; valid_from: Date | null; valid_until: Date | null; code_valid_days: number; min_tier_id: string | null; status: string; redeemed: number }>(
        `SELECT r.id, r.name, r.description, r.points_cost, r.kind, r.value::text, r.currency, r.stock, r.valid_from, r.valid_until, r.code_valid_days, r.min_tier_id, r.status,
                (SELECT count(*)::int FROM loyalty.redemptions d WHERE d.reward_id = r.id AND d.status <> 'cancelled') AS redeemed
           FROM loyalty.rewards r ORDER BY r.status, r.position, r.points_cost`,
      )
    ).rows;
    return rows.map((row) => {
      const stockLeft = row.stock === null ? null : Math.max(0, row.stock - row.redeemed);
      const state = row.status === 'archived' ? 'archived' : row.valid_from && row.valid_from > now ? 'scheduled' : row.valid_until && row.valid_until <= now ? 'ended' : stockLeft === 0 ? 'out_of_stock' : 'active';
      return { id: row.id, name: row.name, description: row.description, pointsCost: row.points_cost, kind: row.kind, value: money2(row.value), currency: row.currency, stock: row.stock, stockLeft, validFrom: row.valid_from?.toISOString() ?? null, validUntil: row.valid_until?.toISOString() ?? null, codeValidDays: row.code_valid_days, minTierId: row.min_tier_id, status: row.status, state, redeemed: row.redeemed };
    });
  }

  // ------------------------------------------------------------------ programme settings

  /** PUT /v1/loyalty/programme (loyalty:manage): creates the programme or changes its settings. */
  async saveProgramme(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['name', 'brandId', 'status', 'expiryKind', 'expiryMonths', 'warnDays', 'tierPeriodMonths', 'referral']);
    const problems: FieldProblem[] = [];
    const name = input.name === undefined ? undefined : readTexts(input.name, 'name', problems, 120);
    if (input.status !== undefined && !['active', 'paused'].includes(input.status as string)) problems.push({ field: 'status', code: 'invalid_choice' });
    if (input.expiryKind !== undefined && !['none', 'rolling', 'fixed'].includes(input.expiryKind as string)) problems.push({ field: 'expiryKind', code: 'invalid_choice' });
    const expiryMonths = readInt(input.expiryMonths, 'expiryMonths', problems, 1, 60);
    const warnDays = readInt(input.warnDays, 'warnDays', problems, 0, 90);
    const tierPeriod = readInt(input.tierPeriodMonths, 'tierPeriodMonths', problems, 1, 36);
    const referral = input.referral === undefined ? {} : objectWithOnly(input.referral, ['enabled', 'referrerPoints', 'friendPoints', 'refundDays', 'dailyLimit', 'yearlyCap']);
    if (referral.enabled !== undefined && typeof referral.enabled !== 'boolean') problems.push({ field: 'referral.enabled', code: 'field_invalid' });
    const referrerPoints = readInt(referral.referrerPoints, 'referral.referrerPoints', problems, 0, 1_000_000);
    const friendPoints = readInt(referral.friendPoints, 'referral.friendPoints', problems, 0, 1_000_000);
    const refundDays = readInt(referral.refundDays, 'referral.refundDays', problems, 0, 365);
    const dailyLimit = readInt(referral.dailyLimit, 'referral.dailyLimit', problems, 1, 1000);
    const yearlyCap = readInt(referral.yearlyCap, 'referral.yearlyCap', problems, 1, 10_000);
    return this.database.inTenant(company.tenantId, async (client) => {
      let brandId: string | undefined;
      if (input.brandId !== undefined) {
        const brand = isUuid(input.brandId) ? (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rows[0] : undefined;
        if (!brand) problems.push({ field: 'brandId', code: 'invalid_choice' });
        else brandId = brand.id;
      }
      const existing = await loadProgramme(client, true);
      if (!existing) {
        if (!name) problems.push({ field: 'name', code: 'field_required' });
        if (!brandId && input.brandId === undefined) problems.push({ field: 'brandId', code: 'field_required' });
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      const values: Record<string, unknown> = {
        name: name ? JSON.stringify(name) : undefined,
        brand_id: brandId,
        status: input.status,
        expiry_kind: input.expiryKind,
        expiry_months: expiryMonths,
        warn_days: warnDays,
        tier_period_months: tierPeriod,
        referral_enabled: referral.enabled,
        referrer_points: referrerPoints,
        friend_points: friendPoints,
        referral_refund_days: refundDays,
        referral_daily_limit: dailyLimit,
        referral_yearly_cap: yearlyCap,
      };
      const set = Object.entries(values).filter(([, value]) => value !== undefined);
      if (!existing) {
        const columns = set.map(([key]) => key);
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO loyalty.programmes (${[...columns, 'created_by', 'updated_by'].join(', ')}) VALUES (${[...columns, 'created_by', 'updated_by'].map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
          [...set.map(([, value]) => value), company.userId, company.userId],
        );
        await this.audit.record(client, { action: 'create', record: { type: 'loyalty_programme', id: rows[0]!.id }, after: Object.fromEntries(set.filter(([key]) => key !== 'name').map(([key, value]) => [key, value as string | number | boolean])) });
      } else if (set.length) {
        await client.query(`UPDATE loyalty.programmes SET ${set.map(([key], i) => `${key} = $${i + 2}`).join(', ')}, updated_by = $${set.length + 2}, updated_at = now() WHERE id = $1`, [existing.id, ...set.map(([, value]) => value), company.userId]);
        await this.audit.record(client, { action: 'update', record: { type: 'loyalty_programme', id: existing.id }, after: Object.fromEntries(set.filter(([key]) => key !== 'name').map(([key, value]) => [key, value as string | number | boolean])) });
      }
      return this.programmeView((await loadProgramme(client))!);
    });
  }

  /**
   * POST /v1/loyalty/programme/source { source } (loyalty:manage). WD-206: one source at a time.
   * Purchases recorded so far are counted first; from now on only the new source's documents dated
   * from now earn (the cut-over), so nothing counts twice. WHIN-Finance must be connected.
   */
  async switchSource(company: CompanyContext, body: unknown, now = new Date()) {
    const { source } = objectWithOnly(body, ['source']);
    if (source !== 'mkt' && source !== 'finance') throw ApiError.invalidFields([{ field: 'source', code: 'invalid_choice' }]);
    const mails: Mail[] = [];
    // One transaction, the programme locked: the catch-up with WHIN-MKT purchases recorded before
    // the switch and the switch itself (no purchase falls between the two).
    const view = await this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client, true);
      if (programme.source === source) return this.programmeView(programme);
      if (source === 'finance' && !(await financeConnected(client))) throw new ApiError(409, 'loyalty_finance_not_connected');
      for (let batch = 0, cursor = programme.mkt_cursor; batch < 50; batch++) {
        await this.engine.processMkt(client, now, mails);
        const next = (await loadProgramme(client))!.mkt_cursor;
        if (next === cursor) break;
        cursor = next;
      }
      await client.query(`UPDATE loyalty.programmes SET source = $2, source_since = $3, finance_cursors = CASE WHEN $2 = 'finance' THEN '{}'::jsonb ELSE finance_cursors END, updated_by = $4, updated_at = $3 WHERE id = $1`, [programme.id, source, now, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'loyalty_programme', id: programme.id }, before: { source: programme.source }, after: { source, cutOver: now.toISOString() } });
      return this.programmeView((await loadProgramme(client))!);
    });
    await this.engine.sendAll(company.tenantId, mails, now);
    return view;
  }

  /** POST /v1/loyalty/run (loyalty:manage): the worker's run now, the daily part included. */
  async runNow(company: CompanyContext, now = new Date()) {
    const result = await this.engine.runCompany(company.tenantId, now);
    const mails: Mail[] = [];
    const expired = await this.database.inTenant(company.tenantId, (client) => this.engine.daily(client, now, mails, true));
    await this.engine.sendAll(company.tenantId, mails, now);
    return { ...result, expired: result.expired + expired };
  }

  // ------------------------------------------------------------------ tiers, rules, rewards

  /** POST / PUT /v1/loyalty/tiers(/:id) { name, minPoints, multiplier, benefits, status } (loyalty:edit). */
  async saveTier(company: CompanyContext, id: string | null, body: unknown) {
    const input = objectWithOnly(body, ['name', 'minPoints', 'multiplier', 'benefits', 'status']);
    const problems: FieldProblem[] = [];
    const name = readTexts(input.name, 'name', problems, 60);
    const minPoints = readInt(input.minPoints, 'minPoints', problems, 0, 100_000_000);
    if (minPoints === undefined && !problems.some((p) => p.field === 'minPoints')) problems.push({ field: 'minPoints', code: 'field_required' });
    const multiplier = readMultiplier(input.multiplier ?? '1', 'multiplier', problems);
    const benefits = readTexts(input.benefits ?? {}, 'benefits', problems, 600, false);
    if (input.status !== undefined && !['active', 'archived'].includes(input.status as string)) problems.push({ field: 'status', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      if (id !== null && (!isUuid(id) || !(await client.query('SELECT 1 FROM loyalty.tiers WHERE id = $1', [id])).rowCount)) throw ApiError.notFound();
      const status = (input.status as string | undefined) ?? 'active';
      if (status === 'active' && (await client.query(`SELECT 1 FROM loyalty.tiers WHERE min_points = $1 AND status = 'active' AND id <> coalesce($2::uuid, '00000000-0000-0000-0000-000000000000')`, [minPoints, id])).rowCount) {
        throw ApiError.invalidFields([{ field: 'minPoints', code: 'loyalty_tier_points_taken' }]);
      }
      let tierId = id;
      if (id === null) {
        tierId = (await client.query<{ id: string }>(`INSERT INTO loyalty.tiers (name, min_points, multiplier, benefits, status) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [JSON.stringify(name), minPoints, multiplier, JSON.stringify(benefits), status])).rows[0]!.id;
      } else {
        await client.query(`UPDATE loyalty.tiers SET name = $2, min_points = $3, multiplier = $4, benefits = $5, status = $6, updated_at = now() WHERE id = $1`, [id, JSON.stringify(name), minPoints, multiplier, JSON.stringify(benefits), status]);
      }
      await this.audit.record(client, { action: id ? 'update' : 'create', record: { type: 'loyalty_tier', id: tierId, label: textIn(name, 'en') }, after: { minPoints: minPoints!, multiplier: multiplier!, status } });
      // Members move to the tier their points now say (quietly: messages go for earned moves only).
      void programme;
      await this.refreshTiers(client, new Date());
      return { id: tierId };
    });
  }

  /** POST / PUT /v1/loyalty/rules(/:id) (loyalty:edit). */
  async saveRule(company: CompanyContext, id: string | null, body: unknown) {
    const input = objectWithOnly(body, ['name', 'kind', 'points', 'perAmount', 'minAmount', 'maxAmount', 'matchField', 'matchText', 'multiplier', 'active', 'position']);
    const problems: FieldProblem[] = [];
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const kind = input.kind;
    if (kind !== 'amount' && kind !== 'product') problems.push({ field: 'kind', code: 'invalid_choice' });
    const points = readInt(input.points ?? 0, 'points', problems, 0, 1_000_000) ?? 0;
    const perAmount = readMoney(input.perAmount, 'perAmount', problems) ?? null;
    const minAmount = readMoney(input.minAmount, 'minAmount', problems) ?? null;
    const maxAmount = readMoney(input.maxAmount, 'maxAmount', problems) ?? null;
    const multiplier = readMultiplier(input.multiplier ?? '1', 'multiplier', problems) ?? '1';
    const matchField = input.matchField ?? null;
    const matchText = typeof input.matchText === 'string' ? input.matchText.trim() : null;
    const position = readInt(input.position ?? 0, 'position', problems, 0, 1000) ?? 0;
    if (input.active !== undefined && typeof input.active !== 'boolean') problems.push({ field: 'active', code: 'field_invalid' });
    if (kind === 'amount') {
      if (!perAmount || (toScaled(perAmount) ?? 0n) <= 0n) problems.push({ field: 'perAmount', code: 'field_required' });
      if (points <= 0) problems.push({ field: 'points', code: 'field_required' });
      if (minAmount !== null && maxAmount !== null && (toScaled(maxAmount) ?? 0n) <= (toScaled(minAmount) ?? 0n)) problems.push({ field: 'maxAmount', code: 'field_invalid' });
    }
    if (kind === 'product') {
      if (matchField !== 'item' && matchField !== 'category') problems.push({ field: 'matchField', code: 'invalid_choice' });
      if (!matchText) problems.push({ field: 'matchText', code: 'field_required' });
      else if (matchText.length > 120) problems.push({ field: 'matchText', code: 'field_too_long' });
      if (points <= 0 && Number(multiplier) <= 1) problems.push({ field: 'points', code: 'field_required' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.programmeOrFail(client);
      if (id !== null && (!isUuid(id) || !(await client.query('SELECT 1 FROM loyalty.earn_rules WHERE id = $1', [id])).rowCount)) throw ApiError.notFound();
      const values = [name, kind, points, kind === 'amount' ? perAmount : null, kind === 'amount' ? minAmount : null, kind === 'amount' ? maxAmount : null, kind === 'product' ? matchField : null, kind === 'product' ? matchText : null, kind === 'product' ? multiplier : '1', input.active ?? true, position];
      let ruleId = id;
      if (id === null) {
        ruleId = (await client.query<{ id: string }>(`INSERT INTO loyalty.earn_rules (name, kind, points, per_amount, min_amount, max_amount, match_field, match_text, multiplier, active, position, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12) RETURNING id`, [...values, company.userId])).rows[0]!.id;
      } else {
        await client.query(`UPDATE loyalty.earn_rules SET name = $2, kind = $3, points = $4, per_amount = $5, min_amount = $6, max_amount = $7, match_field = $8, match_text = $9, multiplier = $10, active = $11, position = $12, updated_by = $13, updated_at = now() WHERE id = $1`, [id, ...values, company.userId]);
      }
      await this.audit.record(client, { action: id ? 'update' : 'create', record: { type: 'loyalty_rule', id: ruleId, label: name }, after: { kind: kind as string, points, perAmount, minAmount, maxAmount, matchField: matchField as string | null, matchText, multiplier, active: (input.active as boolean | undefined) ?? true } });
      return { id: ruleId };
    });
  }

  /** POST / PUT /v1/loyalty/rewards(/:id) (loyalty:edit). */
  async saveReward(company: CompanyContext, id: string | null, body: unknown) {
    const input = objectWithOnly(body, ['name', 'description', 'pointsCost', 'kind', 'value', 'stock', 'validFrom', 'validUntil', 'codeValidDays', 'minTierId', 'status', 'position']);
    const problems: FieldProblem[] = [];
    const name = readTexts(input.name, 'name', problems, 120);
    const description = readTexts(input.description ?? {}, 'description', problems, 600, false);
    const pointsCost = readInt(input.pointsCost, 'pointsCost', problems, 1, 100_000_000);
    if (input.pointsCost === undefined) problems.push({ field: 'pointsCost', code: 'field_required' });
    if (input.kind !== 'percent' && input.kind !== 'fixed') problems.push({ field: 'kind', code: 'invalid_choice' });
    const value = readMoney(input.value, 'value', problems, false);
    if (input.value === undefined) problems.push({ field: 'value', code: 'field_required' });
    else if (value && ((toScaled(value) ?? 0n) <= 0n || (input.kind === 'percent' && Number(value) > 100))) problems.push({ field: 'value', code: 'field_invalid' });
    const stock = input.stock === null ? null : readInt(input.stock, 'stock', problems, 0, 10_000_000);
    const validFrom = readDate(input.validFrom, 'validFrom', problems) ?? null;
    const validUntil = readDate(input.validUntil, 'validUntil', problems) ?? null;
    if (validFrom && validUntil && validUntil <= validFrom) problems.push({ field: 'validUntil', code: 'field_invalid' });
    const codeValidDays = readInt(input.codeValidDays ?? 90, 'codeValidDays', problems, 1, 730);
    if (input.status !== undefined && !['active', 'archived'].includes(input.status as string)) problems.push({ field: 'status', code: 'invalid_choice' });
    if (input.minTierId !== undefined && input.minTierId !== null && !isUuid(input.minTierId)) problems.push({ field: 'minTierId', code: 'invalid_choice' });
    const position = readInt(input.position ?? 0, 'position', problems, 0, 1000) ?? 0;
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      if (id !== null && (!isUuid(id) || !(await client.query('SELECT 1 FROM loyalty.rewards WHERE id = $1', [id])).rowCount)) throw ApiError.notFound();
      const minTierId = (input.minTierId as string | null | undefined) ?? null;
      if (minTierId && !(await client.query(`SELECT 1 FROM loyalty.tiers WHERE id = $1 AND status = 'active'`, [minTierId])).rowCount) throw ApiError.invalidFields([{ field: 'minTierId', code: 'invalid_choice' }]);
      const status = (input.status as string | undefined) ?? 'active';
      const values = [JSON.stringify(name), JSON.stringify(description), pointsCost, input.kind, value, programme.currency, stock ?? null, validFrom, validUntil, codeValidDays, minTierId, status, position];
      let rewardId = id;
      if (id === null) {
        rewardId = (await client.query<{ id: string }>(`INSERT INTO loyalty.rewards (name, description, points_cost, kind, value, currency, stock, valid_from, valid_until, code_valid_days, min_tier_id, status, position, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14) RETURNING id`, [...values, company.userId])).rows[0]!.id;
      } else {
        await client.query(`UPDATE loyalty.rewards SET name = $2, description = $3, points_cost = $4, kind = $5, value = $6, currency = $7, stock = $8, valid_from = $9, valid_until = $10, code_valid_days = $11, min_tier_id = $12, status = $13, position = $14, updated_by = $15, updated_at = now() WHERE id = $1`, [id, ...values, company.userId]);
      }
      await this.audit.record(client, { action: id ? 'update' : 'create', record: { type: 'loyalty_reward', id: rewardId, label: textIn(name, 'en') }, after: { pointsCost: pointsCost!, kind: input.kind as string, value: `${value}`, stock: stock ?? null, status } });
      return { id: rewardId };
    });
  }

  // ------------------------------------------------------------------ members

  /** GET /v1/loyalty/members?q=&tier= (loyalty:view + contacts:view). */
  async members(company: CompanyContext, query: Record<string, unknown>, now = new Date()) {
    // Agency sees contacts but not the company-wide programme (WD-205): there is none for them.
    if (!can(company, 'loyalty:view')) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      const params: unknown[] = [new Date(now.getTime() + Math.max(programme.warn_days, 30) * 86_400_000)];
      const where: string[] = [];
      const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
      if (q) {
        params.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, q.toUpperCase());
        where.push(`(c.display_name ILIKE $${params.length - 1} OR c.email ILIKE $${params.length - 1} OR m.referral_code = $${params.length})`);
      }
      if (isUuid(query.tier)) {
        params.push(query.tier);
        where.push(`m.tier_id = $${params.length}`);
      }
      const { rows } = await client.query<{ id: string; contact_id: string; display_name: string; email: string | null; status: string; tier_id: string | null; joined_at: Date; balance: number; expiring: number; last_at: Date | null }>(
        `SELECT m.id, m.contact_id, c.display_name, c.email, m.status, m.tier_id, m.joined_at,
                coalesce(sum(l.points), 0)::int AS balance,
                greatest(0, coalesce(sum(CASE WHEN l.points > 0 AND l.expires_at <= $1 THEN l.points ELSE 0 END), 0) + coalesce(sum(CASE WHEN l.points < 0 THEN l.points ELSE 0 END), 0))::int AS expiring,
                max(l.created_at) AS last_at
           FROM loyalty.members m JOIN contacts.contacts c ON c.id = m.contact_id LEFT JOIN loyalty.ledger l ON l.member_id = m.id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          GROUP BY m.id, c.display_name, c.email ORDER BY (m.status = 'active') DESC, balance DESC, m.joined_at LIMIT 500`,
        params,
      );
      return {
        items: rows.map((row) => ({ id: row.id, contactId: row.contact_id, name: row.display_name, email: row.email, status: row.status, tierId: row.tier_id, joinedAt: row.joined_at.toISOString(), balance: row.balance, expiringSoon: programme.expiry_kind === 'fixed' ? row.expiring : null, lastActivityAt: row.last_at?.toISOString() ?? null })),
      };
    });
  }

  private async memberRow(client: pg.PoolClient, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<{ id: string; contact_id: string; status: string; tier_id: string | null; joined_at: Date; joined_via: string; referral_code: string | null; referral_short_url: string | null; display_name: string; email: string | null }>(
      `SELECT m.id, m.contact_id, m.status, m.tier_id, m.joined_at, m.joined_via, m.referral_code, m.referral_short_url, c.display_name, c.email FROM loyalty.members m JOIN contacts.contacts c ON c.id = m.contact_id WHERE m.id = $1`,
      [id],
    )).rows[0];
    if (!row) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/loyalty/members/:id: balance, tier, the ledger, redemptions, messages and referrals. */
  async member(company: CompanyContext, id: string, now = new Date()) {
    if (!can(company, 'loyalty:view')) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      const row = await this.memberRow(client, id);
      const tiers = await loadTiers(client);
      const points = await tierPoints(client, id, programme.tier_period_months, now);
      const tier = tiers.find((one) => one.id === row.tier_id) ?? null;
      const next = tiers.find((one) => one.minPoints > (tier?.minPoints ?? -1) && one.id !== tier?.id) ?? null;
      const ledger = (await client.query<{ id: string; kind: string; points: number; source: string; source_ref: string | null; note: string | null; amount: string | null; currency: string | null; expires_at: Date | null; created_at: Date }>(
        `SELECT id, kind, points, source, source_ref, note, amount::text, currency, expires_at, created_at FROM loyalty.ledger WHERE member_id = $1 ORDER BY seq DESC LIMIT 100`,
        [id],
      )).rows;
      const redemptions = (await client.query<{ id: string; reward_name: Texts; points: number; kind: string; value: string; currency: string; delivery: string; code: string | null; credit_note_number: string | null; status: string; expires_at: Date | null; used_at: Date | null; created_at: Date; created_by_name: string }>(
        `SELECT r.id, w.name AS reward_name, r.points, r.kind, r.value::text, r.currency, r.delivery, r.code, r.credit_note_number, r.status, r.expires_at, r.used_at, r.created_at, r.created_by_name
           FROM loyalty.redemptions r JOIN loyalty.rewards w ON w.id = r.reward_id WHERE r.member_id = $1 ORDER BY r.created_at DESC LIMIT 50`,
        [id],
      )).rows;
      const messages = (await client.query<{ id: string; kind: string; status: string; reasons: { code: string }[]; created_at: Date }>(`SELECT id, kind, status, reasons, created_at FROM loyalty.messages WHERE member_id = $1 ORDER BY created_at DESC LIMIT 30`, [id])).rows;
      const referrals = (await client.query<{ id: string; status: string; flags: string[]; via: string; friend_name: string; created_at: Date }>(
        `SELECT r.id, r.status, r.flags, r.via, c.display_name AS friend_name, r.created_at FROM loyalty.referrals r JOIN contacts.contacts c ON c.id = r.friend_contact_id WHERE r.referrer_member_id = $1 ORDER BY r.created_at DESC LIMIT 50`,
        [id],
      )).rows;
      const referredBy = (await client.query<{ member_id: string; name: string; status: string }>(
        `SELECT r.referrer_member_id AS member_id, c.display_name AS name, r.status FROM loyalty.referrals r JOIN loyalty.members m ON m.id = r.referrer_member_id JOIN contacts.contacts c ON c.id = m.contact_id WHERE r.friend_contact_id = $1`,
        [row.contact_id],
      )).rows[0];
      return {
        id: row.id,
        contact: { id: row.contact_id, name: row.display_name, email: row.email },
        status: row.status,
        joinedAt: row.joined_at.toISOString(),
        joinedVia: row.joined_via,
        balance: await balanceOf(client, id),
        tier: tier ? { id: tier.id, name: tier.name, multiplier: tier.multiplier, benefits: tier.benefits } : null,
        tierPoints: points,
        nextTier: next ? { id: next.id, name: next.name, pointsNeeded: Math.max(0, next.minPoints - points) } : null,
        referral: { code: row.referral_code, pageUrl: row.referral_code ? this.referralPage(row.referral_code) : null, shortUrl: row.referral_short_url },
        referredBy: referredBy ? { memberId: referredBy.member_id, name: referredBy.name, status: referredBy.status } : null,
        ledger: ledger.map((entry) => ({ id: entry.id, kind: entry.kind, points: entry.points, source: entry.source, sourceRef: entry.source_ref, note: entry.note, amount: can(company, 'budget:view') && entry.amount && entry.currency ? { amount: money2(entry.amount), currency: entry.currency } : null, expiresAt: entry.expires_at?.toISOString() ?? null, at: entry.created_at.toISOString() })),
        redemptions: redemptions.map((r) => ({ id: r.id, reward: r.reward_name, points: r.points, kind: r.kind, value: money2(r.value), currency: r.currency, delivery: r.delivery, code: r.code, creditNote: r.credit_note_number, status: r.status, expiresAt: r.expires_at?.toISOString() ?? null, usedAt: r.used_at?.toISOString() ?? null, at: r.created_at.toISOString(), by: r.created_by_name })),
        messages: messages.map((m) => ({ id: m.id, kind: m.kind, status: m.status, reasons: m.reasons.map((reason) => reason.code), at: m.created_at.toISOString() })),
        referrals: referrals.map((r) => ({ id: r.id, status: r.status, flags: r.flags, via: r.via, friend: r.friend_name, at: r.created_at.toISOString() })),
        rewards: (await this.rewardRows(client, now)).filter((reward) => reward.state === 'active'),
      };
    });
  }

  /** POST /v1/loyalty/members { contactId } (loyalty:edit + contacts:view): enrols a contact by hand. */
  async enrol(company: CompanyContext, body: unknown, now = new Date()) {
    if (!can(company, 'contacts:view')) throw ApiError.forbidden();
    const { contactId } = objectWithOnly(body, ['contactId']);
    if (!isUuid(contactId)) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.programmeOrFail(client);
      const before = (await client.query('SELECT 1 FROM loyalty.members WHERE contact_id = $1', [contactId])).rowCount;
      const member = await ensureMember(client, contactId, 'manual', now);
      if (!member) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
      if (!before) await this.audit.record(client, { action: 'create', record: { type: 'loyalty_member', id: member.id }, after: { contactId, via: 'manual' } });
      return { id: member.id };
    });
  }

  /** POST /v1/loyalty/members/:id/adjust { points, note } (loyalty:manage). Never below zero. */
  async adjust(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['points', 'note']);
    const problems: FieldProblem[] = [];
    const points = readInt(input.points, 'points', problems, -1_000_000, 1_000_000);
    if (input.points === undefined || points === 0) problems.push({ field: 'points', code: 'field_required' });
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (!note) problems.push({ field: 'note', code: 'field_required' });
    else if (note.length > 300) problems.push({ field: 'note', code: 'field_too_long' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      const row = await this.memberRow(client, id);
      await client.query('SELECT 1 FROM loyalty.members WHERE id = $1 FOR UPDATE', [id]);
      if (row.status !== 'active') throw new ApiError(409, 'loyalty_member_closed');
      const balance = await balanceOf(client, id);
      if (balance + points! < 0) throw ApiError.invalidFields([{ field: 'points', code: 'loyalty_adjust_below_zero' }]);
      const entry = randomUUID();
      await post(client, { memberId: id, kind: 'adjust', points: points!, source: 'manual', sourceRef: null, idemKey: `adjust:${entry}`, note, expiresAt: creditExpiry(programme, now), createdBy: company.userId, at: now });
      await this.audit.record(client, { action: 'update', record: { type: 'loyalty_points', id }, before: { balance }, after: { balance: balance + points!, points: points! } });
      return { balance: balance + points! };
    });
  }

  /**
   * POST /v1/loyalty/members/:id/redeem { rewardId } (loyalty:edit). In one transaction: the points
   * are taken (never more than the balance; the member row is locked so two redemptions cannot
   * both pass), the stock is checked, and a single-use code is made — or, with WHIN-Finance
   * connected, a credit note is asked for (made right after; retried by the worker if Finance is down).
   */
  async redeem(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    const { rewardId } = objectWithOnly(body, ['rewardId']);
    if (!isUuid(rewardId)) throw ApiError.invalidFields([{ field: 'rewardId', code: 'invalid_choice' }]);
    const mails: Mail[] = [];
    const made = await this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      const row = await this.memberRow(client, id);
      await client.query('SELECT 1 FROM loyalty.members WHERE id = $1 FOR UPDATE', [id]);
      if (row.status !== 'active') throw new ApiError(409, 'loyalty_member_closed');
      const reward = (await client.query<{ id: string; name: Texts; points_cost: number; kind: 'percent' | 'fixed'; value: string; currency: string; stock: number | null; valid_from: Date | null; valid_until: Date | null; code_valid_days: number; min_tier_id: string | null; status: string }>(
        `SELECT id, name, points_cost, kind, value::text, currency, stock, valid_from, valid_until, code_valid_days, min_tier_id, status FROM loyalty.rewards WHERE id = $1 FOR UPDATE`,
        [rewardId],
      )).rows[0];
      if (!reward) throw ApiError.invalidFields([{ field: 'rewardId', code: 'invalid_choice' }]);
      const used = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM loyalty.redemptions WHERE reward_id = $1 AND status <> 'cancelled'`, [reward.id])).rows[0]!.n;
      const tiers = await loadTiers(client);
      const memberTier = tiers.find((one) => one.id === row.tier_id);
      const neededTier = tiers.find((one) => one.id === reward.min_tier_id);
      const unavailable = reward.status !== 'active' || (reward.valid_from && reward.valid_from > now) || (reward.valid_until && reward.valid_until <= now) || (reward.stock !== null && used >= reward.stock) || (neededTier && (memberTier?.minPoints ?? -1) < neededTier.minPoints);
      if (unavailable) throw new ApiError(409, 'loyalty_reward_unavailable');
      const linked = await financeConnected(client);
      if (linked && reward.kind === 'percent') throw new ApiError(409, 'loyalty_reward_needs_fixed_value');
      const balance = await balanceOf(client, id);
      if (balance < reward.points_cost) throw new ApiError(409, 'loyalty_not_enough_points');
      const redemptionId = randomUUID();
      let code: string | null = null;
      if (!linked) {
        for (let attempt = 0; attempt < 6 && !code; attempt++) {
          const candidate = newDiscountCode();
          if (!(await client.query('SELECT 1 FROM loyalty.redemptions WHERE code = $1', [candidate])).rowCount) code = candidate;
        }
      }
      const expiresAt = linked ? null : new Date(now.getTime() + reward.code_valid_days * 86_400_000);
      await post(client, { memberId: id, kind: 'redeem', points: -reward.points_cost, source: 'redemption', sourceRef: `redemption:${redemptionId}`, idemKey: `redeem:${redemptionId}`, createdBy: company.userId, at: now });
      await client.query(
        `INSERT INTO loyalty.redemptions (id, member_id, reward_id, points, kind, value, currency, delivery, code, status, expires_at, created_by, created_by_name, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14)`,
        [redemptionId, id, reward.id, reward.points_cost, reward.kind, reward.value, reward.currency, linked ? 'credit_note' : 'code', code, linked ? 'pending_credit_note' : 'issued', expiresAt, company.userId, company.userName.slice(0, 200), now],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'loyalty_redemption', id: redemptionId, label: textIn(reward.name, 'en') }, after: { memberId: id, rewardId: reward.id, points: reward.points_cost, delivery: linked ? 'credit_note' : 'code' } });
      await this.contactEvents.record(client, { contactId: row.contact_id, type: 'loyalty_reward_redeemed', occurredAt: now, source: 'loyalty', summary: { item: textIn(reward.name, 'en').slice(0, 120), points: reward.points_cost } });
      if (code) mails.push({ memberId: id, kind: 'reward_issued', key: `reward:${redemptionId}`, facts: { reward: reward.name, code, date: localDate(expiresAt!, programme.time_zone) } });
      return { id: redemptionId, code, linked, balance: balance - reward.points_cost };
    });
    if (made.linked) await this.engine.pendingCreditNotes(company.tenantId, mails);
    await this.engine.sendAll(company.tenantId, mails, now);
    const status = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ status: string; credit_note_number: string | null }>(`SELECT status, credit_note_number FROM loyalty.redemptions WHERE id = $1`, [made.id])).rows[0]!);
    return { id: made.id, code: made.code, delivery: made.linked ? 'credit_note' : 'code', status: status.status, creditNote: status.credit_note_number, balance: made.balance };
  }

  /** POST /v1/loyalty/redemptions/:id/cancel (loyalty:edit): an unused, valid code or a reward waiting for its credit note; the points come back. */
  async cancelRedemption(company: CompanyContext, id: string, now = new Date()) {
    if (!isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      const row = (await client.query<{ id: string; member_id: string; points: number; status: string; delivery: string; expires_at: Date | null }>(`SELECT id, member_id, points, status, delivery, expires_at FROM loyalty.redemptions WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!row) throw ApiError.notFound();
      // An unused code that is still valid (WD-210: one past its date gives nothing back), or a
      // reward still waiting for its WHIN-Finance credit note (none was made: the points come back).
      const openCode = row.status === 'issued' && row.delivery === 'code' && !(row.expires_at && row.expires_at <= now);
      if (!openCode && row.status !== 'pending_credit_note') throw new ApiError(409, 'loyalty_redemption_not_cancellable');
      await client.query(`UPDATE loyalty.redemptions SET status = 'cancelled', updated_at = $2 WHERE id = $1`, [id, now]);
      await post(client, { memberId: row.member_id, kind: 'adjust', points: row.points, source: 'redemption_cancelled', sourceRef: `redemption:${id}`, idemKey: `redeem:${id}:cancel`, expiresAt: creditExpiry(programme, now), createdBy: company.userId, at: now });
      await this.audit.record(client, { action: 'cancel', record: { type: 'loyalty_redemption', id }, before: { status: row.status }, after: { status: 'cancelled', pointsBack: row.points } });
      return { status: 'cancelled' };
    });
  }

  /** GET /v1/loyalty/codes/:code (loyalty:view): what a code gives and whether it can be used. */
  async checkCode(company: CompanyContext, code: string, now = new Date()) {
    const clean = String(code ?? '').trim().toUpperCase();
    if (!DISCOUNT_CODE.test(clean)) throw new ApiError(404, 'loyalty_code_unknown');
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ id: string; status: string; kind: string; value: string; currency: string; expires_at: Date | null; used_at: Date | null; name: Texts }>(
        `SELECT r.id, r.status, r.kind, r.value::text, r.currency, r.expires_at, r.used_at, w.name FROM loyalty.redemptions r JOIN loyalty.rewards w ON w.id = r.reward_id WHERE r.code = $1`,
        [clean],
      )).rows[0];
      if (!row) throw new ApiError(404, 'loyalty_code_unknown');
      const status = row.status === 'issued' && row.expires_at && row.expires_at <= now ? 'expired' : row.status;
      return { id: row.id, code: clean, status, reward: row.name, kind: row.kind, value: money2(row.value), currency: row.currency, expiresAt: row.expires_at?.toISOString() ?? null, usedAt: row.used_at?.toISOString() ?? null };
    });
  }

  /** POST /v1/loyalty/codes/use { code, orderRef? } (loyalty:edit): a single-use code is used once. */
  async useCode(company: CompanyContext, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['code', 'orderRef']);
    const clean = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
    if (!DISCOUNT_CODE.test(clean)) throw ApiError.invalidFields([{ field: 'code', code: 'loyalty_code_unknown' }]);
    const orderRef = typeof input.orderRef === 'string' ? input.orderRef.trim().slice(0, 120) || null : null;
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ id: string; expires_at: Date | null }>(`SELECT id, expires_at FROM loyalty.redemptions WHERE code = $1 AND status = 'issued' FOR UPDATE`, [clean])).rows[0];
      if (!row || (row.expires_at && row.expires_at <= now)) throw ApiError.invalidFields([{ field: 'code', code: 'loyalty_code_unknown' }]);
      await client.query(`UPDATE loyalty.redemptions SET status = 'used', used_at = $2, used_ref = $3, updated_at = $2 WHERE id = $1`, [row.id, now, orderRef]);
      await this.audit.record(client, { action: 'update', record: { type: 'loyalty_redemption', id: row.id }, before: { status: 'issued' }, after: { status: 'used', orderRef } });
      return { id: row.id, status: 'used' };
    });
  }

  /** POST /v1/loyalty/members/:id/referral-link (loyalty:edit): the member's M11 short link to their referral page. */
  async referralLink(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      const row = await this.memberRow(client, id);
      if (row.status !== 'active' || !row.referral_code) throw new ApiError(409, 'loyalty_member_closed');
      if (row.referral_short_url) return { shortUrl: row.referral_short_url, pageUrl: this.referralPage(row.referral_code) };
      const rules = await this.links.rulesOf(client);
      const source = ['partner', 'website', 'email'].find((one) => rules.sources.includes(one)) ?? rules.sources[0] ?? 'website';
      const medium = rules.mediums.includes('referral') ? 'referral' : (rules.mediums[0] ?? 'referral');
      const link = await this.links.createWithin(
        client,
        company,
        { id: programme.brand_id, name: programme.brand_name },
        // M11 links need a dotted host: on this computer the page is reached as 127.0.0.1.
        { name: `Referral ${row.referral_code}`, destination: this.referralPage(row.referral_code).replace(/^(https?:\/\/)localhost\b/, '$1127.0.0.1'), utm: { source, medium, campaign: 'loyalty-referral' }, campaignId: null, otherDomainOk: true },
        '',
      );
      await client.query(`UPDATE loyalty.members SET referral_link_id = $2, referral_short_url = $3, updated_at = now() WHERE id = $1`, [id, link.id, link.shortUrl]);
      return { shortUrl: link.shortUrl, pageUrl: this.referralPage(row.referral_code) };
    });
  }

  /** GET /v1/loyalty/contacts/:contactId: the contact's balance and tier (contact page). */
  async ofContact(company: CompanyContext, contactId: string) {
    if (!isUuid(contactId)) throw ApiError.notFound();
    if (!can(company, 'loyalty:view')) return { programme: null, member: null, canEnrol: false };
    return this.database.inTenant(company.tenantId, async (client) => {
      const programme = await loadProgramme(client);
      if (!programme) return { programme: null, member: null };
      const row = (await client.query<{ id: string; status: string; tier_id: string | null; referral_code: string | null; joined_at: Date }>(`SELECT id, status, tier_id, referral_code, joined_at FROM loyalty.members WHERE contact_id = $1`, [contactId])).rows[0];
      const tiers = row ? await loadTiers(client) : [];
      const tier = tiers.find((one) => one.id === row?.tier_id);
      return {
        programme: { name: programme.name },
        member: row ? { id: row.id, status: row.status, balance: await balanceOf(client, row.id), tier: tier ? { id: tier.id, name: tier.name } : null, referralCode: row.referral_code, joinedAt: row.joined_at.toISOString() } : null,
        canEnrol: can(company, 'loyalty:edit'),
      };
    });
  }

  // ------------------------------------------------------------------ referrals

  /** GET /v1/loyalty/referrals?status= (loyalty:view): the report; names need contacts:view, money budget:view. */
  async referrals(company: CompanyContext, query: Record<string, unknown>) {
    const names = can(company, 'contacts:view');
    const money = can(company, 'budget:view');
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.programmeOrFail(client);
      const totals = (await client.query<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM loyalty.referrals GROUP BY status`)).rows;
      const count = (status: string) => totals.find((row) => row.status === status)?.n ?? 0;
      const all = totals.reduce((sum, row) => sum + row.n, 0);
      const purchased = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM loyalty.referrals WHERE purchase_at IS NOT NULL`)).rows[0]!.n;
      const points = (await client.query<{ n: number }>(`SELECT coalesce(sum(points), 0)::int AS n FROM loyalty.ledger WHERE source = 'referral'`)).rows[0]!.n;
      const revenue = money ? (await client.query<{ currency: string; amount: string }>(`SELECT purchase_currency AS currency, sum(purchase_amount)::numeric(18, 2)::text AS amount FROM loyalty.referrals WHERE status = 'rewarded' AND purchase_currency IS NOT NULL GROUP BY purchase_currency ORDER BY 1`)).rows : null;
      const top = (await client.query<{ member_id: string; name: string; rewarded: number; total: number }>(
        `SELECT r.referrer_member_id AS member_id, c.display_name AS name, count(*) FILTER (WHERE r.status = 'rewarded')::int AS rewarded, count(*)::int AS total
           FROM loyalty.referrals r JOIN loyalty.members m ON m.id = r.referrer_member_id JOIN contacts.contacts c ON c.id = m.contact_id
          GROUP BY r.referrer_member_id, c.display_name ORDER BY rewarded DESC, total DESC LIMIT 5`,
      )).rows;
      const params: unknown[] = [];
      let where = '';
      if (typeof query.status === 'string' && ['signed_up', 'rewarded', 'flagged', 'rejected', 'reversed'].includes(query.status)) {
        params.push(query.status);
        where = `WHERE r.status = $1`;
      }
      const items = (await client.query<{ id: string; status: string; flags: string[]; via: string; referrer_member_id: string; referrer_name: string; friend_contact_id: string; friend_name: string; created_at: Date; purchase_at: Date | null; purchase_amount: string | null; purchase_currency: string | null; rewarded_at: Date | null; reviewed_by_name: string | null }>(
        `SELECT r.id, r.status, r.flags, r.via, r.referrer_member_id, rc.display_name AS referrer_name, r.friend_contact_id, fc.display_name AS friend_name, r.created_at, r.purchase_at,
                r.purchase_amount::numeric(18, 2)::text AS purchase_amount, r.purchase_currency, r.rewarded_at, r.reviewed_by_name
           FROM loyalty.referrals r JOIN loyalty.members m ON m.id = r.referrer_member_id JOIN contacts.contacts rc ON rc.id = m.contact_id JOIN contacts.contacts fc ON fc.id = r.friend_contact_id
          ${where} ORDER BY (r.status = 'flagged') DESC, r.created_at DESC LIMIT 300`,
        params,
      )).rows;
      return {
        totals: { all, signedUp: count('signed_up'), purchased, rewarded: count('rewarded'), flagged: count('flagged'), rejected: count('rejected'), reversed: count('reversed'), pointsGiven: points, conversion: all ? Math.round((purchased / all) * 100) : 0 },
        revenue,
        topReferrers: top.map((row) => ({ memberId: row.member_id, name: names ? row.name : null, rewarded: row.rewarded, total: row.total })),
        items: items.map((row) => ({
          id: row.id,
          status: row.status,
          flags: row.flags,
          via: row.via,
          referrer: { memberId: row.referrer_member_id, name: names ? row.referrer_name : null },
          friend: { contactId: row.friend_contact_id, name: names ? row.friend_name : null },
          signedUpAt: row.created_at.toISOString(),
          purchaseAt: row.purchase_at?.toISOString() ?? null,
          purchase: money && row.purchase_amount && row.purchase_currency ? { amount: row.purchase_amount, currency: row.purchase_currency } : null,
          rewardedAt: row.rewarded_at?.toISOString() ?? null,
          reviewedBy: row.reviewed_by_name,
        })),
        can: { review: can(company, 'loyalty:manage'), record: can(company, 'loyalty:edit') && names },
      };
    });
  }

  /**
   * The checks every referral passes (staff or the public page). Refused: the referrer's own
   * contact, the same email or phone, a friend already referred, or one who already bought.
   * Flags (the reward waits for review): same household (same last name and city), the same device
   * or network as another friend of this referrer, too many friends in 24 hours.
   */
  async createReferral(client: pg.PoolClient, input: { code: string; friendContactId: string; via: 'link' | 'staff'; deviceHash: string | null; ipHash: string | null; now: Date }): Promise<{ id: string } | { refused: string }> {
    const programme = await loadProgramme(client);
    if (!programme || programme.status !== 'active' || !programme.referral_enabled) return { refused: 'programme_off' };
    const referrer = (await client.query<{ id: string; contact_id: string; email: string | null; phone: string | null; last_name: string | null; city: string | null }>(
      `SELECT m.id, m.contact_id, c.email, c.phone, c.last_name, c.city FROM loyalty.members m JOIN contacts.contacts c ON c.id = m.contact_id WHERE m.referral_code = $1 AND m.status = 'active'`,
      [input.code],
    )).rows[0];
    if (!referrer) return { refused: 'code_unknown' };
    const friend = (await client.query<{ email: string | null; phone: string | null; last_name: string | null; city: string | null; status: string; erased_at: Date | null }>(`SELECT email, phone, last_name, city, status, erased_at FROM contacts.contacts WHERE id = $1`, [input.friendContactId])).rows[0];
    if (!friend || friend.status !== 'active' || friend.erased_at) return { refused: 'friend_unknown' };
    const same = (a: string | null, b: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
    if (referrer.contact_id === input.friendContactId || same(referrer.email, friend.email) || same(referrer.phone, friend.phone)) return { refused: 'self_referral' };
    if ((await client.query('SELECT 1 FROM loyalty.referrals WHERE friend_contact_id = $1', [input.friendContactId])).rowCount) return { refused: 'already_referred' };
    if ((await client.query(`SELECT 1 FROM contacts.events WHERE contact_id = $1 AND type = 'purchase' LIMIT 1`, [input.friendContactId])).rowCount) return { refused: 'already_customer' };
    if ((await client.query(`SELECT 1 FROM loyalty.ledger l JOIN loyalty.members m ON m.id = l.member_id WHERE m.contact_id = $1 AND l.kind = 'earn' LIMIT 1`, [input.friendContactId])).rowCount) return { refused: 'already_customer' };
    const others = (await client.query<{ device_hash: string | null; ip_hash: string | null; created_at: Date }>(`SELECT device_hash, ip_hash, created_at FROM loyalty.referrals WHERE referrer_member_id = $1`, [referrer.id])).rows;
    const flags: string[] = [];
    if (input.deviceHash && others.some((other) => other.device_hash === input.deviceHash)) flags.push('same_device');
    if (input.ipHash && others.some((other) => other.ip_hash === input.ipHash)) flags.push('same_network');
    if (same(referrer.last_name, friend.last_name) && same(referrer.city, friend.city)) flags.push('same_household');
    if (others.filter((other) => other.created_at.getTime() > input.now.getTime() - 86_400_000).length >= programme.referral_daily_limit) flags.push('velocity');
    const id = randomUUID();
    await client.query(
      `INSERT INTO loyalty.referrals (id, referrer_member_id, friend_contact_id, via, flags, device_hash, ip_hash, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
      [id, referrer.id, input.friendContactId, input.via, flags, input.deviceHash, input.ipHash, input.now],
    );
    await this.contactEvents.record(client, { contactId: input.friendContactId, type: 'referral_signed_up', occurredAt: input.now, source: 'loyalty', summary: { via: input.via } });
    return { id };
  }

  /** POST /v1/loyalty/referrals { code, contactId } (loyalty:edit + contacts:view): a friend who came in person. */
  async recordReferral(company: CompanyContext, body: unknown, now = new Date()) {
    if (!can(company, 'contacts:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['code', 'contactId']);
    const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
    const problems: FieldProblem[] = [];
    if (!REFERRAL_CODE.test(code)) problems.push({ field: 'code', code: 'loyalty_referral_code_unknown' });
    if (!isUuid(input.contactId)) problems.push({ field: 'contactId', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    // A refusal is audited (committed) before the error goes back.
    const outcome = await this.database.inTenant(company.tenantId, async (client) => {
      await this.programmeOrFail(client);
      const made = await this.createReferral(client, { code, friendContactId: input.contactId as string, via: 'staff', deviceHash: null, ipHash: null, now });
      if ('refused' in made) {
        await this.audit.record(client, { action: 'refuse', record: { type: 'loyalty_referral' }, after: { reason: made.refused, contactId: input.contactId as string } });
        return made;
      }
      const row = (await client.query<{ flags: string[] }>(`SELECT flags FROM loyalty.referrals WHERE id = $1`, [made.id])).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'loyalty_referral', id: made.id }, after: { via: 'staff', friendContactId: input.contactId as string, flags: row.flags.join(', ') } });
      return { id: made.id, flags: row.flags };
    });
    if ('refused' in outcome) {
      if (outcome.refused === 'code_unknown' || outcome.refused === 'programme_off') throw ApiError.invalidFields([{ field: 'code', code: 'loyalty_referral_code_unknown' }]);
      throw ApiError.invalidFields([{ field: 'contactId', code: 'loyalty_referral_not_allowed' }]);
    }
    return outcome;
  }

  /** POST /v1/loyalty/referrals/:id/approve | reject (loyalty:manage): a flagged referral. */
  async review(company: CompanyContext, id: string, decision: 'approve' | 'reject', now = new Date()) {
    if (!isUuid(id)) throw ApiError.notFound();
    const mails: Mail[] = [];
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const programme = await this.programmeOrFail(client);
      const row = (await client.query<{ status: string }>(`SELECT status FROM loyalty.referrals WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!row) throw ApiError.notFound();
      if (row.status !== 'flagged') throw new ApiError(409, 'loyalty_referral_not_flagged');
      await client.query(`UPDATE loyalty.referrals SET reviewed_by = $2, reviewed_by_name = $3, reviewed_at = $4 WHERE id = $1`, [id, company.userId, company.userName.slice(0, 200), now]);
      if (decision === 'approve') {
        await this.engine.reward(client, programme, await loadTiers(client), id, now, mails, { id: company.userId });
        return { status: 'rewarded' };
      }
      await client.query(`UPDATE loyalty.referrals SET status = 'rejected', updated_at = $2 WHERE id = $1`, [id, now]);
      await this.audit.record(client, { action: 'reject', record: { type: 'loyalty_referral', id }, before: { status: 'flagged' }, after: { status: 'rejected' } });
      return { status: 'rejected' };
    });
    await this.engine.sendAll(company.tenantId, mails, now);
    return result;
  }

  /** For the tier screen: members move to the tier their points say (after a tier change). */
  async refreshTiers(client: pg.PoolClient, now: Date): Promise<void> {
    const programme = await loadProgramme(client);
    if (!programme) return;
    const tiers = await loadTiers(client);
    for (const { id } of (await client.query<{ id: string }>(`SELECT id FROM loyalty.members WHERE status = 'active'`)).rows) await refreshTier(client, programme, tiers, id, now);
  }
}
