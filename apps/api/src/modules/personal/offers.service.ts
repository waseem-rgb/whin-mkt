// M26-02: next-best-offer (WD-352). A brand's offers compete in a slot (checkout, email_hero…); the
// contextual bandit (bandit-rules.ts) picks, for each person with profiling consent, the offer with
// the best expected kept value, learning from the decisions' measured outcomes. The slot's always-on
// control group gets no offer; people without profiling consent get the slot's first open offer,
// without profiling. Used in email ({{offer_<slot>}}), through the SDK and in "Try for a person".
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
import { type Arm, type ArmHistory, chooseArm, contextOf, historiesOf, LEARNING_MIN, posterior, shareOfChoices } from './bandit-rules.js';
import { findContact, MOVES, readControl, readTexts, sdkIds, type Status, visibleBrand } from './blocks.service.js';
import { armOf } from '../experiments/test-rules.js';
import { DecisionsService, since } from './decisions.service.js';
import { loadPeople, loadPerson } from './person-context.js';
import { anonymous, type BlockText, inControl, KEY, type Language, LANGUAGES, type PersonContext, seeded, seedOf, textIn } from './personal-rules.js';

export const OFFER_KINDS = ['discount', 'free_delivery', 'product', 'content'] as const;
const CODE = /^[A-Za-z0-9_-]{1,40}$/;
/** Learnt results are read again after this long (each process). */
const HISTORY_TTL_MS = 60_000;

type OfferRow = {
  id: string;
  brand_id: string;
  slot_id: string;
  name: string;
  kind: (typeof OFFER_KINDS)[number];
  cost_pct: string;
  code: string | null;
  content: Partial<Record<Language, BlockText>>;
  segment_id: string | null;
  position: number;
  status: Status;
  created_at: Date;
  updated_at: Date;
};
type SlotRow = { id: string; brand_id: string; key: string; control_pct: number };

const offerView = (row: OfferRow, slot: SlotRow) => ({
  id: row.id,
  brandId: row.brand_id,
  slot: slot.key,
  slotId: row.slot_id,
  name: row.name,
  kind: row.kind,
  costPct: Number(row.cost_pct),
  code: row.code,
  content: row.content,
  segmentId: row.segment_id,
  position: row.position,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
const slotView = (row: SlotRow) => ({ id: row.id, brandId: row.brand_id, key: row.key, variable: `{{offer_${row.key}}}`, controlPct: row.control_pct });

/** An offer as an email text: title, text, the code and the link. */
export function offerAsText(text: BlockText, code: string | null, codeWord: string): string {
  return [text.title, text.text, code ? `${codeWord}: ${code}` : null, text.button && text.url ? `${text.button}: ${text.url}` : text.url].filter(Boolean).join('\n');
}
const CODE_WORD: Record<Language, string> = { en: 'Code', ar: 'الرمز', hi: 'कोड' };

export type OfferChoice = { offer: OfferRow | null; arm: 'personal' | 'control' | 'default'; context: string; /* M27-02 */ test?: { id: string; arm: number } };
/** M27-02: offer tests (the Experiments module plugs in; no import of it here). */
export type OfferTest = { id: string; offerIds: string[]; shares: number[] };
export type OfferTests = {
  running(client: pg.PoolClient, slotId: string): Promise<OfferTest | null>;
  exposed(client: pg.PoolClient, testId: string, arm: number, contactId: string, now: Date): Promise<void>;
};

@Injectable()
export class OffersService {
  private readonly histories = new Map<string, { at: number; value: Map<string, ArmHistory> }>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
  ) {}

  /** GET /v1/personal/offers[?brandId=]: the offers (not archived) and their slots. */
  async list(company: CompanyContext, brandId?: string) {
    if (brandId && !isUuid(brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const slots = (await client.query<SlotRow>(`SELECT * FROM personal.offer_slots WHERE ($1::uuid IS NULL OR brand_id = $1) ORDER BY key`, [brandId ?? null])).rows.filter((row) => visibleBrand(company, row.brand_id));
      const bySlot = new Map(slots.map((slot) => [slot.id, slot]));
      const rows = (await client.query<OfferRow>(`SELECT * FROM personal.offers WHERE status <> 'archived' ORDER BY position, created_at LIMIT 500`)).rows.filter((row) => bySlot.has(row.slot_id));
      return { slots: slots.map(slotView), items: rows.map((row) => offerView(row, bySlot.get(row.slot_id)!)) };
    });
  }

  private async read(client: pg.PoolClient, company: CompanyContext, body: unknown, partial: OfferRow | null) {
    const input = objectWithOnly(body, ['brandId', 'slot', 'name', 'kind', 'costPct', 'code', 'content', 'segmentId', 'position']);
    const problems: FieldProblem[] = [];
    const brandId = partial ? partial.brand_id : typeof input.brandId === 'string' && isUuid(input.brandId) ? input.brandId : null;
    if (!brandId) problems.push({ field: 'brandId', code: 'field_required' });
    else if (!partial && (!visibleBrand(company, brandId) || !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    const slot = partial ? null : typeof input.slot === 'string' ? input.slot.trim() : '';
    if (!partial && (!slot || !KEY.test(slot) || slot === 'code' || slot === 'end_date')) problems.push({ field: 'slot', code: slot ? 'field_invalid' : 'field_required' });
    const name = typeof input.name === 'string' ? input.name.trim() : (partial?.name ?? '');
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const kind = (input.kind ?? partial?.kind ?? 'discount') as OfferRow['kind'];
    if (!(OFFER_KINDS as readonly string[]).includes(kind)) problems.push({ field: 'kind', code: 'invalid_choice' });
    let costPct = partial ? Number(partial.cost_pct) : 0;
    if (input.costPct !== undefined) {
      if (typeof input.costPct !== 'number' || !Number.isFinite(input.costPct) || input.costPct < 0 || input.costPct > 100 || Math.round(input.costPct * 100) !== input.costPct * 100) problems.push({ field: 'costPct', code: 'field_invalid' });
      else costPct = input.costPct;
    }
    let code = partial?.code ?? null;
    if (input.code !== undefined) {
      if (input.code === null || input.code === '') code = null;
      else if (typeof input.code !== 'string' || !CODE.test(input.code.trim())) problems.push({ field: 'code', code: 'field_invalid' });
      else code = input.code.trim();
    }
    const content = input.content === undefined && partial ? partial.content : readTexts(input.content, 'content', problems);
    let segmentId = input.segmentId === undefined ? (partial?.segment_id ?? null) : input.segmentId === null || input.segmentId === '' ? null : String(input.segmentId);
    if (segmentId && (!isUuid(segmentId) || !(await client.query(`SELECT 1 FROM segments.segments WHERE id = $1 AND status = 'active'`, [segmentId])).rowCount)) {
      problems.push({ field: 'segmentId', code: 'invalid_choice' });
      segmentId = null;
    }
    let position = partial?.position ?? 0;
    if (input.position !== undefined) {
      if (typeof input.position !== 'number' || !Number.isInteger(input.position) || input.position < 0 || input.position > 999) problems.push({ field: 'position', code: 'field_invalid' });
      else position = input.position;
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId: brandId!, slot, name, kind, costPct, code, content, segmentId, position };
  }

  private async slotRow(client: pg.PoolClient, id: string): Promise<SlotRow> {
    return (await client.query<SlotRow>('SELECT * FROM personal.offer_slots WHERE id = $1', [id])).rows[0]!;
  }

  /** POST /v1/personal/offers (content:edit): the slot is made with the first offer in it. */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const value = await this.read(client, company, body, null);
      const slot = (
        await client.query<SlotRow>(
          `INSERT INTO personal.offer_slots (brand_id, key) VALUES ($1, $2) ON CONFLICT (tenant_id, brand_id, key) DO UPDATE SET key = EXCLUDED.key RETURNING *`,
          [value.brandId, value.slot],
        )
      ).rows[0]!;
      const row = (
        await client.query<OfferRow>(
          `INSERT INTO personal.offers (brand_id, slot_id, name, kind, cost_pct, code, content, segment_id, position, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [value.brandId, slot.id, value.name, value.kind, value.costPct, value.code, JSON.stringify(value.content), value.segmentId, value.position, company.userId],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'personal_offer', id: row.id, label: row.name }, after: { slot: slot.key, kind: row.kind, costPct: value.costPct, code: row.code, segmentId: row.segment_id, status: row.status } });
      return offerView(row, slot);
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<OfferRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<OfferRow>('SELECT * FROM personal.offers WHERE id = $1', [id])).rows[0];
    if (!row || !visibleBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** PUT /v1/personal/offers/:id (content:edit). */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (before.status === 'archived') throw new ApiError(409, 'personal_archived');
      const value = await this.read(client, company, body, before);
      const row = (
        await client.query<OfferRow>(`UPDATE personal.offers SET name = $2, kind = $3, cost_pct = $4, code = $5, content = $6, segment_id = $7, position = $8, updated_at = now() WHERE id = $1 RETURNING *`, [
          id,
          value.name,
          value.kind,
          value.costPct,
          value.code,
          JSON.stringify(value.content),
          value.segmentId,
          value.position,
        ])
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'personal_offer', id, label: row.name },
        before: { name: before.name, kind: before.kind, costPct: Number(before.cost_pct), code: before.code, segmentId: before.segment_id },
        after: { name: row.name, kind: row.kind, costPct: Number(row.cost_pct), code: row.code, segmentId: row.segment_id },
      });
      return offerView(row, await this.slotRow(client, row.slot_id));
    });
  }

  /** POST /v1/personal/offers/:id/status { status } (content:edit). */
  async setStatus(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const status = objectWithOnly(body, ['status']).status as Status;
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (!MOVES[before.status].includes(status)) throw new ApiError(409, 'personal_status_not_allowed');
      const row = (await client.query<OfferRow>('UPDATE personal.offers SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, status])).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'personal_offer', id, label: row.name }, before: { status: before.status }, after: { status } });
      return offerView(row, await this.slotRow(client, row.slot_id));
    });
  }

  private async slot(client: pg.PoolClient, company: CompanyContext, id: string): Promise<SlotRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<SlotRow>('SELECT * FROM personal.offer_slots WHERE id = $1', [id])).rows[0];
    if (!row || !visibleBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** PUT /v1/personal/slots/:id { controlPct } (content:edit). */
  async updateSlot(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['controlPct']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.slot(client, company, id);
      const problems: FieldProblem[] = [];
      const controlPct = readControl(input.controlPct, before.control_pct, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const row = (await client.query<SlotRow>('UPDATE personal.offer_slots SET control_pct = $2 WHERE id = $1 RETURNING *', [id, controlPct])).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'personal_offer', id, label: `slot ${row.key}` }, before: { controlPct: before.control_pct }, after: { controlPct } });
      return slotView(row);
    });
  }

  // ------------------------------------------------------------ learning

  /**
   * The measured results of a slot's offers per context (personalised decisions with an outcome): each
   * person counts once per offer (their first measured decision with it decides the context and
   * whether they bought), so many emails or page views of one person are one person.
   */
  private async history(client: pg.PoolClient, slotId: string, fresh = false): Promise<Map<string, ArmHistory>> {
    const cached = this.histories.get(slotId);
    if (!fresh && cached && Date.now() - cached.at < HISTORY_TTL_MS) return cached.value;
    const { rows } = await client.query<{ choice: string; context: string; shown: number; bought: number }>(
      `WITH firsts AS (
         SELECT DISTINCT ON (contact_id, choice) choice, coalesce(context->>'context', 'none|none') AS context, converted_at
           FROM personal.decisions
          WHERE kind = 'offer' AND subject_id = $1 AND contact_id IS NOT NULL AND arm = 'personal' AND evaluated_at IS NOT NULL AND channel IN ('email', 'sdk')
          ORDER BY contact_id, choice, decided_at)
       SELECT choice, context, count(*)::int AS shown, count(converted_at)::int AS bought FROM firsts GROUP BY 1, 2`,
      [slotId],
    );
    const value = historiesOf(rows);
    this.histories.set(slotId, { at: Date.now(), value });
    return value;
  }

  /** The open offers of a slot, in order. */
  private async openOffers(client: pg.PoolClient, slotId: string): Promise<OfferRow[]> {
    return (await client.query<OfferRow>(`SELECT * FROM personal.offers WHERE slot_id = $1 AND status = 'live' ORDER BY position, created_at`, [slotId])).rows;
  }

  private tests: OfferTests | null = null;

  /** M27-02: while an offer test runs on a slot, people get their arm's offer instead of the bandit's choice. */
  useTests(tests: OfferTests): void {
    this.tests = tests;
  }

  private async testOf(client: pg.PoolClient, slotId: string): Promise<OfferTest | null> {
    return this.tests ? this.tests.running(client, slotId) : null;
  }

  /** The choice for one person (no database writes). */
  decide(slot: SlotRow, offers: OfferRow[], histories: Map<string, ArmHistory>, person: PersonContext, personKey: string, now: Date, test: OfferTest | null = null): OfferChoice {
    const context = contextOf(person);
    const open = offers.filter((offer) => !offer.segment_id);
    if (!person.profiling) return { offer: open[0] ?? null, arm: 'default', context: 'none|none' };
    if (inControl(slot.id, personKey, slot.control_pct)) return { offer: null, arm: 'control', context };
    if (test) {
      // M27-02: the consent rules and the control group above are unchanged; the arm replaces the bandit.
      const arm = armOf(test.id, personKey, test.shares);
      const offer = offers.find((item) => item.id === test.offerIds[arm]);
      if (offer) return { offer, arm: 'personal', context, test: { id: test.id, arm } };
    }
    const eligible = offers.filter((offer) => !offer.segment_id || person.segments.includes(offer.segment_id));
    if (!eligible.length) return { offer: null, arm: 'personal', context };
    const random = seeded(seedOf(`${slot.id}:${personKey}:${now.toISOString().slice(0, 10)}`));
    const arms: Arm[] = eligible.map((offer) => ({ id: offer.id, costPct: Number(offer.cost_pct) }));
    const chosen = chooseArm(arms, histories, context, random);
    return { offer: eligible.find((offer) => offer.id === chosen.id)!, arm: 'personal', context };
  }

  /** GET /v1/personal/slots/:id/learning: per offer and context, what was measured and the share it now gets. */
  async learning(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const slot = await this.slot(client, company, id);
      const offers = await this.openOffers(client, slot.id);
      const histories = await this.history(client, slot.id, true);
      const arms = offers.map((offer) => ({ id: offer.id, costPct: Number(offer.cost_pct) }));
      const contexts = [...new Set([...histories.values()].flatMap((history) => [...history.byContext.keys()]))].sort();
      const rows = contexts.map((context) => {
        const share = arms.length ? shareOfChoices(arms, histories, context, 400, seedOf(`${slot.id}:${context}`)) : {};
        return {
          context,
          offers: offers.map((offer) => {
            const here = histories.get(offer.id)?.byContext.get(context) ?? { shown: 0, bought: 0 };
            const { alpha, beta } = posterior(histories.get(offer.id), context);
            return { offerId: offer.id, shown: here.shown, bought: here.bought, rate: here.shown ? Math.round((here.bought / here.shown) * 1000) / 1000 : null, expected: Math.round((alpha / (alpha + beta)) * 1000) / 1000, share: share[offer.id] ?? 0 };
          }),
        };
      });
      const totals = offers.map((offer) => ({ offerId: offer.id, name: offer.name, costPct: Number(offer.cost_pct), shown: histories.get(offer.id)?.overall.shown ?? 0, bought: histories.get(offer.id)?.overall.bought ?? 0, learning: (histories.get(offer.id)?.overall.shown ?? 0) < LEARNING_MIN }));
      return { slot: slotView(slot), learningMin: LEARNING_MIN, totals, contexts: rows };
    });
  }

  /** GET /v1/personal/slots/:id/try?contact= (contacts:view too): what the person would get now, and why. */
  async tryFor(company: CompanyContext, id: string, contact: unknown, now = new Date()) {
    if (!can(company, 'contacts:view') || !can(company, 'campaigns:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const slot = await this.slot(client, company, id);
      const contactId = await findContact(client, company, contact, slot.brand_id);
      const person = await loadPerson(client, contactId);
      if (!person) throw ApiError.invalidFields([{ field: 'contact', code: 'invalid_choice' }]);
      const choice = this.decide(slot, await this.openOffers(client, slot.id), await this.history(client, slot.id), person, person.contactId, now, await this.testOf(client, slot.id));
      const text = choice.offer ? textIn(choice.offer.content, person.language) : null;
      return { arm: choice.arm, context: choice.arm === 'default' ? null : choice.context, offer: choice.offer ? { id: choice.offer.id, name: choice.offer.name, code: choice.offer.code, costPct: Number(choice.offer.cost_pct) } : null, language: text?.language ?? null, text: text?.text ?? null };
    });
  }

  /** Send time: the {{offer_<slot>}} values of the recipients (nothing for the control group). */
  async valuesForSend(client: pg.PoolClient, brandId: string, keys: string[], recipients: { contactId: string | null; ref: string }[], language: Language, now = new Date()): Promise<Map<string, Record<string, string>>> {
    const out = new Map<string, Record<string, string>>();
    const slots = (await client.query<SlotRow>(`SELECT * FROM personal.offer_slots WHERE brand_id = $1 AND key = ANY($2::text[])`, [brandId, keys])).rows;
    if (!slots.length) return out;
    const start = performance.now();
    const people = await loadPeople(client, recipients.map((item) => item.contactId).filter((id): id is string => Boolean(id)));
    const loaded = await Promise.all(slots.map(async (slot) => ({ slot, offers: await this.openOffers(client, slot.id), histories: await this.history(client, slot.id), test: await this.testOf(client, slot.id) })));
    const base = since(start) / recipients.length;
    const log = [];
    for (const recipient of recipients) {
      const person = (recipient.contactId && people.get(recipient.contactId)) || anonymous(language);
      const values: Record<string, string> = {};
      for (const { slot, offers, histories, test } of loaded) {
        if (!offers.length) continue;
        const one = performance.now();
        const choice = this.decide(slot, offers, histories, person, person.contactId || recipient.ref, now, test);
        if (choice.test && person.contactId) await this.tests!.exposed(client, choice.test.id, choice.test.arm, person.contactId, now);
        const text = choice.offer ? textIn(choice.offer.content, choice.offer.content[language] ? language : person.language) : null;
        if (choice.offer && text) values[`offer_${slot.key}`] = offerAsText(text.text, choice.offer.code, CODE_WORD[text.language]);
        if (person.contactId) log.push({ brandId, kind: 'offer' as const, subjectId: slot.id, contactId: person.contactId, arm: choice.arm, choice: choice.offer?.id ?? 'none', channel: 'email' as const, context: { context: choice.context }, latencyMs: base + since(one) });
      }
      out.set(recipient.ref, values);
    }
    await this.decisions.log(client, log, now);
    return out;
  }

  /**
   * POST /v1/public/cdp/offer { writeKey, slot, userId? (server keys), anonymousId?, deviceId?, language? }:
   * the offer for this visitor now (none for the control group). Public keys: own visitor only.
   */
  async fetch(raw: unknown, meta: SdkMeta, now = new Date()) {
    const start = performance.now();
    const body = objectWithOnly(parseSdkBody(raw), ['writeKey', 'slot', 'userId', 'anonymousId', 'deviceId', 'language']);
    if (typeof body.slot !== 'string' || !KEY.test(body.slot)) throw ApiError.invalidFields([{ field: 'slot', code: 'field_required' }]);
    const source = await sdkSource(this.database, body, meta, 'personal-offer', 6000);
    if (!source.brand_id) return { offer: null, reason: 'no_brand' };
    const key = body.slot;
    return this.database.inTenant(source.tenant_id, async (client) => {
      const slot = (await client.query<SlotRow>(`SELECT * FROM personal.offer_slots WHERE brand_id = $1 AND key = $2`, [source.brand_id, key])).rows[0];
      if (!slot) return { offer: null };
      const offers = await this.openOffers(client, slot.id);
      if (!offers.length) return { offer: null };
      const who = await sdkPerson(client, this.config.authSecret, source, sdkIds(body));
      const requested = typeof body.language === 'string' && (LANGUAGES as readonly string[]).includes(body.language) ? (body.language as Language) : null;
      const person: PersonContext = (who.contactId && (await loadPerson(client, who.contactId))) || anonymous(requested ?? 'en');
      const choice = this.decide(slot, offers, await this.history(client, slot.id), person, person.contactId || who.device || 'visitor', now, await this.testOf(client, slot.id));
      if (choice.test && person.contactId) await this.tests!.exposed(client, choice.test.id, choice.test.arm, person.contactId, now);
      const [decisionId] = await this.decisions.log(client, [{ brandId: slot.brand_id, kind: 'offer', subjectId: slot.id, contactId: person.contactId || null, arm: choice.arm, choice: choice.offer?.id ?? 'none', channel: 'sdk', context: { context: choice.context }, latencyMs: since(start) }], now);
      const text = choice.offer ? textIn(choice.offer.content, requested ?? person.language) : null;
      if (!choice.offer || !text) return { offer: null, decisionId };
      return { offer: { decisionId, kind: choice.offer.kind, code: choice.offer.code, language: text.language, dir: text.language === 'ar' ? 'rtl' : 'ltr', ...text.text } };
    });
  }
}
