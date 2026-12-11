// M02-01: the AI gateway, the only way the app talks to a model. For one call it:
//   1. refuses when AI is off, when the company's monthly AI budget is used up (and tells the
//      Owners once a month in the Inbox), or when no provider may process the company's data
//      (residency, WD-27);
//   2. replaces emails, phone numbers and known contact names with placeholders (company setting,
//      default on) and frames contact / user text as data, never instructions;
//   3. calls the providers in order with a time-out, retries with backoff on 429 / 5xx / time-outs
//      (at most 2), a circuit breaker per provider, and falls back to the next provider;
//   4. puts the placeholders back, checks a JSON answer, and meters the call (tokens, cost in USD,
//      latency, outcome) per company and agent.
// M02 system test (CW-3): before the call its cost is estimated (prompt size + the answer's token
// limit, at the dearest allowed provider) and reserved under a per-company lock: a call whose
// estimate would go over the monthly budget is refused. After the call the reservation is settled
// to the real cost; failed and timed-out attempts are charged the estimated input cost each.
// Keys never leave the providers; nothing here logs a prompt or an answer.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { RequestTypeDefinition } from '../inbox/inbox-types.js';
import { InboxService } from '../inbox/inbox.service.js';
import { AI_CONFIG, type AiConfig, costOf, fromMicros, toMicros } from './ai-config.js';
import { purposeTag } from './ai-scope.js';
import { AiProviderHolder } from './ai-provider-holder.js';
import { type AiProcessing, AiSettingsService } from './ai-settings.service.js';
import { DATA_RULE, frame, looksLikeInstructions, withoutOwnFrames } from './injection.js';
import { type AiMessage, type AiProvider, AiProviderError, type ProviderAnswer, type ProviderRequest, CircuitBreaker, fakeTokens } from './providers.js';
import { type RedactionCounts, Redactor } from './redaction.js';
import { type DataRegion, locationOfCode, processingAllowed } from '../tenant/data-region.js';

export type CompleteInput = {
  tenantId: string;
  /** The agent the call is for (metering), e.g. "audience"; "system" for app features. */
  agent: string;
  /** What the call is for, e.g. "agent.step". */
  purpose: string;
  /** Fixed instructions. Never contact data: that goes in `data`. */
  system: string;
  messages: AiMessage[];
  /** Contact or user-supplied text: framed as data and added to the last message. */
  data?: { label: string; text: string }[];
  /** Contact names to replace with placeholders (on top of emails and phone numbers). */
  knownNames?: string[];
  /** Answer with one JSON object; `schema` is shown to the model and `validate` checks the answer. */
  json?: boolean;
  schema?: Record<string, unknown>;
  validate?: (value: unknown) => boolean;
  maxTokens?: number;
  temperature?: number;
  runId?: string | null;
  meta?: Record<string, unknown>;
};

export type CompleteResult = {
  text: string;
  json?: unknown;
  usage: { inputTokens: number; outputTokens: number };
  cost: string;
  provider: string;
  model: string;
  callId: string;
  redacted: RedactionCounts;
  /** "instruction_like": the data looked like it talks to the model. */
  flags: string[];
};

type Outcome = 'reserved' | 'ok' | 'failed' | 'invalid_output' | 'refused_region' | 'refused_budget';

export const BUDGET_NOTICE_TYPE = 'ai.budget-reached';

const BUDGET_NOTICE: RequestTypeDefinition = {
  permission: 'agents:configure',
  describe: {
    name: { en: 'AI budget used up', ar: 'استُنفدت ميزانية الذكاء الاصطناعي', hi: 'AI बजट ख़त्म हो गया' },
    fields: {
      month: { en: 'Month', ar: 'الشهر', hi: 'महीना' },
      budget: { en: 'Monthly AI budget (USD)', ar: 'ميزانية الذكاء الاصطناعي الشهرية (دولار)', hi: 'मासिक AI बजट (USD)' },
      used: { en: 'Used (USD)', ar: 'المستخدم (دولار)', hi: 'इस्तेमाल हुआ (USD)' },
    },
    reasons: {
      ai_budget_reached: {
        en: 'AI calls are paused until next month or until an Owner raises the budget in Settings → AI & agents.',
        ar: 'توقفت طلبات الذكاء الاصطناعي حتى الشهر القادم أو حتى يرفع المالك الميزانية من الإعدادات ← الذكاء الاصطناعي والوكلاء.',
        hi: 'AI कॉल अगले महीने तक या तब तक रुकी हैं जब तक कोई Owner सेटिंग्स → AI और एजेंट में बजट न बढ़ाए।',
      },
    },
  },
  // A notice: approving only marks it seen.
  onApproved: async (client, request) => {
    await client.query('UPDATE inbox.requests SET applied_at = now() WHERE id = $1', [request.id]);
  },
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The model may wrap its JSON in a fence; take what is between the outer braces. */
export function parseJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/**
 * Whether a provider may process this company's data (WD-27, WD-228). M19-07: the general rule for
 * AI, email and messaging providers, against the company's data region (not its country).
 */
export function regionAllows(provider: AiProvider, dataRegion: DataRegion, processing: AiProcessing, devAllow: boolean): boolean {
  return processingAllowed(locationOfCode(provider.region), { dataRegion, outsideRegionAllowed: processing === 'allow-outside-region' || devAllow });
}

@Injectable()
export class AiGateway implements OnModuleInit {
  private readonly logger = new Logger('AiGateway');
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AI_CONFIG) private readonly config: AiConfig,
    @Inject(AiProviderHolder) private readonly holder: AiProviderHolder,
    @Inject(AiSettingsService) private readonly settings: AiSettingsService,
    @Inject(InboxService) private readonly inbox: InboxService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(BUDGET_NOTICE_TYPE, BUDGET_NOTICE);
  }

  /** Tests only. */
  resetBreakers(): void {
    this.breakers.clear();
  }

  breakerOf(providerId: string): CircuitBreaker {
    let breaker = this.breakers.get(providerId);
    if (!breaker) this.breakers.set(providerId, (breaker = new CircuitBreaker()));
    return breaker;
  }

  async complete(input: CompleteInput): Promise<CompleteResult> {
    const started = performance.now();
    const chain = this.holder.chain();
    if (chain[0]!.id === 'off') throw new ApiError(503, 'ai_off');

    // Settings, budget and residency, read together.
    const gate = await this.database.inTenant(input.tenantId, async (client) => {
      const facts = await this.settings.companyFacts(client, input.tenantId);
      const company = await this.settings.company(client);
      const { rows } = await client.query<{ used: string; month: string }>(
        `SELECT coalesce(sum(cost), 0)::text AS used, to_char(now() AT TIME ZONE $1, 'YYYY-MM') AS month
           FROM ai.calls WHERE created_at >= (date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1)`,
        [facts.timeZone],
      );
      return { facts, company, used: rows[0]!.used, month: rows[0]!.month };
    });
    let reservation: string | null = null;
    const meter = (outcome: Outcome, extra: Partial<{ provider: string; model: string; answer: ProviderAnswer; cost: string; attempts: number; redacted: RedactionCounts }> = {}) =>
      reservation ? this.settle(input.tenantId, reservation, outcome, Math.round(performance.now() - started), extra) : this.meter(input, outcome, Math.round(performance.now() - started), extra);

    if (toMicros(gate.used) >= toMicros(gate.company.monthlyBudget)) {
      await this.database.inTenant(input.tenantId, async (client) => {
        await this.recordCall(client, input, 'refused_budget', 0, { provider: chain[0]!.id, model: chain[0]!.model });
        await this.noticeOnce(client, gate.month, gate.company.monthlyBudget, gate.used);
      });
      throw new ApiError(409, 'ai_budget_reached');
    }

    const allowed = chain.filter((provider) => regionAllows(provider, gate.facts.dataRegion, gate.company.aiProcessing, this.config.residencyDevAllow));
    if (!allowed.length) {
      await meter('refused_region', { provider: chain[0]!.id, model: chain[0]!.model });
      throw new ApiError(403, 'ai_region_not_allowed');
    }

    // Personal data out, data framed as data.
    const redactor = gate.company.piiRedaction ? new Redactor(input.knownNames ?? []) : null;
    const clean = (text: string) => (redactor ? redactor.redact(text) : text);
    const flags = [...(input.data ?? []).map((block) => block.text), ...input.messages.filter((message) => message.role === 'user').map((message) => withoutOwnFrames(message.content))].some(looksLikeInstructions)
      ? ['instruction_like']
      : [];
    const messages = input.messages.map((message) => ({ ...message, content: clean(message.content) }));
    if (input.data?.length) {
      const framed = input.data.map((block) => frame(block.label, clean(block.text))).join('\n');
      const last = messages.at(-1);
      if (last?.role === 'user') last.content = `${last.content}\n\n${framed}`;
      else messages.push({ role: 'user', content: framed });
    }
    const request: Omit<ProviderRequest, 'timeoutMs'> = {
      purpose: input.purpose,
      system: `${DATA_RULE}\n\n${input.system}`,
      messages,
      json: input.json ?? false,
      schema: input.schema,
      maxTokens: input.maxTokens ?? 1500,
      temperature: input.temperature ?? 0,
      meta: input.meta,
    };

    // The reservation: the dearest allowed provider, the whole prompt and the answer's token limit.
    const promptTokens = fakeTokens(request.system + request.messages.map((message) => message.content).join('\n'));
    const estimate = (provider: AiProvider, outputTokens: number) => costOf(provider.id, provider.model, promptTokens, outputTokens);
    const reserve = allowed.map((provider) => estimate(provider, request.maxTokens)).reduce((a, b) => (toMicros(a) >= toMicros(b) ? a : b));
    reservation = await this.database.inTenant(input.tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext(app.current_tenant_id()::text || ':ai-budget'))`);
      const { rows } = await client.query<{ used: string }>(
        `SELECT coalesce(sum(cost), 0)::text AS used FROM ai.calls WHERE created_at >= (date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1)`,
        [gate.facts.timeZone],
      );
      if (toMicros(rows[0]!.used) + toMicros(reserve) > toMicros(gate.company.monthlyBudget)) {
        await this.recordCall(client, input, 'refused_budget', 0, { provider: allowed[0]!.id, model: allowed[0]!.model });
        if (toMicros(rows[0]!.used) >= toMicros(gate.company.monthlyBudget)) await this.noticeOnce(client, gate.month, gate.company.monthlyBudget, rows[0]!.used);
        return null;
      }
      return this.recordCall(client, input, 'reserved', 0, { provider: allowed[0]!.id, model: allowed[0]!.model, cost: reserve });
    });
    if (!reservation) throw new ApiError(409, 'ai_budget_reached');

    let attempts = 0;
    let failedCost = 0n;
    for (const provider of allowed) {
      const breaker = this.breakerOf(provider.id);
      if (!breaker.allows()) continue;
      for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
        attempts += 1;
        try {
          const answer = await this.attempt(provider, { ...request, timeoutMs: this.config.timeoutMs });
          breaker.succeeded();
          const text = redactor ? redactor.restore(answer.text) : answer.text;
          const redacted = redactor?.counts() ?? {};
          const cost = costOf(provider.id, provider.model, answer.usage.inputTokens, answer.usage.outputTokens);
          let json: unknown;
          if (input.json) {
            json = parseJsonObject(text);
            if (json === undefined || (input.validate && !input.validate(json))) {
              await meter('invalid_output', { provider: provider.id, model: provider.model, answer, cost, attempts, redacted });
              throw new ApiError(502, 'ai_invalid_output');
            }
          }
          const callId = await meter('ok', { provider: provider.id, model: provider.model, answer, cost, attempts, redacted });
          return { text, ...(input.json ? { json } : {}), usage: answer.usage, cost, provider: provider.id, model: provider.model, callId, redacted, flags };
        } catch (error) {
          if (error instanceof ApiError) throw error;
          const failure = error instanceof AiProviderError ? error : new AiProviderError('rejected', false);
          // A failed or timed-out attempt may still have been charged: count its input.
          failedCost += toMicros(estimate(provider, 0));
          if (failure.countsForBreaker) breaker.failed();
          this.logger.warn(`AI provider ${provider.id} failed (${input.purpose}): ${failure.reason}`);
          if (!failure.retryable || attempt === this.config.maxRetries || !breaker.allows()) break;
          await sleep(this.config.retryDelayMs * 2 ** attempt);
        }
      }
    }
    await meter('failed', { provider: allowed[0]!.id, model: allowed[0]!.model, attempts, cost: fromMicros(failedCost) });
    throw new ApiError(503, 'ai_unavailable');
  }

  /**
   * M23-03: a media provider's price (an image, a video render, a voice-over) reserved from the
   * company's monthly AI budget under the same lock as model calls; refused (409 ai_budget_reached)
   * when it would go over. Settled with settleSpend after the provider answers.
   */
  async reserveSpend(input: { tenantId: string; agent: string; purpose: string; provider: string; model: string; cost: string; runId?: string | null }): Promise<string> {
    const call: CompleteInput = { tenantId: input.tenantId, agent: input.agent, purpose: input.purpose, runId: input.runId ?? undefined, system: '', messages: [] };
    const id = await this.database.inTenant(input.tenantId, async (client) => {
      const facts = await this.settings.companyFacts(client, input.tenantId);
      const company = await this.settings.company(client);
      await client.query(`SELECT pg_advisory_xact_lock(hashtext(app.current_tenant_id()::text || ':ai-budget'))`);
      const { rows } = await client.query<{ used: string; month: string }>(
        `SELECT coalesce(sum(cost), 0)::text AS used, to_char(now() AT TIME ZONE $1, 'YYYY-MM') AS month FROM ai.calls WHERE created_at >= (date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1)`,
        [facts.timeZone],
      );
      if (toMicros(rows[0]!.used) + toMicros(input.cost) > toMicros(company.monthlyBudget)) {
        await this.recordCall(client, call, 'refused_budget', 0, { provider: input.provider, model: input.model });
        if (toMicros(rows[0]!.used) >= toMicros(company.monthlyBudget)) await this.noticeOnce(client, rows[0]!.month, company.monthlyBudget, rows[0]!.used);
        return null;
      }
      return this.recordCall(client, call, 'reserved', 0, { provider: input.provider, model: input.model, cost: input.cost });
    });
    if (!id) throw new ApiError(409, 'ai_budget_reached');
    return id;
  }

  /**
   * M23-11: before a campaign kit starts — the month's budget left, and an estimate for `calls`
   * model calls (the dearest provider of the chain, a full prompt and answer each).
   */
  async kitRoom(tenantId: string, calls: number): Promise<{ left: string; text: string }> {
    const chain = this.holder.chain();
    const each = chain.filter((provider) => provider.id !== 'off').map((provider) => toMicros(costOf(provider.id, provider.model, 4000, 1500)));
    const text = fromMicros((each.length ? each.reduce((a, b) => (a > b ? a : b)) : 0n) * BigInt(Math.max(0, calls)));
    return this.database.inTenant(tenantId, async (client) => {
      const facts = await this.settings.companyFacts(client, tenantId);
      const company = await this.settings.company(client);
      const { rows } = await client.query<{ used: string }>(
        `SELECT coalesce(sum(cost), 0)::text AS used FROM ai.calls WHERE created_at >= (date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1)`,
        [facts.timeZone],
      );
      const left = toMicros(company.monthlyBudget) - toMicros(rows[0]!.used);
      return { left: fromMicros(left > 0n ? left : 0n), text };
    });
  }

  /** M23-03: the media call's outcome and its real price (0 when the provider failed before charging). */
  async settleSpend(tenantId: string, id: string, result: { ok: boolean; cost: string; latencyMs: number }): Promise<void> {
    await this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE ai.calls SET outcome = $2, cost = $3, latency_ms = $4, attempts = 1 WHERE id = $1`, [id, result.ok ? 'ok' : 'failed', result.cost, result.latencyMs]),
    );
  }

  private async attempt(provider: AiProvider, request: ProviderRequest): Promise<ProviderAnswer> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new AiProviderError('timeout', true));
      }, request.timeoutMs);
    });
    try {
      return await Promise.race([provider.complete({ ...request, signal: controller.signal }), timedOut]);
    } catch (error) {
      if (controller.signal.aborted) throw new AiProviderError('timeout', true);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Settles a reservation to what the call really cost. */
  private async settle(tenantId: string, id: string, outcome: Outcome, latencyMs: number, extra: Parameters<AiGateway['recordCall']>[4]): Promise<string> {
    await this.database.inTenant(tenantId, (client) =>
      client.query(
        `UPDATE ai.calls SET outcome = $2, provider = $3, model = $4, input_tokens = $5, output_tokens = $6, cost = $7, latency_ms = $8, attempts = $9, redacted = $10 WHERE id = $1`,
        [id, outcome, extra.provider ?? 'none', extra.model ?? 'none', extra.answer?.usage.inputTokens ?? 0, extra.answer?.usage.outputTokens ?? 0, extra.cost ?? '0', latencyMs, extra.attempts ?? 0, JSON.stringify(extra.redacted ?? {})],
      ),
    );
    return id;
  }

  private meter(input: CompleteInput, outcome: Outcome, latencyMs: number, extra: Parameters<AiGateway['recordCall']>[4]): Promise<string> {
    return this.database.inTenant(input.tenantId, (client) => this.recordCall(client, input, outcome, latencyMs, extra));
  }

  private async recordCall(
    client: pg.PoolClient,
    input: CompleteInput,
    outcome: Outcome,
    latencyMs: number,
    extra: Partial<{ provider: string; model: string; answer: ProviderAnswer; cost: string; attempts: number; redacted: RedactionCounts }>,
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO ai.calls (agent, purpose, provider, model, run_id, input_tokens, output_tokens, cost, latency_ms, outcome, attempts, redacted, purpose_tag)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        input.agent,
        input.purpose.slice(0, 80),
        extra.provider ?? 'none',
        extra.model ?? 'none',
        input.runId ?? null,
        extra.answer?.usage.inputTokens ?? 0,
        extra.answer?.usage.outputTokens ?? 0,
        extra.cost ?? '0',
        latencyMs,
        outcome,
        extra.attempts ?? 0,
        JSON.stringify(extra.redacted ?? {}),
        purposeTag(),
      ],
    );
    return rows[0]!.id;
  }

  /** One Inbox notice to the Owners per month when the budget is used up. */
  private async noticeOnce(client: pg.PoolClient, month: string, budget: string, used: string): Promise<void> {
    const claimed = await client.query(
      `INSERT INTO ai.company_settings (tenant_id, budget_notice_month) VALUES (app.current_tenant_id(), $1)
       ON CONFLICT (tenant_id) DO UPDATE SET budget_notice_month = $1 WHERE ai.company_settings.budget_notice_month IS DISTINCT FROM $1
       RETURNING tenant_id`,
      [month],
    );
    if (!claimed.rowCount) return;
    const { rows } = await client.query<{ id: string; name: string }>(
      `SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.role = 'owner' ORDER BY u.created_at LIMIT 1`,
    );
    const owner = rows[0];
    if (!owner) return;
    await this.inbox.raise(client, {
      type: BUDGET_NOTICE_TYPE,
      title: `AI budget used up for ${month}`,
      record: { type: 'ai_settings', label: month },
      requestedBy: { type: 'agent', agentName: 'AI budget', onBehalfOf: { id: owner.id, name: owner.name } },
      after: { month, budget, used },
      reasons: [{ code: 'ai_budget_reached' }],
      risk: 'high',
    });
  }
}
