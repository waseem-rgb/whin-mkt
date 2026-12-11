// M23-06: channel variants from one master message. From a master (typed, or a studio piece), a
// brand, a language and the channels wanted, the Content agent writes one variant per channel
// through the existing template draft (M05-05: channel fields and limits, SMS parts, the country
// pack's opt-out rules, the WhatsApp stop button and the email unsubscribe line added in code when
// missing). The master's facts (numbers, prices, percentages, codes) are compared with each
// variant: dropped or changed ones are warnings next to that variant. Each variant is a Draft
// template in the approval workflow (never approved or sent by the AI), grouped in a variant set
// that lists every channel with its status and, for a channel that could not be drafted, why.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type Language, LANGUAGES, messageIn } from '../../errors/messages.js';
import { AgentsService } from '../ai/agents.service.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { ContentDraftService } from '../content/content-draft.service.js';
import { TEMPLATE_CHANNELS, type TemplateChannel } from '../content/template-rules.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { numbersIn } from './product-facts.js';
import { type Example, StudioMemoryService } from './studio-memory.service.js';
import { type PieceBody, type PieceKind, textsOf } from './studio-kinds.js';

export const MAX_MASTER = 600;
export const VARIANT_CHANNELS = TEMPLATE_CHANNELS;

export type VariantItem =
  | { channel: TemplateChannel; status: 'created'; templateId: string; runId: string; warnings: FactWarning[]; fixes: string[]; inspiredBy?: Example[] }
  | { channel: TemplateChannel; status: 'failed'; runId: string | null; reasons: { code: string; message?: string }[] };
export type FactWarning = { code: 'fact_dropped'; fact: string };

/** Codes like SAVE20 or DIWALI2026: capital letters and digits together. */
const CODE = /\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{4,20}\b/g;

/** Numbers standing alone (not the digits inside a word or a code such as SAVE20 or zz7). */
const looseNumbers = (text: string) => numbersIn(text.replace(/\p{L}[\p{L}\p{N}_]*\p{N}[\p{L}\p{N}_]*/gu, ' '));

/** The facts a variant must keep: numbers (prices and percentages included) and offer codes. */
export function factsOf(text: string): string[] {
  return [...new Set([...looseNumbers(text), ...(text.match(CODE) ?? [])])].slice(0, 30);
}

/** The facts of the master that the variant's text does not carry (dropped, or changed into another). */
export function factWarnings(facts: string[], text: string): FactWarning[] {
  const numbers = new Set(looseNumbers(text));
  const upper = text.toUpperCase();
  return facts.filter((fact) => (/^[\d.]+$/.test(fact) ? !numbers.has(fact) : !upper.includes(fact))).map((fact) => ({ code: 'fact_dropped' as const, fact }));
}

/** The words of a template body (every string field and button text, variables as written). */
function wordsOf(body: unknown): string {
  const out: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(body);
  return out.join('\n');
}

const clean = (value: string) => value.replace(/[<>{}]/g, '').replace(/[ \t]+/g, ' ').trim();

type SetRow = { id: string; brand_id: string; brand_name: string; name: string; language: Language; master: string; piece_id: string | null; truncated: boolean; facts: string[]; items: VariantItem[]; created_by_name: string; created_at: Date };

@Injectable()
export class StudioVariantsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContentDraftService) private readonly drafts: ContentDraftService,
    @Inject(StudioMemoryService) private readonly memory: StudioMemoryService,
  ) {}

  /** POST /v1/studio/variants { brandId?, pieceId? | master, language, channels[], name? } */
  async create(company: CompanyContext, uiLanguage: Language, bodyIn: unknown) {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['brandId', 'pieceId', 'master', 'language', 'channels', 'name']);
    const problems: FieldProblem[] = [];
    let brandId = input.brandId;
    let master = '';
    let pieceId: string | null = null;
    let truncated = false;
    let language = input.language;
    let title = '';
    if (input.pieceId !== undefined) {
      if (typeof input.pieceId !== 'string' || !isUuid(input.pieceId)) throw ApiError.invalidFields([{ field: 'pieceId', code: 'field_invalid' }]);
      const piece = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string; brand_id: string; kind: PieceKind; language: string; name: string; body: PieceBody; status: string }>('SELECT id, brand_id, kind, language, name, body, status FROM studio.pieces WHERE id = $1', [input.pieceId])).rows[0]);
      if (!piece || !mayUseBrand(company, piece.brand_id)) throw ApiError.notFound();
      if (piece.status === 'archived') throw new ApiError(409, 'studio_piece_archived');
      pieceId = piece.id;
      brandId = piece.brand_id;
      language ??= piece.language;
      title = piece.name;
      const all = clean(textsOf(piece.kind, piece.body).filter(Boolean).join('\n'));
      truncated = all.length > MAX_MASTER;
      master = truncated ? all.slice(0, MAX_MASTER).replace(/\s+\S*$/, '') : all;
    } else {
      master = typeof input.master === 'string' ? clean(input.master) : '';
      if (!master) problems.push({ field: 'master', code: 'field_required' });
      else if (master.length > MAX_MASTER) problems.push({ field: 'master', code: 'field_too_long' });
      title = master.slice(0, 60);
    }
    if (typeof brandId !== 'string' || !isUuid(brandId)) problems.push({ field: 'brandId', code: brandId === undefined ? 'field_required' : 'field_invalid' });
    if (!(LANGUAGES as readonly unknown[]).includes(language)) problems.push({ field: 'language', code: language === undefined ? 'field_required' : 'invalid_choice' });
    const channels = Array.isArray(input.channels) ? [...new Set(input.channels)] : [];
    if (!channels.length || channels.some((item) => !(TEMPLATE_CHANNELS as readonly unknown[]).includes(item))) problems.push({ field: 'channels', code: input.channels === undefined ? 'field_required' : 'invalid_choice' });
    const name = input.name === undefined || input.name === '' ? null : clean(String(input.name)).slice(0, 120);
    if (problems.length) throw ApiError.invalidFields(problems);
    if (!mayUseBrand(company, brandId as string)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);

    // Before any model call: the agent is on and today's cap has room for every channel.
    await this.agents.ensureDailyRoom(company, 'content', channels.length);
    const facts = factsOf(master);
    const brief = {
      goal: 'Adapt the master message below for this channel. Keep its offer and every fact exactly.',
      offer: facts.length ? `Keep exactly: ${facts.join(', ')}`.slice(0, 300) : '',
      keyPoints: master,
    };
    const items: VariantItem[] = [];
    for (const channel of channels as TemplateChannel[]) {
      try {
        const examples = await this.memory.examples(company, master, language as string, channel);
        const { results } = await this.drafts.draft(company, uiLanguage, { brandId, channel, languages: [language], brief, ...(name && { name: `${name} · ${channel}`.slice(0, 120) }) }, { context: examples.context });
        const result = results[0]!;
        if (result.status === 'created') {
          const body = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ body: unknown }>('SELECT body FROM content.item_versions WHERE item_id = $1 ORDER BY version DESC LIMIT 1', [result.templateId])).rows[0]?.body);
          items.push({ channel, status: 'created', templateId: result.templateId, runId: result.runId, warnings: factWarnings(facts, wordsOf(body)), fixes: result.fixes, ...(examples.inspiredBy.length ? { inspiredBy: examples.inspiredBy } : {}) });
        } else {
          items.push({ channel, status: 'failed', runId: result.runId, reasons: result.reasons.map((reason) => ({ code: reason.code, ...(reason.message && { message: reason.message }) })) });
        }
      } catch (error) {
        // A refusal before anything was written (budget, agent off, limits) refuses the whole set.
        if (!(error instanceof ApiError) || !items.some((item) => item.status === 'created')) throw error;
        items.push({ channel, status: 'failed', runId: null, reasons: [{ code: error.code, message: messageIn(error.code, uiLanguage) }] });
      }
    }
    // Stored masked, as studio briefs are (WD-36): emails, phone numbers and known contact names
    // never sit in the set (the facts kept are those of the masked master).
    const stored = await this.agents.maskForStorage(company, { master, name: (name ?? title ?? 'Variants').slice(0, 120) || 'Variants' });
    const storedMaster = stored.master.slice(0, MAX_MASTER) || master.slice(0, MAX_MASTER);
    const storedFacts = factsOf(storedMaster);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const setName = stored.name.slice(0, 120) || 'Variants';
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO studio.variant_sets (brand_id, name, language, master, piece_id, truncated, facts, items, created_by, created_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [brandId, setName, language, storedMaster, pieceId, truncated, JSON.stringify(storedFacts), JSON.stringify(items), company.userId, company.userName],
      );
      const setId = rows[0]!.id;
      await this.audit.record(client, { action: 'create', record: { type: 'studio_variant_set', id: setId, label: setName }, after: { language, channels, created: items.filter((item) => item.status === 'created').map((item) => item.channel), failed: items.filter((item) => item.status === 'failed').map((item) => item.channel), fromPiece: pieceId } });
      return setId;
    });
    return this.get(company, id);
  }

  /** GET /v1/studio/variants */
  async list(company: CompanyContext) {
    if (!can(company, 'content:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<SetRow>(`SELECT s.*, b.name AS brand_name FROM studio.variant_sets s JOIN tenant.brands b ON b.id = s.brand_id ORDER BY s.created_at DESC LIMIT 200`);
      return { items: rows.filter((row) => mayUseBrand(company, row.brand_id)).map((row) => this.summary(row)) };
    });
  }

  /** GET /v1/studio/variants/:id: the set with every channel's template status (live). */
  async get(company: CompanyContext, id: string) {
    if (!can(company, 'content:view')) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<SetRow>(`SELECT s.*, b.name AS brand_name FROM studio.variant_sets s JOIN tenant.brands b ON b.id = s.brand_id WHERE s.id = $1`, [id])).rows[0];
      if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
      const ids = row.items.flatMap((item) => (item.status === 'created' ? [item.templateId] : []));
      const live = ids.length
        ? (
            await client.query<{ id: string; name: string; status: string; version: number; archived: boolean }>(
              `SELECT i.id, i.name, v.status, v.version, i.archived_at IS NOT NULL AS archived FROM content.items i
               JOIN LATERAL (SELECT status, version FROM content.item_versions WHERE item_id = i.id ORDER BY version DESC LIMIT 1) v ON true WHERE i.id = ANY($1)`,
              [ids],
            )
          ).rows
        : [];
      const byId = new Map(live.map((item) => [item.id, item]));
      return {
        ...this.summary(row),
        master: row.master,
        truncated: row.truncated,
        facts: row.facts,
        items: row.items.map((item) => (item.status === 'created' ? { ...item, template: byId.get(item.templateId) ?? null } : item)),
      };
    });
  }

  private summary(row: SetRow) {
    return {
      id: row.id,
      brandId: row.brand_id,
      brandName: row.brand_name,
      name: row.name,
      language: row.language,
      pieceId: row.piece_id,
      channels: row.items.map((item) => ({ channel: item.channel, status: item.status, warnings: item.status === 'created' ? item.warnings.length : 0 })),
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
    };
  }
}
