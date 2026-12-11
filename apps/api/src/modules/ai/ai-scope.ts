// M02 system test (CW-8, CW-3, CW-10): two small helpers shared by the AI features.
//  - Evaluation scope: eval:live wraps its cases in `asEvaluation`; the runs and calls made inside
//    are tagged purpose "eval" (they still count against the company's monthly budget, but the
//    usage card leaves them out).
//  - Per-person limits on AI features, kept in identity.rate_limits (keys start with "ai:"), so
//    they hold across API processes and never grow in memory.
import { AsyncLocalStorage } from 'node:async_hooks';
import type pg from 'pg';
import { ApiError } from '../../errors/api-error.js';
import type { ErrorCode } from '../../errors/messages.js';
import type { CompanyContext } from '../identity/session-context.js';

export type PurposeTag = 'app' | 'eval';
const scope = new AsyncLocalStorage<PurposeTag>();

export function asEvaluation<T>(work: () => Promise<T>): Promise<T> {
  return scope.run('eval', work);
}

export function purposeTag(): PurposeTag {
  return scope.getStore() ?? 'app';
}

/** Requests per person per window. Tests may change them. */
export const AI_LIMITS = {
  windowMs: 60_000,
  copilot: 10,
  'voice.preview': 10,
  'segments.draft': 10,
  'suggest.contact_tags': 30,
  // M03-05: the Strategist agent's plan draft.
  'plans.draft': 5,
  // M05-02: AI alt text for an asset.
  'assets.alt_text': 20,
  // M05-05: the Content agent's drafts (one use per language drafted).
  'content.draft': 10,
  // M07-02: the AI chip that suggests a WhatsApp template's Meta category.
  'templates.category': 20,
  // M07-04: the Content agent's reply draft in a conversation.
  'conversations.draft': 20,
  // M08-04: the Lead agent's scoring weights from won deals.
  'scoring.weights': 10,
  // M08-05 / M08-09: the Lead agent's lead summary and its one-line summaries (one use per batch).
  'leads.summary': 20,
  'leads.line': 30,
  // M09-05: the Journey agent's draft from a sentence.
  'journeys.draft': 10,
  // M10-05: the Analyst agent's weekly report, "Run now" (each run writes up to 3 languages).
  'analytics.weekly_report': 2,
  // M11-05: the Content agent's SEO title and description for a landing page.
  'seo.suggest': 20,
  // M12-03: the Social & inbox agent's answer draft in the social inbox.
  'social.draft': 20,
  // M16-03: the Analyst agent's theme summary of a survey's comments.
  'surveys.themes': 10,
  // M17-01: "Prepare now" of the weekly autopilot plan.
  'autopilot.plan': 3,
  // M23: the Content Studio — a written piece (one use per piece or product), a generated or AI-edited
  // image, a video render, a voice-over, a set of channel variants, an alt text or a shortening fix.
  'studio.write': 20,
  'studio.image': 20,
  'studio.video': 5,
  'studio.voice': 10,
  'studio.variants': 5,
  'studio.fix': 20,
  // M25-01: Ask your data (one use per question).
  'insights.ask': 20,
  // M25-06: the Analyst's daily briefing ("Make today's briefing now" and the scheduled one).
  'insights.briefing': 10,
  'insights.why': 20,
  // M21-07: the AI profile summary on the contact page (one use per summary made).
  'contacts.summary': 20,
};
export type AiFeature = Exclude<keyof typeof AI_LIMITS, 'windowMs'>;

/** Counts one use of `feature` by this person; over the limit: 429. */
export async function countUse(db: Pick<pg.Pool, 'query'>, company: CompanyContext, feature: AiFeature, code: ErrorCode = 'ai_rate_limited', uses = 1): Promise<void> {
  const now = Date.now();
  // M23-02: a batch (product descriptions) counts one use per item.
  const { rows } = await db.query<{ count: number }>(
    `INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($1, $4, $2)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.last_request <= $2 - $3 THEN $4 ELSE rate_limits.count + $4 END,
       last_request = CASE WHEN rate_limits.last_request <= $2 - $3 THEN $2 ELSE rate_limits.last_request END
     RETURNING count`,
    [`ai:${feature}:${company.tenantId}:${company.userId}`, now, AI_LIMITS.windowMs, Math.max(1, Math.floor(uses))],
  );
  if (rows[0]!.count > AI_LIMITS[feature]) throw new ApiError(429, code);
}

/** M23-11: how many uses of a feature the person has left in the window (nothing is counted). */
export async function peekUse(db: Pick<pg.Pool, 'query'>, company: CompanyContext, feature: AiFeature): Promise<number> {
  const { rows } = await db.query<{ count: number; last_request: string }>('SELECT count, last_request FROM identity.rate_limits WHERE key = $1', [`ai:${feature}:${company.tenantId}:${company.userId}`]);
  const row = rows[0];
  if (!row || Number(row.last_request) <= Date.now() - AI_LIMITS.windowMs) return AI_LIMITS[feature];
  return Math.max(0, AI_LIMITS[feature] - row.count);
}

/** Tests and the evaluation only: forget every AI feature count. */
export async function resetAiLimits(db: Pick<pg.Pool, 'query'>): Promise<void> {
  await db.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'ai:%'`);
}
