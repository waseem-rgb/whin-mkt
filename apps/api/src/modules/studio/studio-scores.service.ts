// M23-09: the predicted performance score. Per channel (email, WhatsApp, SMS) a ridge regression of
// the click rate on the message's text features is fitted on the company's own past sends to 50+
// people (studio-score.ts); every fit is versioned and audited, refitted daily through the job
// queue and on Retrain (scores:train). Before sending, a template, a studio piece or pasted text
// gets a score: the predicted click rate with an 80% range, its percentile among past sends, what
// raises or lowers it, and a clear note when the model did not beat the naive guess.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerJobHandler } from '../../background/jobs.js';
import { JobsService } from '../../background/jobs.service.js';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { type PieceBody, type PieceKind, textsOf } from './studio-kinds.js';
import { MIN_RECIPIENTS } from './studio-memory.js';
import { sentMessages, wordsOf } from './studio-memory.service.js';
import { type Feature, featuresOf, type Model, percentile, predict, type Sample, trainChannel } from './studio-score.js';

export const SCORE_JOB = 'studio.scores';
export const SCORE_CHANNELS = ['email', 'whatsapp', 'sms'] as const;
export type ScoreChannel = (typeof SCORE_CHANNELS)[number];

type ModelRow = {
  id: string;
  channel: ScoreChannel;
  version: number;
  status: 'ready' | 'refused';
  reason: 'too_few_sends' | 'too_few_holdout' | null;
  have: number | null;
  need: number | null;
  sends: number;
  holdout: number;
  mae_model: string | null;
  mae_naive: string | null;
  beats_naive: boolean | null;
  model: Model | null;
  rates: number[];
  trained_by: 'job' | 'person';
  trained_by_name: string | null;
  trained_at: Date;
};

const round = (value: number, places = 4) => Math.round(value * 10 ** places) / 10 ** places;

@Injectable()
export class StudioScoresService implements OnModuleInit {
  private readonly logger = new Logger('StudioScores');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobsService) private readonly jobs: JobsService,
  ) {}

  onModuleInit(): void {
    registerJobHandler({ type: SCORE_JOB, maxAttempts: 3, run: async (_payload, context) => this.train(context.tenantId!, null) });
    registerLoop({ name: 'studio.scores', everyMs: 60 * 60_000, firstAfterMs: 25 * 60_000, run: () => this.enqueueDaily() });
  }

  /** The hourly loop: one refit job per company a day. */
  async enqueueDaily(now = new Date()): Promise<number> {
    const { rows } = await this.database.pool.query<{ id: string }>('SELECT studio.companies() AS id');
    let queued = 0;
    for (const { id } of rows) {
      try {
        await this.jobs.enqueue({ type: SCORE_JOB, tenantId: id, idempotencyKey: `${SCORE_JOB}:${now.toISOString().slice(0, 10)}` });
        queued += 1;
      } catch (error) {
        this.logger.warn(`Queueing the score models of a company failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return queued;
  }

  /** Fits every channel's model on the company's past sends to 50+ people (a new version each; audited). */
  async train(tenantId: string, person: CompanyContext | null): Promise<void> {
    await this.database.inTenant(tenantId, async (client) => {
      const sent = await sentMessages(client);
      for (const channel of SCORE_CHANNELS) {
        const samples: Sample[] = sent
          .filter((row) => row.channel === channel && row.recipients >= MIN_RECIPIENTS)
          .map((row) => ({ features: featuresOf(row.text, row.language), rate: row.clicks / row.recipients, sentAt: (row.sentAt ?? new Date(0)).getTime() }));
        const fitted = trainChannel(samples);
        const version = ((await client.query<{ v: number }>('SELECT coalesce(max(version), 0)::int AS v FROM studio.score_models WHERE channel = $1', [channel])).rows[0]?.v ?? 0) + 1;
        const values = fitted.ok
          ? ['ready', null, null, null, samples.length, fitted.holdout, round(fitted.maeModel, 6), round(fitted.maeNaive, 6), fitted.beatsNaive, JSON.stringify(fitted.model), JSON.stringify(samples.map((sample) => round(sample.rate, 6)).slice(0, 5000))]
          : ['refused', fitted.reason, fitted.have, fitted.need, samples.length, 0, null, null, null, null, '[]'];
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO studio.score_models (channel, version, status, reason, have, need, sends, holdout, mae_model, mae_naive, beats_naive, model, rates, trained_by, trained_by_name)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
          [channel, version, ...values, person ? 'person' : 'job', person?.userName ?? null],
        );
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'studio_score_model', id: rows[0]!.id, label: `${channel} v${version}` },
          after: fitted.ok ? { channel, version, sends: samples.length, holdout: fitted.holdout, maeModel: round(fitted.maeModel, 6), maeNaive: round(fitted.maeNaive, 6), beatsNaive: fitted.beatsNaive } : { channel, version, refused: fitted.reason, have: fitted.have, need: fitted.need },
        });
      }
    });
  }

  private async latest(client: pg.PoolClient): Promise<Map<ScoreChannel, ModelRow>> {
    const { rows } = await client.query<ModelRow>(`SELECT DISTINCT ON (channel) * FROM studio.score_models ORDER BY channel, version DESC`);
    return new Map(rows.map((row) => [row.channel, row]));
  }

  private modelOut(row: ModelRow | undefined, channel: ScoreChannel) {
    if (!row) return { channel, status: 'none' as const };
    return {
      channel,
      status: row.status,
      version: row.version,
      trainedAt: row.trained_at.toISOString(),
      trainedBy: row.trained_by === 'person' ? row.trained_by_name : null,
      sends: row.sends,
      ...(row.status === 'refused'
        ? { reason: row.reason, have: row.have, need: row.need }
        : { holdout: row.holdout, maeModel: Number(row.mae_model), maeNaive: Number(row.mae_naive), beatsNaive: row.beats_naive }),
    };
  }

  /** GET /v1/studio/scores: the latest model of each channel. */
  async models(company: CompanyContext) {
    if (!can(company, 'content:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const latest = await this.latest(client);
      return { items: SCORE_CHANNELS.map((channel) => this.modelOut(latest.get(channel), channel)), can: { train: can(company, 'scores:train') } };
    });
  }

  /** POST /v1/studio/scores/train (Retrain, scores:train). */
  async retrain(company: CompanyContext) {
    if (!can(company, 'scores:train')) throw ApiError.forbidden();
    await this.train(company.tenantId, company);
    return this.models(company);
  }

  /** POST /v1/studio/scores/score { channel?, templateId? | pieceId? | text, language? } */
  async score(company: CompanyContext, bodyIn: unknown) {
    if (!can(company, 'content:view')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['channel', 'templateId', 'pieceId', 'text', 'language']);
    const problems: FieldProblem[] = [];
    let channel = input.channel as ScoreChannel | undefined;
    let text = '';
    let language = typeof input.language === 'string' ? input.language : 'en';
    await this.database.inTenant(company.tenantId, async (client) => {
      if (input.templateId !== undefined) {
        if (typeof input.templateId !== 'string' || !isUuid(input.templateId)) throw ApiError.notFound();
        const row = (await client.query<{ brand_id: string; channel: string; language: string; body: unknown }>(`SELECT i.brand_id, i.channel, i.language, v.body FROM content.items i JOIN LATERAL (SELECT body FROM content.item_versions WHERE item_id = i.id ORDER BY version DESC LIMIT 1) v ON true WHERE i.id = $1`, [input.templateId])).rows[0];
        if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
        channel ??= row.channel as ScoreChannel;
        language = row.language;
        text = wordsOf(row.body);
      } else if (input.pieceId !== undefined) {
        if (typeof input.pieceId !== 'string' || !isUuid(input.pieceId)) throw ApiError.notFound();
        const row = (await client.query<{ brand_id: string; kind: PieceKind; language: string; body: PieceBody }>('SELECT brand_id, kind, language, body FROM studio.pieces WHERE id = $1', [input.pieceId])).rows[0];
        if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
        language = row.language;
        text = textsOf(row.kind, row.body).filter(Boolean).join('\n');
      } else {
        text = typeof input.text === 'string' ? input.text.trim().slice(0, 6000) : '';
        if (!text) problems.push({ field: 'text', code: 'field_required' });
      }
    });
    channel ??= 'email';
    if (!(SCORE_CHANNELS as readonly string[]).includes(channel)) problems.push({ field: 'channel', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const row = await this.database.inTenant(company.tenantId, async (client) => (await this.latest(client)).get(channel!));
    const model = this.modelOut(row, channel);
    if (!row || row.status !== 'ready' || !row.model) return { channel, available: false, model };
    const features = featuresOf(text, language);
    const result = predict(row.model, features);
    const parts = result.parts.filter((part) => Math.abs(part.effect) >= 0.0005).sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
    const describe = (part: { feature: Feature; effect: number }) => ({ feature: part.feature, present: features[part.feature] > 0, effect: round(part.effect) });
    return {
      channel,
      available: true,
      model,
      rate: round(result.rate),
      low: round(result.low),
      high: round(result.high),
      percentile: percentile(result.rate, row.rates),
      raises: parts.filter((part) => part.effect > 0).slice(0, 3).map(describe),
      lowers: parts.filter((part) => part.effect < 0).slice(0, 3).map(describe),
      beatsNaive: row.beats_naive === true,
    };
  }
}
