// M02-01: what the environment says about AI, read once at start-up (as in WHIN-Finance). Keys come
// only from the environment (CEREBRAS_API_KEY, ANTHROPIC_API_KEY): never stored, never logged.
// loadConfig() calls checkAiEnv() so a bad setting stops the API with every problem named.

export const AI_PROVIDER_NAMES = ['off', 'fake', 'cerebras', 'anthropic'] as const;
export type AiProviderName = (typeof AI_PROVIDER_NAMES)[number];

/** Cerebras models (as in WHIN-Finance): the text model, and the one that can read an image. */
export const CEREBRAS_TEXT_MODEL = 'gpt-oss-120b';
export const CEREBRAS_IMAGE_MODEL = 'qwen-3.8-27b';
/** A current Claude model; AI_ANTHROPIC_MODEL changes it. */
export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5';

/** USD per million tokens, as decimal strings (never floats). Fake has a price so budgets can be tested. */
export const PRICES: Record<string, { input: string; output: string }> = {
  'fake:fake-model': { input: '1.00', output: '2.00' },
  [`cerebras:${CEREBRAS_TEXT_MODEL}`]: { input: '0.35', output: '0.75' },
  [`cerebras:${CEREBRAS_IMAGE_MODEL}`]: { input: '0.35', output: '0.75' },
  [`anthropic:${ANTHROPIC_DEFAULT_MODEL}`]: { input: '3.00', output: '15.00' },
};
/** A model with no price in the table is charged at this (conservative) price. */
export const FALLBACK_PRICE = { input: '3.00', output: '15.00' };

export type AiConfig = {
  /** The provider asked for; with no key it becomes "off". */
  provider: AiProviderName;
  /** Providers tried, in order, when the first fails (AI_FALLBACKS, e.g. "anthropic"). */
  fallbacks: AiProviderName[];
  cerebrasKey: string | null;
  anthropicKey: string | null;
  cerebrasModel: string;
  anthropicModel: string;
  timeoutMs: number;
  /** Retries after a 429, 5xx, time-out or connection problem (per provider). */
  maxRetries: number;
  /** First wait before a retry; doubled each time. */
  retryDelayMs: number;
  /** USD a month per company unless an Owner sets another budget. */
  defaultMonthlyBudget: string;
  /** Local development only: allow providers outside the company's region (refused in production). */
  residencyDevAllow: boolean;
};

const DECIMAL = /^\d{1,10}(\.\d{1,2})?$/;
const on = (value: string | undefined) => /^(1|on|true|yes)$/i.test((value ?? '').trim());

function providerName(value: string | undefined): AiProviderName | null {
  const name = (value ?? 'off').trim().toLowerCase() || 'off';
  return (AI_PROVIDER_NAMES as readonly string[]).includes(name) ? (name as AiProviderName) : null;
}

/** Adds the AI settings' problems to `problems` (called by loadConfig). */
export function checkAiEnv(env: NodeJS.ProcessEnv, problems: string[]): void {
  const production = env.NODE_ENV === 'production';
  const provider = providerName(env.AI_PROVIDER);
  if (!provider) problems.push('AI_PROVIDER must be off, fake, cerebras or anthropic');
  const names = [provider, ...(env.AI_FALLBACKS ?? '').split(',').map((item) => item.trim()).filter(Boolean).map(providerName)];
  if (names.some((name) => name === null)) problems.push('AI_FALLBACKS must be a comma list of cerebras, anthropic or fake');
  if (production) {
    if (names.includes('cerebras') && !env.CEREBRAS_API_KEY?.trim()) problems.push('CEREBRAS_API_KEY is not set but AI_PROVIDER or AI_FALLBACKS uses cerebras');
    if (names.includes('anthropic') && !env.ANTHROPIC_API_KEY?.trim()) problems.push('ANTHROPIC_API_KEY is not set but AI_PROVIDER or AI_FALLBACKS uses anthropic');
    if (names.includes('fake')) problems.push('AI_PROVIDER=fake is for local development and tests only');
    // The hosted test site (PILOT_MODE) holds only made-up data, so it may process AI outside a company's region.
    if (on(env.AI_RESIDENCY_DEV_ALLOW) && !on(env.PILOT_MODE)) problems.push('AI_RESIDENCY_DEV_ALLOW is for local development or the test site (PILOT_MODE) only: leave it off in production');
  }
  const timeout = Number(env.AI_TIMEOUT_MS ?? 30000);
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 300000) problems.push('AI_TIMEOUT_MS must be a whole number of milliseconds from 1000 to 300000');
  if (env.AI_DEFAULT_MONTHLY_BUDGET !== undefined && !DECIMAL.test(env.AI_DEFAULT_MONTHLY_BUDGET.trim())) {
    problems.push('AI_DEFAULT_MONTHLY_BUDGET must be an amount in USD such as 25 or 25.00');
  }
}

export function aiConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const key = (value: string | undefined) => (value?.trim() ? value.trim() : null);
  const cerebrasKey = key(env.CEREBRAS_API_KEY);
  const anthropicKey = key(env.ANTHROPIC_API_KEY);
  const usable = (name: AiProviderName | null): name is AiProviderName =>
    name !== null && name !== 'off' && (name !== 'cerebras' || !!cerebrasKey) && (name !== 'anthropic' || !!anthropicKey);
  const asked = providerName(env.AI_PROVIDER) ?? 'off';
  const fallbacks = (env.AI_FALLBACKS ?? '')
    .split(',')
    .map((item) => providerName(item.trim()))
    .filter(usable)
    .filter((name, index, all) => name !== asked && all.indexOf(name) === index);
  return {
    // A provider without its key is off (nothing is ever sent without a key).
    provider: usable(asked) ? asked : 'off',
    fallbacks,
    cerebrasKey,
    anthropicKey,
    cerebrasModel: env.AI_CEREBRAS_MODEL?.trim() || CEREBRAS_TEXT_MODEL,
    anthropicModel: env.AI_ANTHROPIC_MODEL?.trim() || ANTHROPIC_DEFAULT_MODEL,
    timeoutMs: Number(env.AI_TIMEOUT_MS ?? 30000) || 30000,
    maxRetries: 2,
    retryDelayMs: 500,
    defaultMonthlyBudget: (env.AI_DEFAULT_MONTHLY_BUDGET ?? '25.00').trim() || '25.00',
    residencyDevAllow: on(env.AI_RESIDENCY_DEV_ALLOW) && (env.NODE_ENV !== 'production' || on(env.PILOT_MODE)),
  };
}

export const AI_CONFIG = Symbol('AiConfig');

// ------------------------------------------------------------ money (USD, 6 decimals, BigInt)

/** "0.35" → 350000 (millionths). */
export function toMicros(amount: string): bigint {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole!) * 1_000_000n + BigInt((fraction + '000000').slice(0, 6));
}

export function fromMicros(micros: bigint): string {
  const sign = micros < 0n ? '-' : '';
  const value = micros < 0n ? -micros : micros;
  return `${sign}${value / 1_000_000n}.${String(value % 1_000_000n).padStart(6, '0')}`;
}

/** The cost of one call in USD (6 decimals), rounded up to the next millionth. */
export function costOf(provider: string, model: string, inputTokens: number, outputTokens: number): string {
  const price = PRICES[`${provider}:${model}`] ?? FALLBACK_PRICE;
  const total = BigInt(inputTokens) * toMicros(price.input) + BigInt(outputTokens) * toMicros(price.output);
  return fromMicros((total + 999_999n) / 1_000_000n);
}
