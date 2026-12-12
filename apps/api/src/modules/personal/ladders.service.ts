// M26-05: the smallest discount that still converts (WD-355). A ladder offers levels (0% first) in a
// slot; a holdout always gets 0%, a share keeps exploring evenly, and the rest get their discount-
// sensitivity band's chosen level: the smallest whose measured buying rate is within the tolerance
// of the best level's (ladder-rules.ts). Without profiling consent: the ladder's default level.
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
import { findContact, MOVES, sdkIds, type Status, visibleBrand } from './blocks.service.js';
import { DecisionsService, since } from './decisions.service.js';
import { analyseBand, type Band, BANDS, type BandResult, type Cell, levelFor, MIN_PER_LEVEL } from './ladder-rules.js';
import { loadPeople, loadPerson } from './person-context.js';
import { anonymous, inControl, KEY, type Language, LANGUAGES, type PersonContext, seeded, seedOf } from './personal-rules.js';

const CODE = /^[A-Za-z0-9_-]{1,40}$/;
const RESULTS_TTL_MS = 60_000;

type LadderRow = {
  id: string;
  brand_id: string;
  slot: string;
  name: string;
  levels: number[];
  codes: Record<string, string>;
  default_level: number;
  explore_pct: number;
  tolerance_pct: number;
  holdout_pct: number;
  status: Status;
  created_at: Date;
  updated_at: Date;
};

const ladderView = (row: LadderRow) => ({
  id: row.id,
  brandId: row.brand_id,
  slot: row.slot,
  variable: `{{discount_${row.slot}}}`,
  name: row.name,
  levels: row.levels,
  codes: row.codes,
  defaultLevel: row.default_level,
  explorePct: row.explore_pct,
  tolerancePct: row.tolerance_pct,
  holdoutPct: row.holdout_pct,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const OFF: Record<Language, (level: number) => string> = { en: (level) => `${level}% off`, ar: (level) => `خصم ${level}%`, hi: (level) => `${level}% की छूट` };
const CODE_WORD: Record<Language, string> = { en: 'Code', ar: 'الرمز', hi: 'कोड' };

export type DiscountChoice = { level: number; arm: 'personal' | 'control' | 'default'; how: 'holdout' | 'explore' | 'chosen' | 'default'; band: Band };

const bandOf = (person: PersonContext): Band => person.discountBand ?? 'none';

@Injectable()
export class LaddersService {
  private readonly results = new Map<string, { at: number; value: Map<Band, BandResult> }>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
  ) {}

  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (await client.query<LadderRow>(`SELECT * FROM personal.discount_ladders WHERE status <> 'archived' ORDER BY created_at DESC LIMIT 200`)).rows;
      return { items: rows.filter((row) => visibleBrand(company, row.brand_id)).map(ladderView), minPerLevel: MIN_PER_LEVEL };
    });
  }

  private async read(client: pg.PoolClient, company: CompanyContext, body: unknown, partial: LadderRow | null) {
    const input = objectWithOnly(body, ['brandId', 'slot', 'name', 'levels', 'codes', 'defaultLevel', 'explorePct', 'tolerancePct', 'holdoutPct']);
    const problems: FieldProblem[] = [];
    const brandId = partial ? partial.brand_id : typeof input.brandId === 'string' && isUuid(input.brandId) ? input.brandId : null;
    if (!brandId) problems.push({ field: 'brandId', code: 'field_required' });
    else if (!partial && (!visibleBrand(company, brandId) || !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    const slot = partial ? partial.slot : typeof input.slot === 'string' ? input.slot.trim() : '';
    if (!partial && (!slot || !KEY.test(slot))) problems.push({ field: 'slot', code: slot ? 'field_invalid' : 'field_required' });
    const name = typeof input.name === 'string' ? input.name.trim() : (partial?.name ?? '');
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    let levels = partial?.levels ?? [];
    if (input.levels !== undefined || !partial) {
      const raw = Array.isArray(input.levels) ? input.levels : [];
      const ok = raw.length >= 2 && raw.length <= 6 && raw.every((level) => typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 90) && raw[0] === 0 && raw.every((level, index) => index === 0 || (level as number) > (raw[index - 1] as number));
      if (!ok) problems.push({ field: 'levels', code: raw.length ? 'field_invalid' : 'field_required' });
      else levels = raw as number[];
    }
    let codes = partial?.codes ?? {};
    if (input.codes !== undefined) {
      codes = {};
      const raw = input.codes && typeof input.codes === 'object' && !Array.isArray(input.codes) ? (input.codes as Record<string, unknown>) : {};
      for (const [level, code] of Object.entries(raw)) {
        if (code === null || code === '') continue;
        if (!levels.includes(Number(level)) || Number(level) === 0) problems.push({ field: `codes.${level}`, code: 'invalid_choice' });
        else if (typeof code !== 'string' || !CODE.test(code.trim())) problems.push({ field: `codes.${level}`, code: 'field_invalid' });
        else codes[String(Number(level))] = code.trim();
      }
    }
    let defaultLevel = partial?.default_level ?? 0;
    if (input.defaultLevel !== undefined) defaultLevel = typeof input.defaultLevel === 'number' ? input.defaultLevel : -1;
    if (levels.length && !levels.includes(defaultLevel)) problems.push({ field: 'defaultLevel', code: 'invalid_choice' });
    const pct = (field: 'explorePct' | 'tolerancePct' | 'holdoutPct', current: number, min: number, max: number) => {
      const value = input[field];
      if (value === undefined) return current;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        problems.push({ field, code: 'field_invalid' });
        return current;
      }
      return value;
    };
    const explorePct = pct('explorePct', partial?.explore_pct ?? 20, 5, 100);
    const tolerancePct = pct('tolerancePct', partial?.tolerance_pct ?? 90, 50, 100);
    const holdoutPct = pct('holdoutPct', partial?.holdout_pct ?? 10, 5, 50);
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId: brandId!, slot, name, levels, codes, defaultLevel, explorePct, tolerancePct, holdoutPct };
  }

  /** POST /v1/personal/ladders (content:edit). */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const value = await this.read(client, company, body, null);
      if ((await client.query('SELECT 1 FROM personal.discount_ladders WHERE brand_id = $1 AND slot = $2', [value.brandId, value.slot])).rowCount) throw new ApiError(409, 'personal_key_taken');
      const row = (
        await client.query<LadderRow>(
          `INSERT INTO personal.discount_ladders (brand_id, slot, name, levels, codes, default_level, explore_pct, tolerance_pct, holdout_pct, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [value.brandId, value.slot, value.name, value.levels, JSON.stringify(value.codes), value.defaultLevel, value.explorePct, value.tolerancePct, value.holdoutPct, company.userId],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'discount_ladder', id: row.id, label: row.name }, after: ladderView(row) });
      return ladderView(row);
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<LadderRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<LadderRow>('SELECT * FROM personal.discount_ladders WHERE id = $1', [id])).rows[0];
    if (!row || !visibleBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** PUT /v1/personal/ladders/:id (content:edit). */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (before.status === 'archived') throw new ApiError(409, 'personal_archived');
      const value = await this.read(client, company, body, before);
      const row = (
        await client.query<LadderRow>(
          `UPDATE personal.discount_ladders SET name = $2, levels = $3, codes = $4, default_level = $5, explore_pct = $6, tolerance_pct = $7, holdout_pct = $8, updated_at = now() WHERE id = $1 RETURNING *`,
          [id, value.name, value.levels, JSON.stringify(value.codes), value.defaultLevel, value.explorePct, value.tolerancePct, value.holdoutPct],
        )
      ).rows[0]!;
      this.results.delete(id);
      const { createdAt: _a, updatedAt: _b, ...after } = ladderView(row);
      const { createdAt: _c, updatedAt: _d, ...was } = ladderView(before);
      await this.audit.record(client, { action: 'update', record: { type: 'discount_ladder', id, label: row.name }, before: was, after });
      return ladderView(row);
    });
  }

  /** POST /v1/personal/ladders/:id/status { status } (content:edit). */
  async setStatus(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const status = objectWithOnly(body, ['status']).status as Status;
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (!MOVES[before.status].includes(status)) throw new ApiError(409, 'personal_status_not_allowed');
      const row = (await client.query<LadderRow>('UPDATE personal.discount_ladders SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, status])).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'discount_ladder', id, label: row.name }, before: { status: before.status }, after: { status } });
      return ladderView(row);
    });
  }

  /**
   * Per band, the measured cells of the ladder: each person counts once per level (their first measured
   * decision at that level decides whether they bought), so a person who got several emails or
   * refreshed a page is still one person. The personalised arm's levels (exploring included) are
   * compared with each other; the holdout (always 0%) is reported apart and never pooled into 0%.
   * Default decisions (no profiling consent) are left out.
   */
  private async analyse(client: pg.PoolClient, ladder: LadderRow, fresh = false): Promise<Map<Band, BandResult>> {
    const cached = this.results.get(ladder.id);
    if (!fresh && cached && Date.now() - cached.at < RESULTS_TTL_MS) return cached.value;
    const { rows } = await client.query<{ band: string; arm: 'personal' | 'control'; level: string; people: number; bought: number }>(
      `WITH firsts AS (
         SELECT DISTINCT ON (contact_id, arm, choice) arm, choice, coalesce(context->>'band', 'none') AS band, converted_at
           FROM personal.decisions
          WHERE kind = 'discount' AND subject_id = $1 AND contact_id IS NOT NULL AND arm IN ('personal', 'control') AND evaluated_at IS NOT NULL AND channel IN ('email', 'sdk')
          ORDER BY contact_id, arm, choice, decided_at)
       SELECT band, arm, choice AS level, count(*)::int AS people, count(converted_at)::int AS bought FROM firsts GROUP BY 1, 2, 3`,
      [ladder.id],
    );
    const value = new Map<Band, BandResult>();
    for (const band of BANDS) {
      const cells = new Map<number, Cell>();
      const holdout: Cell = { people: 0, bought: 0 };
      for (const row of rows.filter((item) => item.band === band)) {
        if (row.arm === 'control') {
          holdout.people += row.people;
          holdout.bought += row.bought;
          continue;
        }
        const level = Number(row.level);
        const cell = cells.get(level) ?? { people: 0, bought: 0 };
        cells.set(level, { people: cell.people + row.people, bought: cell.bought + row.bought });
      }
      value.set(band, analyseBand(band, ladder.levels, cells, ladder.tolerance_pct / 100, holdout));
    }
    this.results.set(ladder.id, { at: Date.now(), value });
    return value;
  }

  /** The level for one person (no writes). */
  decide(ladder: LadderRow, results: Map<Band, BandResult>, person: PersonContext, personKey: string, now: Date): DiscountChoice {
    const band = bandOf(person);
    if (!person.profiling) return { level: ladder.default_level, arm: 'default', how: 'default', band: 'none' };
    if (inControl(ladder.id, personKey, ladder.holdout_pct)) return { level: 0, arm: 'control', how: 'holdout', band };
    const random = seeded(seedOf(`${ladder.id}:${personKey}:${now.toISOString().slice(0, 10)}`));
    const exploring = random() * 100 < ladder.explore_pct;
    const chosen = levelFor(ladder.levels, results.get(band), exploring, random);
    return { level: chosen.level, arm: 'personal', how: chosen.how, band };
  }

  /** GET /v1/personal/ladders/:id/results: per band the levels' figures and the chosen level. */
  async resultsFor(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const ladder = await this.row(client, company, id);
      const results = await this.analyse(client, ladder, true);
      return { ladder: ladderView(ladder), minPerLevel: MIN_PER_LEVEL, bands: BANDS.map((band) => results.get(band)!) };
    });
  }

  /** GET /v1/personal/ladders/:id/try?contact= (contacts:view too). */
  async tryFor(company: CompanyContext, id: string, contact: unknown, now = new Date()) {
    if (!can(company, 'contacts:view') || !can(company, 'campaigns:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const ladder = await this.row(client, company, id);
      const contactId = await findContact(client, company, contact, ladder.brand_id);
      const person = await loadPerson(client, contactId);
      if (!person) throw ApiError.invalidFields([{ field: 'contact', code: 'invalid_choice' }]);
      const choice = this.decide(ladder, await this.analyse(client, ladder), person, person.contactId, now);
      return { ...choice, code: ladder.codes[String(choice.level)] ?? null };
    });
  }

  private textOf(ladder: LadderRow, level: number, language: Language): string {
    if (level <= 0) return '';
    const code = ladder.codes[String(level)];
    return code ? `${OFF[language](level)} (${CODE_WORD[language]}: ${code})` : OFF[language](level);
  }

  /** Send time: the {{discount_<slot>}} values (empty for 0%). */
  async valuesForSend(client: pg.PoolClient, brandId: string, slots: string[], recipients: { contactId: string | null; ref: string }[], language: Language, now = new Date()): Promise<Map<string, Record<string, string>>> {
    const out = new Map<string, Record<string, string>>();
    const ladders = (await client.query<LadderRow>(`SELECT * FROM personal.discount_ladders WHERE brand_id = $1 AND slot = ANY($2::text[]) AND status = 'live'`, [brandId, slots])).rows;
    if (!ladders.length) return out;
    const start = performance.now();
    const people = await loadPeople(client, recipients.map((item) => item.contactId).filter((id): id is string => Boolean(id)));
    const loaded = await Promise.all(ladders.map(async (ladder) => ({ ladder, results: await this.analyse(client, ladder) })));
    const base = since(start) / Math.max(1, recipients.length);
    const log = [];
    for (const recipient of recipients) {
      const person = (recipient.contactId && people.get(recipient.contactId)) || anonymous(language);
      const values: Record<string, string> = {};
      for (const { ladder, results } of loaded) {
        const one = performance.now();
        const choice = this.decide(ladder, results, person, person.contactId || recipient.ref, now);
        values[`discount_${ladder.slot}`] = this.textOf(ladder, choice.level, language);
        if (person.contactId) log.push({ brandId, kind: 'discount' as const, subjectId: ladder.id, contactId: person.contactId, arm: choice.arm, choice: String(choice.level), channel: 'email' as const, context: { band: choice.band, how: choice.how }, latencyMs: base + since(one) });
      }
      out.set(recipient.ref, values);
    }
    await this.decisions.log(client, log, now);
    return out;
  }

  /** POST /v1/public/cdp/discount { writeKey, slot, … }: this visitor's level now. Public keys: own visitor only. */
  async fetch(raw: unknown, meta: SdkMeta, now = new Date()) {
    const start = performance.now();
    const body = objectWithOnly(parseSdkBody(raw), ['writeKey', 'slot', 'userId', 'anonymousId', 'deviceId', 'language']);
    if (typeof body.slot !== 'string' || !KEY.test(body.slot)) throw ApiError.invalidFields([{ field: 'slot', code: 'field_required' }]);
    const source = await sdkSource(this.database, body, meta, 'personal-discount', 6000);
    if (!source.brand_id) return { discount: null, reason: 'no_brand' };
    const slot = body.slot;
    return this.database.inTenant(source.tenant_id, async (client) => {
      const ladder = (await client.query<LadderRow>(`SELECT * FROM personal.discount_ladders WHERE brand_id = $1 AND slot = $2 AND status = 'live'`, [source.brand_id, slot])).rows[0];
      if (!ladder) return { discount: null };
      const who = await sdkPerson(client, this.config.authSecret, source, sdkIds(body));
      const requested = typeof body.language === 'string' && (LANGUAGES as readonly string[]).includes(body.language) ? (body.language as Language) : null;
      const person: PersonContext = (who.contactId && (await loadPerson(client, who.contactId))) || anonymous(requested ?? 'en');
      const choice = this.decide(ladder, await this.analyse(client, ladder), person, person.contactId || who.device || 'visitor', now);
      const [decisionId] = await this.decisions.log(client, [{ brandId: ladder.brand_id, kind: 'discount', subjectId: ladder.id, contactId: person.contactId || null, arm: choice.arm, choice: String(choice.level), channel: 'sdk', context: { band: choice.band, how: choice.how }, latencyMs: since(start) }], now);
      const language = requested ?? person.language;
      return { discount: { decisionId, level: choice.level, code: choice.level > 0 ? (ladder.codes[String(choice.level)] ?? null) : null, text: this.textOf(ladder, choice.level, language), language } };
    });
  }
}
