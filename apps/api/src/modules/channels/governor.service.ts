// M20-11: the Send Governor (WD-303). ONE frequency cap across ALL channels, quiet hours on the
// person's own clock, and duplicates — asked for every message by the Compliance guard at send
// time (stage "send": the message is admitted and counted; "check": only looked at). Admission is
// atomic per person: a transaction-scoped advisory lock per contact, then the counts, then the
// ledger row, so two channels sending at once cannot both take the last place under the cap.
// A message whose provider then fails is released (its row removed) by the sender.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import type { Category } from '../country-packs/pack-types.js';
import { isUuid } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import { decide, type History, isMarketing, parseRules, RECOMMENDED_RULES, type SendRules, type Verdict } from './governor-rules.js';

export type Admission = {
  contactId: string;
  /** The message's own reference; null: only looked at (nothing is counted). */
  ref: string | null;
  /** The person's time zone (contact's own, else their country's, else the company's). */
  timeZone: string;
  dedupKey?: string | null;
  /** M20-12: a fallback of a message already admitted: the caps are not asked again and it does not count. */
  sameTouch?: boolean;
};

export type RulesView = { rules: SendRules; saved: boolean; changedBy: string | null; changedAt: string | null; recommended: SendRules; canChange: boolean };
export type DecisionStats = { days: number; allow: number; defer: number; block: number; byCode: Array<{ code: string; count: number }> };
export type PersonView = { enabled: boolean; timeZone: string | null; day: number; week: number; perDay: number | null; perWeek: number | null };

@Injectable()
export class GovernorService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'channels.governor-purge', everyMs: 6 * 60 * 60_000, firstAfterMs: 5 * 60_000, run: async () => void (await this.database.pool.query('SELECT channels.purge_governor_ledger()')) });
  }

  /** The company's rules (the recommended ones, switched off, until it saves its own). */
  async rules(client: pg.PoolClient): Promise<{ rules: SendRules; saved: boolean; changedBy: string | null; changedAt: Date | null }> {
    const row = (await client.query<{ send_rules: SendRules | null; rules_changed_by_name: string | null; rules_changed_at: Date | null }>('SELECT send_rules, rules_changed_by_name, rules_changed_at FROM channels.company_settings')).rows[0];
    return { rules: row?.send_rules ? { ...RECOMMENDED_RULES, ...row.send_rules } : RECOMMENDED_RULES, saved: Boolean(row?.send_rules), changedBy: row?.rules_changed_by_name ?? null, changedAt: row?.rules_changed_at ?? null };
  }

  /**
   * The Governor's verdict for each person (same order). With a ref the message is admitted: an
   * allow is counted (idempotent per ref), a defer or block is recorded for the 7-day figures.
   */
  async admit(tenantId: string, channel: string, category: Category, items: readonly Admission[], now = new Date()): Promise<Verdict[]> {
    if (!items.length) return [];
    return this.database.inTenant(tenantId, async (client) => {
      const contacts = [...new Set(items.map((item) => item.contactId))].sort();
      const reserving = items.some((item) => item.ref);
      // One lock per person, taken in a fixed order (no deadlocks between two batches).
      if (reserving) await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('governor:' || current_setting('app.tenant_id') || ':' || c, 0)) FROM unnest($1::text[]) AS c ORDER BY c`, [contacts]);
      const { rules } = await this.rules(client);
      const refs = items.map((item) => item.ref).filter((ref): ref is string => Boolean(ref));
      const admitted = new Set(
        refs.length ? (await client.query<{ ref: string }>(`SELECT ref FROM channels.governor_ledger WHERE decision = 'allow' AND ref = ANY($1::text[])`, [refs])).rows.map((row) => row.ref) : [],
      );
      const counts = await client.query<{ contact_id: string; channel: string; day: number; week: number }>(
        `SELECT contact_id, channel, count(*) FILTER (WHERE decided_at > $2::timestamptz - interval '24 hours')::int AS day, count(*)::int AS week
           FROM channels.governor_ledger
          WHERE decision = 'allow' AND marketing AND contact_id = ANY($1::uuid[]) AND decided_at > $2::timestamptz - interval '7 days' AND decided_at <= $2::timestamptz
          GROUP BY contact_id, channel`,
        [contacts, now],
      );
      const history = new Map<string, History>();
      const historyOf = (contactId: string) => history.get(contactId) ?? history.set(contactId, { day: 0, week: 0, channelDay: {}, duplicate: false }).get(contactId)!;
      for (const row of counts.rows) {
        const entry = historyOf(row.contact_id);
        entry.day += row.day;
        entry.week += row.week;
        entry.channelDay[row.channel] = (entry.channelDay[row.channel] ?? 0) + row.day;
      }
      const keyed = items.filter((item) => item.dedupKey);
      const dupes = new Set<string>();
      if (keyed.length && rules.dedupHours > 0) {
        const { rows } = await client.query<{ contact_id: string; dedup_key: string }>(
          `SELECT DISTINCT contact_id, dedup_key FROM channels.governor_ledger
            WHERE decision = 'allow' AND contact_id = ANY($1::uuid[]) AND dedup_key = ANY($2::text[]) AND decided_at > $3::timestamptz - make_interval(hours => $4::int)
              AND NOT (ref = ANY($5::text[]))`,
          [contacts, keyed.map((item) => item.dedupKey), now, rules.dedupHours, refs.length ? refs : ['']],
        );
        for (const row of rows) dupes.add(`${row.contact_id}|${row.dedup_key}`);
      }

      const marketing = isMarketing(category);
      const verdicts: Verdict[] = [];
      const rows: Array<[string, string, string, string | null, string, string | null, Date | null, boolean]> = [];
      for (const item of items) {
        if (item.ref && admitted.has(item.ref)) {
          verdicts.push({ decision: 'allow', code: null, nextAt: null, params: {} });
          continue;
        }
        const entry = historyOf(item.contactId);
        const duplicate = Boolean(item.dedupKey) && dupes.has(`${item.contactId}|${item.dedupKey}`);
        const verdict = decide({ category, channel, timeZone: item.timeZone, at: now }, rules, item.sameTouch ? { day: 0, week: 0, channelDay: {}, duplicate } : { ...entry, duplicate });
        verdicts.push(verdict);
        if (!item.ref) continue;
        rows.push([item.ref, item.contactId, channel, item.dedupKey ?? null, verdict.decision, verdict.code, verdict.nextAt, marketing && !item.sameTouch]);
        if (verdict.decision === 'allow') {
          // The next message to the same person in this batch sees this one.
          admitted.add(item.ref);
          if (marketing && !item.sameTouch) {
            entry.day += 1;
            entry.week += 1;
            entry.channelDay[channel] = (entry.channelDay[channel] ?? 0) + 1;
          }
          if (item.dedupKey) dupes.add(`${item.contactId}|${item.dedupKey}`);
        }
      }
      if (rows.length) {
        await client.query(
          `INSERT INTO channels.governor_ledger (ref, contact_id, channel, category, marketing, dedup_key, decision, code, next_at, decided_at)
           SELECT u.ref, u.contact_id, u.channel, $8, u.marketing, u.dedup_key, u.decision, u.code, u.next_at, $9
             FROM unnest($1::text[], $2::uuid[], $3::text[], $4::text[], $5::text[], $6::text[], $7::timestamptz[], $10::boolean[]) AS u(ref, contact_id, channel, dedup_key, decision, code, next_at, marketing)`,
          [rows.map((row) => row[0]), rows.map((row) => row[1]), rows.map((row) => row[2]), rows.map((row) => row[3]), rows.map((row) => row[4]), rows.map((row) => row[5]), rows.map((row) => row[6]), category, now, rows.map((row) => row[7])],
        );
      }
      return verdicts;
    });
  }

  /** A message that did not go out after all (provider failure, guard block): it no longer counts. */
  async release(tenantId: string, refs: readonly string[]): Promise<void> {
    if (!refs.length) return;
    await this.database.inTenant(tenantId, (client) => client.query(`DELETE FROM channels.governor_ledger WHERE decision = 'allow' AND ref = ANY($1::text[])`, [refs]));
  }

  async view(company: CompanyContext): Promise<RulesView & { stats: DecisionStats }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const current = await this.rules(client);
      return {
        rules: current.rules,
        saved: current.saved,
        changedBy: current.changedBy,
        changedAt: current.changedAt?.toISOString() ?? null,
        recommended: RECOMMENDED_RULES,
        canChange: company.permissions.includes('company:edit'),
        stats: await this.stats(client),
      };
    });
  }

  /** The decisions of the last 7 days, per outcome and per reason. */
  private async stats(client: pg.PoolClient): Promise<DecisionStats> {
    const { rows } = await client.query<{ decision: 'allow' | 'defer' | 'block'; code: string | null; count: number }>(
      `SELECT decision, code, count(*)::int AS count FROM channels.governor_ledger WHERE decided_at > now() - interval '7 days' GROUP BY decision, code ORDER BY count DESC`,
    );
    const stats: DecisionStats = { days: 7, allow: 0, defer: 0, block: 0, byCode: [] };
    for (const row of rows) {
      stats[row.decision] += row.count;
      if (row.code) stats.byCode.push({ code: row.code, count: row.count });
    }
    return stats;
  }

  /** PUT /v1/sending/rules: the company's send rules (audited). */
  async save(company: CompanyContext, body: unknown): Promise<RulesView & { stats: DecisionStats }> {
    const { rules, problems } = parseRules(body);
    if (!rules) throw ApiError.invalidFields(problems as never);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.rules(client);
      await client.query(
        `INSERT INTO channels.company_settings (send_rules, rules_changed_by_name, rules_changed_at) VALUES ($1, $2, now())
         ON CONFLICT (tenant_id) DO UPDATE SET send_rules = EXCLUDED.send_rules, rules_changed_by_name = EXCLUDED.rules_changed_by_name, rules_changed_at = now(), updated_at = now()`,
        [JSON.stringify(rules), company.userName],
      );
      await this.audit.record(client, { action: before.saved ? 'update' : 'create', record: { type: 'send_rules', id: null, label: 'Send rules' }, before: before.saved ? flat(before.rules) : null, after: flat(rules) });
    });
    return this.view(company);
  }

  /** The person's line on their profile: marketing messages in the last 24 hours / 7 days against the caps. */
  async person(company: CompanyContext, contactId: string, now = new Date()): Promise<PersonView> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const contact = (await client.query<{ time_zone: string | null; brand_ids: string[] }>('SELECT time_zone, brand_ids FROM contacts.contacts WHERE id = $1', [contactId])).rows[0];
      if (!contact || !visible(company, contact.brand_ids)) throw ApiError.notFound();
      const { rules } = await this.rules(client);
      const counts = (
        await client.query<{ day: number; week: number }>(
          `SELECT count(*) FILTER (WHERE decided_at > $2::timestamptz - interval '24 hours')::int AS day, count(*)::int AS week FROM channels.governor_ledger
            WHERE decision = 'allow' AND marketing AND contact_id = $1 AND decided_at > $2::timestamptz - interval '7 days'`,
          [contactId, now],
        )
      ).rows[0]!;
      return { enabled: rules.enabled, timeZone: contact.time_zone, day: counts.day, week: counts.week, perDay: rules.perDay, perWeek: rules.perWeek };
    });
  }

  /** PUT /v1/contacts/:id/time-zone { timeZone: IANA name | null } (audited as a contact change). */
  async setTimeZone(company: CompanyContext, contactId: string, body: unknown, now = new Date()): Promise<PersonView> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    const value = (body && typeof body === 'object' ? (body as Record<string, unknown>).timeZone : undefined) ?? null;
    if (value !== null && (typeof value !== 'string' || !validZone(value))) throw ApiError.invalidFields([{ field: 'timeZone', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ time_zone: string | null; display_name: string | null; brand_ids: string[] }>('SELECT time_zone, display_name, brand_ids FROM contacts.contacts WHERE id = $1 FOR UPDATE', [contactId])).rows[0];
      if (!row || !visible(company, row.brand_ids)) throw ApiError.notFound();
      if (row.time_zone === value) return;
      await client.query('UPDATE contacts.contacts SET time_zone = $2, updated_at = now() WHERE id = $1', [contactId, value]);
      await this.audit.record(client, { action: 'update', record: { type: 'contact', id: contactId, label: row.display_name ?? contactId }, before: { timeZone: row.time_zone }, after: { timeZone: value } });
    });
    return this.person(company, contactId, now);
  }
}

/** Agency members see only their brands' contacts. */
function visible(company: CompanyContext, brandIds: string[]): boolean {
  return company.brandIds === null || brandIds.some((id) => company.brandIds!.includes(id));
}

export function validZone(zone: string): boolean {
  if (zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function flat(rules: SendRules): Record<string, string | number | boolean | null> {
  return {
    enabled: rules.enabled,
    perDay: rules.perDay,
    perWeek: rules.perWeek,
    channelPerDay: Object.entries(rules.channelPerDay).map(([channel, cap]) => `${channel}:${cap}`).join(', ') || null,
    quietHours: rules.quietHours ? `${rules.quietHours.start}–${rules.quietHours.end}` : null,
    dedupHours: rules.dedupHours,
  };
}
