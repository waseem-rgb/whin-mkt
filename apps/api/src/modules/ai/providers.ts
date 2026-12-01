// M02-01: the providers behind one interface (as in WHIN-Finance): fake (deterministic, scriptable),
// off, Cerebras (OpenAI-style HTTPS, no SDK) and Anthropic (Messages API over HTTPS). A provider
// never sees the database, and its errors carry only a short reason: never the prompt, the answer
// or a key.
import { ANTHROPIC_DEFAULT_MODEL, CEREBRAS_TEXT_MODEL } from './ai-config.js';

export type AiMessage = { role: 'user' | 'assistant'; content: string };

export type ProviderRequest = {
  purpose: string;
  /** Fixed instructions (the data rule and the agent's own instructions). */
  system: string;
  messages: AiMessage[];
  /** Answer with one JSON object (matching `schema` when given). */
  json: boolean;
  schema?: Record<string, unknown>;
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Facts the fake provider may use to answer (the agent runtime passes the tool names). */
  meta?: Record<string, unknown>;
};

export type ProviderAnswer = { text: string; usage: { inputTokens: number; outputTokens: number }; model: string };

export interface AiProvider {
  readonly id: string;
  /** Where it processes data: an ISO country code in lower case ("us", "in", "ae") or "local". */
  readonly region: string;
  readonly model: string;
  complete(request: ProviderRequest): Promise<ProviderAnswer>;
}

/** reason: what went wrong in a word. retryable: worth another try (429, 5xx, time-out, network). */
export class AiProviderError extends Error {
  override name = 'AiProviderError';

  constructor(
    readonly reason: 'timeout' | 'rate_limited' | 'server' | 'network' | 'rejected' | 'unauthorized',
    readonly retryable: boolean,
  ) {
    super(`AI provider failed: ${reason}`);
  }

  /** A plain 4xx is the request's own fault and does not mark the provider unwell. */
  get countsForBreaker(): boolean {
    return this.reason !== 'rejected';
  }
}

export function errorOfStatus(status: number): AiProviderError {
  if (status === 429) return new AiProviderError('rate_limited', true);
  if (status >= 500) return new AiProviderError('server', true);
  if (status === 401 || status === 403) return new AiProviderError('unauthorized', false);
  return new AiProviderError('rejected', false);
}

export function asProviderError(error: unknown): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return new AiProviderError('timeout', true);
  if (error instanceof TypeError) return new AiProviderError('network', true);
  return new AiProviderError('rejected', false);
}

/** After 5 failures in a row a provider is left alone for 60 s; then one call is let through. */
export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly limit = 5,
    private readonly openMs = 60_000,
  ) {}

  allows(): boolean {
    if (this.openedAt === null) return true;
    if (this.now() - this.openedAt < this.openMs) return false;
    this.openedAt = this.now();
    return true;
  }

  succeeded(): void {
    this.failures = 0;
    this.openedAt = null;
  }

  failed(): void {
    this.failures += 1;
    if (this.failures >= this.limit) this.openedAt = this.now();
  }

  get isOpen(): boolean {
    return this.openedAt !== null && this.now() - this.openedAt < this.openMs;
  }
}

// ------------------------------------------------------------ fake

/** One scripted answer: text, an object (sent as JSON), an error to throw, or a function of the request. */
export type FakeStep = string | Record<string, unknown> | AiProviderError | ((request: ProviderRequest) => string | Record<string, unknown> | Promise<string | Record<string, unknown>>);

/** Rough tokens: one per 4 characters (deterministic, so tests can count). */
export const fakeTokens = (text: string) => Math.max(1, Math.ceil(text.length / 4));

/**
 * The fake provider: no network. A test scripts its answers (`script`); otherwise it answers
 * deterministically: an agent step first looks at the audience with segments.preview when allowed,
 * then gives a short final answer; any other call echoes a short JSON object.
 */
export class FakeAiProvider implements AiProvider {
  readonly model = 'fake-model';
  readonly requests: ProviderRequest[] = [];
  private readonly steps: FakeStep[] = [];

  constructor(
    readonly id = 'fake',
    readonly region = 'local',
  ) {}

  script(...steps: FakeStep[]): this {
    this.steps.push(...steps);
    return this;
  }

  async complete(request: ProviderRequest): Promise<ProviderAnswer> {
    this.requests.push(request);
    const step = this.steps.shift() ?? defaultFakeAnswer;
    if (step instanceof AiProviderError) throw step;
    const value = typeof step === 'function' ? await step(request) : step;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    const prompt = request.system + request.messages.map((message) => message.content).join('');
    return { text, usage: { inputTokens: fakeTokens(prompt), outputTokens: fakeTokens(text) }, model: this.model };
  }
}

function defaultFakeAnswer(request: ProviderRequest): Record<string, unknown> {
  if (request.purpose === 'agent.step') {
    const tools = (request.meta?.tools as string[] | undefined) ?? [];
    const step = Number(request.meta?.step ?? 1);
    if (step === 1 && tools.includes('segments.preview')) {
      return {
        action: 'tool',
        tool: 'segments.preview',
        input: { rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['IN', 'AE'] }] } } },
      };
    }
    return { action: 'final', answer: { summary: 'Fake provider: the run finished. No real model was called.' } };
  }
  return { answer: 'Fake provider answer' };
}

/** AI is off: there is no model to call. */
export class OffAiProvider implements AiProvider {
  readonly id = 'off';
  readonly region = 'none';
  readonly model = 'none';

  complete(): Promise<ProviderAnswer> {
    return Promise.reject(new AiProviderError('rejected', false));
  }
}

// ------------------------------------------------------------ Cerebras

export const CEREBRAS_URL = 'https://api.cerebras.ai/v1/chat/completions';

export class CerebrasProvider implements AiProvider {
  readonly id = 'cerebras';
  /** Cerebras processes in the United States (WD-27). */
  readonly region = 'us';

  constructor(
    private readonly apiKey: string,
    readonly model = CEREBRAS_TEXT_MODEL,
    private readonly http: typeof fetch = fetch,
    private readonly url = CEREBRAS_URL,
  ) {}

  async complete(request: ProviderRequest): Promise<ProviderAnswer> {
    try {
      // JSON mode with the schema in the instructions; the gateway validates the answer.
      const system = request.json && request.schema
        ? `${request.system}\n\nAnswer with one JSON object only, matching this JSON Schema:\n${JSON.stringify(request.schema)}`
        : request.system;
      const response = await this.http(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          max_tokens: request.maxTokens,
          temperature: request.temperature,
          ...(request.json ? { response_format: { type: 'json_object' } } : {}),
          messages: [{ role: 'system', content: system }, ...request.messages],
        }),
        signal: request.signal,
      });
      if (!response.ok) throw errorOfStatus(response.status);
      const body = (await response.json()) as { model?: string; choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) throw new AiProviderError('rejected', false);
      return { text: content, usage: { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 }, model: body.model ?? this.model };
    } catch (error) {
      throw asProviderError(error);
    }
  }
}

// ------------------------------------------------------------ Anthropic

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

export class AnthropicProvider implements AiProvider {
  readonly id = 'anthropic';
  /** The provider does not promise an Indian or UAE region: treated as outside the region (WD-27). */
  readonly region = 'us';

  constructor(
    private readonly apiKey: string,
    readonly model = ANTHROPIC_DEFAULT_MODEL,
    private readonly http: typeof fetch = fetch,
    private readonly url = ANTHROPIC_URL,
  ) {}

  async complete(request: ProviderRequest): Promise<ProviderAnswer> {
    try {
      const system = request.json
        ? `${request.system}\n\nAnswer with one JSON object only${request.schema ? `, matching this JSON Schema:\n${JSON.stringify(request.schema)}` : '.'}`
        : request.system;
      const response = await this.http(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: this.model, max_tokens: request.maxTokens, temperature: request.temperature, system, messages: request.messages }),
        signal: request.signal,
      });
      if (!response.ok) throw errorOfStatus(response.status);
      const body = (await response.json()) as { model?: string; content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } };
      const text = (body.content ?? []).filter((part) => part.type === 'text').map((part) => part.text ?? '').join('');
      if (!text.trim()) throw new AiProviderError('rejected', false);
      return { text, usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 }, model: body.model ?? this.model };
    } catch (error) {
      throw asProviderError(error);
    }
  }
}
