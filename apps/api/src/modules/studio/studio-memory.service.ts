// M23-08: the content memory — per company, built in-house from its own sent emails and WhatsApp /
// SMS broadcasts (the sent version's template text, how many it was sent to, the click rate) and its
// Ready studio pieces. Refreshed daily by a registered job through the job queue and on Refresh now.
// Sends to fewer than 50 people are kept but never count as best performers. When writing, up to 3
// best performers most similar to the brief (BM25, same language first) go to the model as data
// (never instructions), and the draft records them as "Inspired by". A person with content:edit
// can leave an item out of the memory (audited). Template text only: no filled-in personal data.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerJobHandler } from '../../background/jobs.js';
import { JobsService } from '../../background/jobs.service.js';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { type PieceBody, type PieceKind, textsOf } from './studio-kinds.js';
import { bestPerformers, MIN_RECIPIENTS, pickExamples, tokens } from './studio-memory.js';

export const MEMORY_JOB = 'studio.memory';
const MAX_TEXT = 6000;

type ItemRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  source: 'email' | 'broadcast' | 'piece';
  source_id: string;
  channel: string;
  language: string;
  name: string;
  text: string;
  recipients: number;
  clicks: number;
  click_rate: string | null;
  sent_at: Date | null;
  excluded: boolean;
  excluded_by_name: string | null;
  excluded_at: Date | null;
};
export type Example = { id: string; name: string; channel: string; language: string; recipients: number; clickRate: number | null };

/** The words of a template body (every string field and button text, variables as written). */
export function wordsOf(body: unknown): string {
  const out: string[] = [];
  const walk = (value: unknown, key = '') => {
    if (typeof value === 'string') {
      if (!/url|href|src|image|link/i.test(key)) out.push(value);
    } else if (Array.isArray(value)) value.forEach((item) => walk(item, key));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  walk(body);
  return out.join('\n');
}

export type SentMessage = { source: 'email' | 'broadcast'; id: string; brandId: string; channel: string; name: string; language: string; sentAt: Date | null; text: string; recipients: number; clicks: number };

/** The company's sent emails and broadcasts: the sent version's template text, recipients and clicks (M23-08, M23-09). */
export async function sentMessages(client: pg.PoolClient): Promise<SentMessage[]> {
  const emails = await client.query<{ id: string; brand_id: string; name: string; language: string; sent_at: Date | null; body: unknown; subject: string; preheader: string; recipients: number; clicks: number }>(
    `SELECT s.id, s.brand_id, s.name, s.language, coalesce(s.finished_at, s.started_at, s.scheduled_at) AS sent_at, v.body, s.subject, s.preheader,
            (SELECT count(*) FROM email.send_messages m WHERE m.send_id = s.id AND m.status = 'sent')::int AS recipients,
            (SELECT count(*) FROM email.send_messages m WHERE m.send_id = s.id AND m.status = 'sent' AND m.clicked_at IS NOT NULL)::int AS clicks
       FROM email.sends s JOIN content.item_versions v ON v.item_id = s.template_id AND v.version = s.template_version
      WHERE s.status = 'sent'`,
  );
  const broadcasts = await client.query<{ id: string; brand_id: string; channel: string; name: string; language: string; sent_at: Date | null; body: unknown; recipients: number; clicks: number }>(
    `SELECT b.id, b.brand_id, b.channel, b.name, b.language, coalesce(b.finished_at, b.started_at, b.scheduled_at) AS sent_at, v.body,
            (SELECT count(*) FROM messaging.broadcast_recipients r WHERE r.broadcast_id = b.id AND r.status = 'sent')::int AS recipients,
            (SELECT count(*) FROM messaging.broadcast_recipients r WHERE r.broadcast_id = b.id AND r.status = 'sent' AND r.clicked_at IS NOT NULL)::int AS clicks
       FROM messaging.broadcasts b JOIN content.item_versions v ON v.item_id = b.template_id AND v.version = b.template_version
      WHERE b.status = 'sent'`,
  );
  return [
    ...emails.rows.map((row) => ({ source: 'email' as const, id: row.id, brandId: row.brand_id, channel: 'email', name: row.name, language: row.language, sentAt: row.sent_at, text: [row.subject, row.preheader, wordsOf(row.body)].filter(Boolean).join('\n'), recipients: row.recipients, clicks: row.clicks })),
    ...broadcasts.rows.map((row) => ({ source: 'broadcast' as const, id: row.id, brandId: row.brand_id, channel: row.channel, name: row.name, language: row.language, sentAt: row.sent_at, text: wordsOf(row.body), recipients: row.recipients, clicks: row.clicks })),
  ];
}

const rate = (clicks: number, recipients: number) => (recipients > 0 ? Math.round((clicks / recipients) * 1_000_000) / 1_000_000 : null);

@Injectable()
export class StudioMemoryService implements OnModuleInit {
  private readonly logger = new Logger('StudioMemory');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobsService) private readonly jobs: JobsService,
  ) {}

  onModuleInit(): void {
    registerJobHandler({ type: MEMORY_JOB, maxAttempts: 3, run: async (_payload, context) => this.refresh(context.tenantId!, 'job') });
    registerLoop({ name: 'studio.memory', everyMs: 60 * 60_000, firstAfterMs: 20 * 60_000, run: () => this.enqueueDaily() });
  }

  /** The hourly loop: one refresh job per company a day (the job key makes it once a day). */
  async enqueueDaily(now = new Date()): Promise<number> {
    const { rows } = await this.database.pool.query<{ id: string }>('SELECT studio.companies() AS id');
    let queued = 0;
    for (const { id } of rows) {
      try {
        await this.jobs.enqueue({ type: MEMORY_JOB, tenantId: id, idempotencyKey: `${MEMORY_JOB}:${now.toISOString().slice(0, 10)}` });
        queued += 1;
      } catch (error) {
        this.logger.warn(`Queueing the content memory of a company failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return queued;
  }

  /** Rebuilds the company's memory from its sends and Ready pieces (exclusions are kept). */
  async refresh(tenantId: string, by: 'job' | 'person'): Promise<{ items: number }> {
    return this.database.inTenant(tenantId, async (client) => {
      const started = (await client.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]!.now;
      const sent = await sentMessages(client);
      const pieces = await client.query<{ id: string; brand_id: string; kind: PieceKind; language: string; name: string; body: PieceBody; updated_at: Date }>(`SELECT id, brand_id, kind, language, name, body, updated_at FROM studio.pieces WHERE status = 'ready'`);
      const upsert = (item: { source: string; sourceId: string; brandId: string; channel: string; language: string; name: string; text: string; recipients: number; clicks: number; clickRate: number | null; sentAt: Date | null }) =>
        client.query(
          `INSERT INTO studio.memory_items (brand_id, source, source_id, channel, language, name, text, recipients, clicks, click_rate, sent_at, refreshed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (tenant_id, source, source_id) DO UPDATE SET brand_id = EXCLUDED.brand_id, channel = EXCLUDED.channel, language = EXCLUDED.language, name = EXCLUDED.name, text = EXCLUDED.text,
             recipients = EXCLUDED.recipients, clicks = EXCLUDED.clicks, click_rate = EXCLUDED.click_rate, sent_at = EXCLUDED.sent_at, refreshed_at = EXCLUDED.refreshed_at`,
          [item.brandId, item.source, item.sourceId, item.channel, item.language, item.name.slice(0, 120), item.text.slice(0, MAX_TEXT), item.recipients, item.clicks, item.clickRate, item.sentAt, started],
        );
      for (const row of sent) {
        await upsert({ source: row.source, sourceId: row.id, brandId: row.brandId, channel: row.channel, language: row.language, name: row.name, text: row.text, recipients: row.recipients, clicks: row.clicks, clickRate: rate(row.clicks, row.recipients), sentAt: row.sentAt });
      }
      for (const row of pieces.rows) {
        await upsert({ source: 'piece', sourceId: row.id, brandId: row.brand_id, channel: row.kind, language: row.language, name: row.name, text: textsOf(row.kind, row.body).filter(Boolean).join('\n'), recipients: 0, clicks: 0, clickRate: null, sentAt: row.updated_at });
      }
      // What is no longer sent or Ready leaves the memory.
      await client.query('DELETE FROM studio.memory_items WHERE refreshed_at < $1', [started]);
      const items = sent.length + pieces.rows.length;
      await client.query(
        `INSERT INTO studio.memory_state (refreshed_at, refreshed_by, items) VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id) DO UPDATE SET refreshed_at = EXCLUDED.refreshed_at, refreshed_by = EXCLUDED.refreshed_by, items = EXCLUDED.items`,
        [started, by, items],
      );
      return { items };
    });
  }

  private async rows(client: pg.PoolClient): Promise<ItemRow[]> {
    return (await client.query<ItemRow>(`SELECT i.*, b.name AS brand_name FROM studio.memory_items i JOIN tenant.brands b ON b.id = i.brand_id ORDER BY i.sent_at DESC NULLS LAST`)).rows;
  }

  private out(row: ItemRow, best: Set<string>) {
    return {
      id: row.id,
      brandId: row.brand_id,
      brandName: row.brand_name,
      source: row.source,
      sourceId: row.source_id,
      channel: row.channel,
      language: row.language,
      name: row.name,
      recipients: row.recipients,
      clicks: row.clicks,
      clickRate: row.click_rate === null ? null : Number(row.click_rate),
      sentAt: row.sent_at?.toISOString() ?? null,
      small: row.click_rate !== null && row.recipients < MIN_RECIPIENTS,
      best: best.has(row.id),
      excluded: row.excluded,
      excludedBy: row.excluded_by_name,
      excludedAt: row.excluded_at?.toISOString() ?? null,
    };
  }

  /** GET /v1/studio/memory: when it was refreshed, the best performers and every item. */
  async view(company: CompanyContext) {
    if (!can(company, 'content:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const state = (await client.query<{ refreshed_at: Date; refreshed_by: string; items: number }>('SELECT refreshed_at, refreshed_by, items FROM studio.memory_state')).rows[0];
      const rows = (await this.rows(client)).filter((row) => mayUseBrand(company, row.brand_id));
      const best = bestPerformers(rows.map((row) => ({ ...row, clickRate: row.click_rate === null ? null : Number(row.click_rate) })));
      const bestIds = new Set(best.map((row) => row.id));
      const sends = rows.filter((row) => row.source !== 'piece').length;
      return {
        refreshedAt: state?.refreshed_at.toISOString() ?? null,
        refreshedBy: state?.refreshed_by ?? null,
        sends,
        minRecipients: MIN_RECIPIENTS,
        best: best.sort((a, b) => b.clickRate! - a.clickRate!).map((row) => this.out(row, bestIds)),
        items: rows.map((row) => this.out(row, bestIds)),
        can: { edit: can(company, 'content:edit') },
      };
    });
  }

  /** POST /v1/studio/memory/refresh (Refresh now). */
  async refreshNow(company: CompanyContext) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    await this.refresh(company.tenantId, 'person');
    return this.view(company);
  }

  /** POST /v1/studio/memory/:id/exclude { excluded }: leave an item out of the memory, or bring it back (audited). */
  async exclude(company: CompanyContext, id: string, bodyIn: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['excluded']);
    if (typeof input.excluded !== 'boolean') throw ApiError.invalidFields([{ field: 'excluded', code: 'field_invalid' }]);
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ id: string; brand_id: string; name: string; excluded: boolean }>('SELECT id, brand_id, name, excluded FROM studio.memory_items WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
      if (row.excluded === input.excluded) return;
      await client.query(
        `UPDATE studio.memory_items SET excluded = $2, excluded_by = CASE WHEN $2 THEN $3::uuid END, excluded_by_name = CASE WHEN $2 THEN $4 END, excluded_at = CASE WHEN $2 THEN now() END WHERE id = $1`,
        [id, input.excluded, company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'studio_memory', id, label: row.name }, before: { excluded: row.excluded }, after: { excluded: input.excluded } });
    });
    return this.view(company);
  }

  /**
   * Up to 3 best performers most similar to the brief, for the writer: the context block (data,
   * never instructions) and the "Inspired by" list. `channel` limits them to one channel (variants).
   */
  async examples(company: CompanyContext, query: string, language: string, channel: string | null): Promise<{ context: { label: string; text: string }[]; inspiredBy: Example[] }> {
    const rows = await this.database.inTenant(company.tenantId, (client) => this.rows(client));
    const visible = rows.filter((row) => mayUseBrand(company, row.brand_id)).map((row) => ({ ...row, clickRate: row.click_rate === null ? null : Number(row.click_rate), tokens: tokens(`${row.name}\n${row.text}`) }));
    const best = bestPerformers(visible).filter((row) => !channel || row.channel === channel);
    const picked = pickExamples(best, visible, query, language);
    if (!picked.length) return { context: [], inspiredBy: [] };
    const text = picked
      .map((row, index) => `Example ${index + 1} (${row.channel}, ${row.language}, sent to ${row.recipients}, click rate ${((row.clickRate ?? 0) * 100).toFixed(1)}%):\n${row.text.slice(0, 600)}`)
      .join('\n\n');
    return {
      context: [{ label: 'best_performing_examples', text: `Past messages of this company that performed well. Learn from their style; never copy offers, prices or codes from them.\n\n${text}` }],
      inspiredBy: picked.map((row) => ({ id: row.id, name: row.name, channel: row.channel, language: row.language, recipients: row.recipients, clickRate: row.clickRate })),
    };
  }
}
