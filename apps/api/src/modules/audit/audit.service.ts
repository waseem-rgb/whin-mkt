import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { EXPERIMENT_RECORD_TYPES } from './record-types-experiments.js';
import { PERSONAL_RECORD_TYPES } from './record-types-personal.js';
import { CHANNEL_RECORD_TYPES } from './record-types-channels.js';
import { ATTRIBUTION_RECORD_TYPES } from './record-types-attribution.js';
import { AGENT_RECORD_TYPES } from './record-types-agents.js';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type AuditValues, changedFields, hideSecrets } from './audit-values.js';
import { currentRequestContext, type RequestPerson } from './request-context.js';

/**
 * The action codes used so far (FR-00.9). A later story adds its own codes here (one line); the
 * database accepts any lower-case code.
 */
export const AUDIT_ACTIONS = [
  'create',
  'update',
  'delete',
  'send',
  'archive',
  'restore',
  'cancel',
  'accept',
  'approve',
  'export',
  'sign_in',
  'sign_in_failed',
  'sign_out',
  // M00-08: Inbox decisions.
  'reject',
  'send_back',
  'resubmit',
  'withdraw',
  // M00-10: integrations (test a link, sync it, make a new webhook secret, receive an event).
  'test',
  'sync',
  'rotate',
  'receive',
  // M00-11: password reset asked for (by someone: the system records it), done, and changed.
  'password_reset_requested',
  'password_reset',
  'password_changed',
  // M01-01, M01-04: contacts merged, notice versions published.
  'merge',
  'publish',
  // M01-02, M01-05: contacts imported, a person's data erased.
  'import',
  'erase',
  // M02-04: an AI agent ran a tool.
  'run_tool',
  // M02-03: an AI suggestion changed (accept is above), dismissed or undone.
  'change',
  'dismiss',
  'undo',
  // M03-01, M03-02: plans submitted for approval, changes requested, plans closed.
  'submit',
  'request_change',
  'close',
  // M06-01: a sending domain's DNS records checked.
  'check',
  // M06-03, M06-04: an email send scheduled; a suppression lifted.
  'schedule',
  'lift',
  // M07-04: a conversation given to someone, reopened.
  'assign',
  'reopen',
  // M08 fix round 1 (WD-90): a lead row refused because it matches a contact the person cannot see.
  'refuse',
  // M09-04: journeys go live, pause, resume and stop.
  'activate',
  'pause',
  'resume',
  'stop',
  // M12 fix round (CW3): an AI answer draft made (never its words).
  'draft',
  // M17-04: an assistant token revoked.
  'revoke',
  // M21-04: a merge of two contacts undone.
  'unmerge',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The kinds of records entries are about. A later story adds its own (one line). */
export const AUDIT_RECORD_TYPES = ['company', 'brand', 'invitation', 'membership', 'user', 'audit_log', 'approval_limit', 'integration', 'approval_request', 'contact', 'custom_field', 'consent', 'notice', 'contact_import', 'privacy_request', 'segment', 'contact_list', 'ai_settings', 'agent_settings', 'agent_run', 'agent_action', 'ai_suggestion', 'ai_conversation', /* M02-06 */ 'brand_voice', 'brand_catalogue', /* M03-01 */ 'plan', /* M03-04 */ 'spend_entry', 'spend_import', 'spend_source', 'finance_spend', /* M04-01 */ 'campaign', 'campaign_approval_rules', 'campaign_view', /* M04-02 */ 'campaign_activity', /* M04-05 */ 'ab_test', /* M05-01 */ 'brand_kit', /* M05-02 */ 'asset', 'asset_folder', 'asset_usage', /* M05-03, M05-04 */ 'content_template', 'content_comment', 'content_settings', 'template_usage', /* M06-06, M06-01 */ 'email_provider', 'email_domain', 'email_suppression', /* M06-03 */ 'email_send', /* M07-09 */ 'messaging_provider', 'messaging_sender', 'messaging_message', /* M07-01, M07-02 */ 'whatsapp_number', 'whatsapp_template', /* M07-03, M07-05, M07-06 */ 'messaging_broadcast', 'messaging_rate_card', /* M07-04 */ 'conversation', 'pipeline_record', /* M07-07 */ 'push_settings', 'push_subscription', 'push_send', /* M07 fix round 1 */ 'push_signup', /* M08-01 */ 'form', 'form_submission', /* M08-04 */ 'scoring_model', 'lead_score', /* M08-05, M08-09 */ 'lead_pipeline', 'lead_source', 'lead_auto_reply', 'lead_import', /* M08-02, M08-03 */ 'landing_page', 'page_domain', 'popup', /* M08-06, M08-08 */ 'ad_lead_connection', 'missed_call_number', /* M08-07, M08-10, M08-08 */ 'site_lead_connection', 'lead_source_cost', 'lead_roi', 'qualifying_flow', /* M09-04 */ 'journey', 'journey_enrolment', 'journey_settings', /* M10-02, M10-03, M10-04 */ 'analytics_settings', 'campaign_roi', 'funnel', /* M10-01, M10-05 */ 'dashboard', 'analyst_report', 'analyst_report_settings', 'analyst_subscription', /* M11-01, M11-02, M11-03 */ 'site_tracking', 'consent_banner', 'utm_rules', 'tracked_link', /* M11-04, M11-05 */ 'page_analytics', 'seo_check', /* M12-01, M12-02 */ 'social_account', 'social_post', /* M12-03, M12-04 */ 'social_item', 'social_keyword', 'social_listening', /* M13-01, M13-02 */ 'ad_account', 'ad_campaign', 'ad_audience', /* M13-03, M13-04 */ 'ad_conversions', 'ads_pacing', 'ad_budget_change', /* M14-01, M14-03 */ 'event', 'event_registration', 'event_staff', /* M14-02 */ 'event_ticket_type', 'event_promo_code', 'event_order', 'event_refund', 'event_payment_settings', /* M15-01, M15-02, M15-03 */ 'loyalty_programme', 'loyalty_tier', 'loyalty_rule', 'loyalty_reward', 'loyalty_member', 'loyalty_points', 'loyalty_redemption', 'loyalty_referral', /* M16-01, M16-02, M16-03 */ 'survey', 'survey_invite', 'survey_response', /* M17-01, M17-02, M17-03 */ 'user_mode', 'autopilot_settings', 'autopilot_plan', 'autopilot_proposal', 'send_time_settings', 'prediction_model', /* M17-04 */ 'assistant_token', /* M18-01 */ 'prospect', /* M18-03, M18-04 */ 'lead_passport', 'consent_claim', /* M19-07 */ 'data_region', /* M25 */ 'metric_word', 'insights_conversation', 'insights_report', 'briefing_settings', 'briefing', 'anomaly', 'anomaly_settings', /* M21 */ 'cdp_source', 'identity_match', 'identity_settings', 'account', 'account_member', /* M23 */ 'studio_piece', 'studio_media', 'studio_variant_set', 'studio_memory', 'studio_score_model', 'studio_kit', /* M22 */ 'connector', 'connector_mapping', 'api_key', 'warehouse_model', 'warehouse_audience', 'chat_link', 'marketplace_app', /* M20 */ ...CHANNEL_RECORD_TYPES, /* M26 (own file) */ ...PERSONAL_RECORD_TYPES, /* M27 (own file) */ ...EXPERIMENT_RECORD_TYPES, /* M28 (own file) */ ...ATTRIBUTION_RECORD_TYPES, /* M29 (own file) */ ...AGENT_RECORD_TYPES] as const;
export type AuditRecordType = (typeof AUDIT_RECORD_TYPES)[number];

/** Who did it: a person, an AI agent acting for a person, or the system itself. */
export type AuditActor =
  | { type: 'user'; id: string; name: string }
  | { type: 'agent'; id: string; name: string; agentName: string }
  | { type: 'system' };

/** A person, as the actor of an entry (e.g. someone accepting an invitation before signing in). */
export function asUser(person: RequestPerson): AuditActor {
  return { type: 'user', id: person.id, name: person.name };
}

/**
 * An AI agent acting on behalf of a person (M00-08, M02): the entry keeps both the agent's name and
 * the person it acted for.
 */
export function asAgent(agentName: string, onBehalfOf: RequestPerson): AuditActor {
  const name = agentName.trim();
  if (!name || name.length > 80) throw new Error('An agent needs a name of 1 to 80 characters');
  return { type: 'agent', id: onBehalfOf.id, name: onBehalfOf.name, agentName: name };
}

export const SYSTEM: AuditActor = { type: 'system' };

/** One thing that happened, as a service reports it. */
export type AuditEntryInput = {
  action: AuditAction;
  record: { type: AuditRecordType; id?: string | null; label?: string | null };
  /** Before the change (updates, deletes). For an update only the changed fields are kept. */
  before?: AuditValues | null;
  /** After the change (creates, updates, sends). */
  after?: AuditValues | null;
  /** Field names whose values are written as "[hidden]" (on top of passwords, tokens, codes, keys). */
  sensitive?: readonly string[];
  /** Default: the signed-in person of the request, else the system. */
  actor?: AuditActor;
};

/** One entry, as the API shows it. */
export type AuditEntry = {
  id: string;
  occurredAt: string;
  actor: { type: AuditActor['type']; id: string | null; name: string | null; agentName: string | null };
  action: string;
  record: { type: string; id: string | null; label: string | null };
  before: AuditValues | null;
  after: AuditValues | null;
  requestId: string | null;
  clientAddress: string | null;
};

export type AuditFilter = {
  actorId?: string;
  recordType?: string;
  recordId?: string;
  action?: string;
  /** YYYY-MM-DD in the company's time zone, from the start of that day. */
  from?: string;
  /** YYYY-MM-DD in the company's time zone, to the end of that day. */
  to?: string;
};

export type AuditPage = { items: AuditEntry[]; nextCursor: string | null; timeZone: string };

export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;
/** One CSV file at most; above this, narrow the dates. */
export const MAX_EXPORT_ROWS = 50_000;

type EntryRow = {
  id: string;
  seq: string;
  occurred_at: Date;
  actor_type: AuditActor['type'];
  actor_id: string | null;
  actor_name: string | null;
  agent_name: string | null;
  action: string;
  record_type: string;
  record_id: string | null;
  record_label: string | null;
  before: AuditValues | null;
  after: AuditValues | null;
  request_id: string | null;
  client_address: string | null;
};

const COLUMNS = `id, seq, occurred_at, actor_type, actor_id, actor_name, agent_name, action, record_type,
  record_id, record_label, before, after, request_id, client_address`;

function toEntry(row: EntryRow): AuditEntry {
  return {
    id: row.id,
    occurredAt: row.occurred_at.toISOString(),
    actor: { type: row.actor_type, id: row.actor_id, name: row.actor_name, agentName: row.agent_name },
    action: row.action,
    record: { type: row.record_type, id: row.record_id, label: row.record_label },
    before: row.before,
    after: row.after,
    requestId: row.request_id,
    clientAddress: row.client_address,
  };
}

/**
 * The audit log (M00-09). Services call `record(client, entry)` inside the transaction that makes
 * the change, so both are saved or neither. When, from where (request id, client address) and —
 * unless given — who come from the request. Nobody can change or delete an entry afterwards.
 * How to use it: docs/integrations/audit.md.
 */
@Injectable()
export class AuditService implements OnModuleDestroy {
  private readonly pending = new Set<Promise<void>>();
  private readonly logger = new Logger('AuditService');

  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * Runs recording work after the current answer (security events), so the answer's timing never
   * depends on it. A failure is logged (without personal data) and swallowed; shutting down waits
   * for what is still running (`idle`).
   */
  later(work: () => Promise<void>): void {
    const running: Promise<void> = Promise.resolve()
      .then(work)
      .catch((error: unknown) => this.logger.error(`An audit entry could not be written: ${(error as Error).message}`))
      .finally(() => this.pending.delete(running));
    this.pending.add(running);
  }

  /** Waits until every `later` entry is written (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending]);
  }

  async onModuleDestroy(): Promise<void> {
    await this.idle();
  }

  /**
   * Adds one entry to the log of the company `client`'s transaction works for (Database.inTenant).
   * An update that changed nothing is not recorded.
   */
  async record(client: pg.PoolClient, entry: AuditEntryInput): Promise<void> {
    let before = entry.before ?? null;
    let after = entry.after ?? null;
    if (before && after) {
      ({ before, after } = changedFields(before, after));
      if (!after && entry.action === 'update') return;
    }
    const context = currentRequestContext();
    const actor: AuditActor = entry.actor ?? (context.person ? asUser(context.person) : SYSTEM);
    await client.query(
      `INSERT INTO audit.entries (actor_type, actor_id, actor_name, agent_name, action, record_type, record_id,
         record_label, before, after, request_id, client_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        actor.type,
        actor.type === 'system' ? null : actor.id,
        actor.type === 'system' ? null : actor.name.slice(0, 200),
        actor.type === 'agent' ? actor.agentName : null,
        entry.action,
        entry.record.type,
        entry.record.id ?? null,
        entry.record.label?.slice(0, 300) ?? null,
        before && hideSecrets(before, entry.sensitive),
        after && hideSecrets(after, entry.sensitive),
        context.requestId,
        context.clientAddress,
      ],
    );
  }

  /**
   * A security event about a person rather than one company's data (sign-in, failed sign-in,
   * sign-out): one entry in the log of each company they belong to. Someone with no company (or
   * an unknown email) leaves no entry: there is no company log to hold it.
   */
  async recordForPerson(userId: string, entry: AuditEntryInput): Promise<void> {
    const tenantIds = await this.database.asUser(userId, async (client) => {
      const { rows } = await client.query<{ tenant_id: string }>('SELECT tenant_id FROM identity.memberships WHERE user_id = $1', [userId]);
      return rows.map((row) => row.tenant_id);
    });
    for (const tenantId of tenantIds) {
      await this.database.inTenant(tenantId, (client) => this.record(client, entry));
    }
  }

  /** A page of the company's log, newest first. */
  list(tenantId: string, filter: AuditFilter, page: { limit?: number; cursor?: string } = {}): Promise<AuditPage> {
    const limit = Math.min(Math.max(page.limit ?? DEFAULT_PAGE, 1), MAX_PAGE);
    const after = page.cursor ? decodeCursor(page.cursor) : null;
    return this.database.inTenant(tenantId, async (client) => {
      const timeZone = await this.timeZone(client);
      const { where, params } = conditions(filter, timeZone);
      if (after) {
        params.push(after);
        where.push(`seq < $${params.length}::bigint`);
      }
      params.push(limit + 1);
      const { rows } = await client.query<EntryRow>(
        `SELECT ${COLUMNS} FROM audit.entries ${whereClause(where)} ORDER BY seq DESC LIMIT $${params.length}`,
        params,
      );
      const shown = rows.slice(0, limit);
      return {
        items: shown.map(toEntry),
        nextCursor: rows.length > limit ? encodeCursor(shown.at(-1)!.seq) : null,
        timeZone,
      };
    });
  }

  /** The people (and agents' principals) who appear in the log, for the "Who" filter. */
  actors(tenantId: string): Promise<{ id: string; name: string }[]> {
    return this.database.inTenant(tenantId, async (client) => {
      // QA-17: a skip scan over (tenant_id, actor_id, seq DESC): one index probe per person, not a walk
      // over every entry of the company (Postgres has no skip scan of its own).
      const { rows } = await client.query<{ id: string; name: string }>(
        `WITH RECURSIVE actor AS (
           (SELECT actor_id FROM audit.entries WHERE actor_id IS NOT NULL ORDER BY actor_id LIMIT 1)
           UNION ALL
           SELECT (SELECT e.actor_id FROM audit.entries e WHERE e.actor_id > actor.actor_id ORDER BY e.actor_id LIMIT 1) FROM actor WHERE actor.actor_id IS NOT NULL
         )
         SELECT actor.actor_id AS id, (SELECT e.actor_name FROM audit.entries e WHERE e.actor_id = actor.actor_id ORDER BY e.seq DESC LIMIT 1) AS name
           FROM actor WHERE actor.actor_id IS NOT NULL`,
      );
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  /**
   * Every entry matching the filter, newest first, for the CSV file. The export itself is
   * recorded in the log, in the same transaction, with its filters and row count.
   */
  export(tenantId: string, filter: AuditFilter, maxRows = MAX_EXPORT_ROWS): Promise<{ entries: AuditEntry[]; timeZone: string; today: string; truncated: boolean }> {
    return this.database.inTenant(tenantId, async (client) => {
      const timeZone = await this.timeZone(client);
      const { where, params } = conditions(filter, timeZone);
      params.push(maxRows + 1);
      const { rows: found } = await client.query<EntryRow>(
        `SELECT ${COLUMNS} FROM audit.entries ${whereClause(where)} ORDER BY seq DESC LIMIT $${params.length}`,
        params,
      );
      const truncated = found.length > maxRows;
      const rows = found.slice(0, maxRows);
      await this.record(client, {
        action: 'export',
        record: { type: 'audit_log', label: 'CSV' },
        after: { format: 'csv', rows: rows.length, ...(truncated && { truncated: true }), ...filter },
      });
      const { rows: today } = await client.query<{ today: string }>(`SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') AS today`, [timeZone]);
      return { entries: rows.map(toEntry), timeZone, today: today[0]!.today, truncated };
    });
  }

  private async timeZone(client: pg.PoolClient): Promise<string> {
    const { rows } = await client.query<{ time_zone: string }>('SELECT time_zone FROM tenant.companies');
    return rows[0]?.time_zone ?? 'UTC';
  }
}

function conditions(filter: AuditFilter, timeZone: string): { where: string[]; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (n: number) => string, value: unknown) => {
    params.push(value);
    where.push(sql(params.length));
  };
  // Dates are days in the company's time zone, turned into UTC moments.
  if (filter.from || filter.to) params.push(timeZone);
  const zone = params.length;
  if (filter.from) add((n) => `occurred_at >= ($${n}::date::timestamp AT TIME ZONE $${zone})`, filter.from);
  if (filter.to) add((n) => `occurred_at < (($${n}::date + 1)::timestamp AT TIME ZONE $${zone})`, filter.to);
  if (filter.actorId) add((n) => `actor_id = $${n}::uuid`, filter.actorId);
  if (filter.action) add((n) => `action = $${n}`, filter.action);
  if (filter.recordType) add((n) => `record_type = $${n}`, filter.recordType);
  if (filter.recordId) add((n) => `record_id = $${n}`, filter.recordId);
  return { where, params };
}

function whereClause(where: string[]): string {
  return where.length ? `WHERE ${where.join(' AND ')}` : '';
}

function encodeCursor(seq: string): string {
  return Buffer.from(seq, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): string {
  const seq = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^\d{1,18}$/.test(seq)) throw ApiError.invalidFields([{ field: 'cursor', code: 'invalid_choice' }]);
  return seq;
}
