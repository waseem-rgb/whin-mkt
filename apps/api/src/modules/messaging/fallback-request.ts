// M20-12: asking for a channel fallback (no dependencies, so the send path and the webhooks can ask).
import type pg from 'pg';
import type { JobsService } from '../../background/jobs.service.js';

export const FALLBACK_JOB = 'channels.fallback';

/**
 * One job per message (the idempotency key), only when the brand has an enabled rule from that
 * channel. The job (FallbackService.run) decides whether the rule applies.
 */
export async function requestFallback(client: pg.PoolClient, jobs: JobsService, tenantId: string, message: { id: string; brandId: string; channel: string }, reason: 'failed' | 'unreachable' | 'timeout'): Promise<boolean> {
  const rule = (await client.query<{ id: string }>('SELECT id FROM channels.fallback_rules WHERE brand_id = $1 AND from_channel = $2 AND enabled LIMIT 1', [message.brandId, message.channel])).rows[0];
  if (!rule) return false;
  await jobs.enqueue({ type: FALLBACK_JOB, tenantId, payload: { messageId: message.id, reason }, idempotencyKey: `fallback:${message.id}` }, client);
  return true;
}
