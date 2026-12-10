import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { CacheService } from '../../cache/cache.service.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import type { Channel, ConsentStatus } from '../country-packs/pack-types.js';
import { ContactEventsService } from './contact-events.service.js';
import {
  CONSENT_SOURCES,
  CONSENT_STATES,
  CONTACT_LANGUAGES,
  type ConsentSource,
  type ConsentState,
  type ContactLanguage,
  isUuid,
  type LedgerPurpose,
  objectWithOnly,
  PURPOSES,
  type Purpose,
} from './contact-input.js';

export type ConsentInput = {
  contactId: string;
  /** M07-07: "push" only from the push subscribe prompt. */
  purpose: LedgerPurpose;
  status: ConsentState;
  source: ConsentSource | 'push_prompt' | 'push_double_opt_in' | 'form_double_opt_in' | 'lead_webhook' | 'ad_lead_form' | 'lead_site' | 'cookie_banner';
  occurredAt?: string | Date;
  noticeVersionId?: string | null;
  language?: ContactLanguage | null;
  ip?: string | null;
  userAgent?: string | null;
  proof?: string | null;
  recordedBy?: { id: string; name: string } | null;
  copiedFrom?: string | null;
};

export type ConsentRecord = {
  id: string;
  purpose: LedgerPurpose;
  status: ConsentState;
  source: ConsentSource | 'push_prompt' | 'push_double_opt_in' | 'form_double_opt_in' | 'lead_webhook' | 'ad_lead_form' | 'lead_site' | 'cookie_banner';
  occurredAt: string;
  recordedAt: string;
  notice: { id: string; language: ContactLanguage; version: number } | null;
  language: ContactLanguage | null;
  ip: string | null;
  userAgent: string | null;
  proof: string | null;
  recordedBy: string | null;
  copiedFrom: string | null;
};

/** The current status per purpose (null: never asked). */
export type ConsentSummary = Record<Purpose, ConsentState | null>;

export const emptySummary = (): ConsentSummary => ({ email: null, whatsapp: null, sms: null, calls: null, profiling: null });

/** Which consent purpose a send on a channel needs (the packs' rules call it "marketing"). */
export const PURPOSE_OF_CHANNEL: Partial<Record<Channel | 'voice', LedgerPurpose>> = { email: 'email', whatsapp: 'whatsapp', sms: 'sms', voice: 'calls', push: 'push' };

type RecordRow = {
  id: string;
  purpose: Purpose;
  status: ConsentState;
  source: ConsentSource;
  occurred_at: Date;
  recorded_at: Date;
  notice_version_id: string | null;
  notice_language: ContactLanguage | null;
  notice_version: number | null;
  language: ContactLanguage | null;
  ip: string | null;
  user_agent: string | null;
  proof: string | null;
  recorded_by_name: string | null;
  copied_from: string | null;
};

/**
 * M01-03: the consent ledger. Every give, withdrawal and objection is a new record; nothing is
 * ever changed or deleted (the database refuses it). The current status of a purpose is its latest
 * record, read on every call, so a withdrawal applies to the very next send check.
 */
@Injectable()
export class ConsentService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(CacheService) private readonly cache: CacheService,
  ) {}

  /** Adds one record inside the caller's company transaction (with its audit entry and timeline event). */
  async record(client: pg.PoolClient, input: ConsentInput, label?: string): Promise<string> {
    if (input.noticeVersionId) {
      const notice = await client.query(`SELECT 1 FROM notices.versions WHERE id = $1 AND status = 'published'`, [input.noticeVersionId]);
      if (!notice.rowCount) throw ApiError.invalidFields([{ field: 'noticeVersionId', code: 'invalid_choice' }]);
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, notice_version_id, language, ip,
         user_agent, proof, recorded_by, recorded_by_name, copied_from)
       VALUES ($1, $2, $3, $4, least(coalesce($5::timestamptz, now()), now()), $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        input.contactId,
        input.purpose,
        input.status,
        input.source,
        input.occurredAt ? new Date(input.occurredAt).toISOString() : null,
        input.noticeVersionId ?? null,
        input.language ?? null,
        input.ip ?? null,
        input.userAgent ?? null,
        input.proof ?? null,
        input.recordedBy?.id ?? null,
        input.recordedBy?.name.slice(0, 200) ?? null,
        input.copiedFrom ?? null,
      ],
    );
    const id = rows[0]!.id;
    if (!input.copiedFrom) {
      await this.events.record(client, {
        contactId: input.contactId,
        type: 'consent_changed',
        occurredAt: input.occurredAt,
        channel: input.purpose,
        summary: { purpose: input.purpose, status: input.status, source: input.source },
        source: input.source,
        actorId: input.recordedBy?.id ?? null,
      });
      // The audit log keeps what changed, not the proof (ip, device): that stays in the ledger.
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'consent', id, label: label ?? null },
        after: { contactId: input.contactId, purpose: input.purpose, status: input.status, source: input.source },
      });
    }
    return id;
  }

  /** The current status of one purpose for many contacts (missing: never asked). */
  async status(tenantId: string, contactIds: string[], purpose: Purpose): Promise<Map<string, ConsentState>> {
    if (!contactIds.length) return new Map();
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ contact_id: string; status: ConsentState }>(
        'SELECT contact_id, status FROM contacts.consent_current WHERE contact_id = ANY($1::uuid[]) AND purpose = $2',
        [contactIds, purpose],
      );
      return new Map(rows.map((row) => [row.contact_id, row.status]));
    });
  }

  /** Every purpose's current status for these contacts (inside a transaction). */
  async summaries(client: pg.PoolClient, contactIds: string[]): Promise<Map<string, ConsentSummary>> {
    const result = new Map(contactIds.map((id) => [id, emptySummary()]));
    if (!contactIds.length) return result;
    const { rows } = await client.query<{ contact_id: string; purpose: Purpose; status: ConsentState }>(
      'SELECT contact_id, purpose, status FROM contacts.consent_current WHERE contact_id = ANY($1::uuid[])',
      [contactIds],
    );
    // M07-07: push consent stays in the ledger (and its history), not in the purposes people pick.
    for (const row of rows) if ((PURPOSES as readonly string[]).includes(row.purpose)) result.get(row.contact_id)![row.purpose] = row.status;
    return result;
  }

  /**
   * What the Compliance guard (M07) puts in `send.recipient` for the country-pack check: the
   * contact's country and its consents (current status per purpose). With a channel, the purpose
   * that channel needs is also given as "marketing", the purpose the packs' consent rules check.
   */
  async forCompliance(
    tenantId: string,
    contactId: string,
    channel?: Channel | 'voice',
  ): Promise<{ country: string; consents: { purpose: string; status: ConsentStatus }[] }> {
    // M19-04: the person's country and current consents through the cache (cleared on any change).
    const stored = await this.cache.wrap(tenantId, `contact:${contactId}:consent`, 60_000, () =>
      this.database.inTenant(tenantId, async (client) => {
        const contact = await client.query<{ country: string | null; company_country: string }>(
          `SELECT c.country, (SELECT country FROM tenant.companies WHERE id = c.tenant_id) AS company_country
             FROM contacts.contacts c WHERE c.id = $1`,
          [contactId],
        );
        if (!contact.rows[0]) return null;
        const { rows } = await client.query<{ purpose: Purpose; status: ConsentState }>(
          'SELECT purpose, status FROM contacts.consent_current WHERE contact_id = $1 ORDER BY purpose',
          [contactId],
        );
        return { country: contact.rows[0].country ?? contact.rows[0].company_country, rows };
      }),
    );
    if (!stored) throw ApiError.notFound();
    const consents: { purpose: string; status: ConsentStatus }[] = stored.rows.map((row) => ({ purpose: row.purpose, status: row.status }));
    const needed = channel ? PURPOSE_OF_CHANNEL[channel] : undefined;
    const forChannel = needed && stored.rows.find((row) => row.purpose === needed);
    if (forChannel) consents.push({ purpose: 'marketing', status: forChannel.status });
    return { country: stored.country, consents };
  }

  /** The full ledger of a contact, newest first (with proof). */
  async history(client: pg.PoolClient, contactId: string): Promise<ConsentRecord[]> {
    const { rows } = await client.query<RecordRow>(
      `SELECT r.id, r.purpose, r.status, r.source, r.occurred_at, r.recorded_at, r.notice_version_id,
              nv.language AS notice_language, nv.version AS notice_version, r.language, r.ip, r.user_agent, r.proof,
              r.recorded_by_name, r.copied_from
         FROM contacts.consent_records r LEFT JOIN notices.versions nv ON nv.id = r.notice_version_id
        WHERE r.contact_id = $1 ORDER BY r.occurred_at DESC, r.seq DESC`,
      [contactId],
    );
    return rows.map((row) => ({
      id: row.id,
      purpose: row.purpose,
      status: row.status,
      source: row.source,
      occurredAt: row.occurred_at.toISOString(),
      recordedAt: row.recorded_at.toISOString(),
      notice: row.notice_version_id ? { id: row.notice_version_id, language: row.notice_language!, version: row.notice_version! } : null,
      language: row.language,
      ip: row.ip,
      userAgent: row.user_agent,
      proof: row.proof,
      recordedBy: row.recorded_by_name,
      copiedFrom: row.copied_from,
    }));
  }
}

/** Sources a person signed in to WHIN-MKT may record (M01 system test CAN-WAIT 3); `api` is for API keys (later). */
export const STAFF_CONSENT_SOURCES = ['manual'] as const satisfies readonly ConsentSource[];

/**
 * The body of POST /v1/contacts/:id/consent: { purpose, status, source?, occurredAt?,
 * noticeVersionId?, language?, proof? }. Staff record what they were told: the source is always
 * `manual` (`allowedSources` widens it for API keys later) and the IP address and device are never
 * typed in (they are proof only when the person acted themselves: form, preference page). The time
 * is never later than now.
 */
export function checkConsentBody(body: unknown, allowedSources: readonly ConsentSource[] = STAFF_CONSENT_SOURCES): Omit<ConsentInput, 'contactId' | 'recordedBy'> {
  const input = objectWithOnly(body, ['purpose', 'status', 'source', 'occurredAt', 'noticeVersionId', 'language', 'ip', 'userAgent', 'proof']);
  const problems: FieldProblem[] = [];
  if (!(PURPOSES as readonly unknown[]).includes(input.purpose)) problems.push({ field: 'purpose', code: 'invalid_choice' });
  if (!(CONSENT_STATES as readonly unknown[]).includes(input.status)) problems.push({ field: 'status', code: 'invalid_choice' });
  const source = input.source ?? 'manual';
  if (!(CONSENT_SOURCES as readonly unknown[]).includes(source) || !(allowedSources as readonly unknown[]).includes(source)) problems.push({ field: 'source', code: 'invalid_choice' });
  let occurredAt: string | undefined;
  if (input.occurredAt !== undefined && input.occurredAt !== null) {
    const value = input.occurredAt;
    const ok = typeof value === 'string' && /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) && !Number.isNaN(Date.parse(value));
    // Never in the future (a little clock difference is allowed).
    // A little clock difference is forgiven by recording "now"; never a time in the future (MF-2).
    if (!ok || Date.parse(value as string) > Date.now() + 5 * 60_000) problems.push({ field: 'occurredAt', code: 'field_invalid' });
    // Clamped to the database's "now" when saved (one clock: the app server's may differ from it).
    else occurredAt = value as string;
  }
  if (input.noticeVersionId !== undefined && input.noticeVersionId !== null && !isUuid(input.noticeVersionId)) {
    problems.push({ field: 'noticeVersionId', code: 'invalid_choice' });
  }
  if (input.language !== undefined && input.language !== null && !(CONTACT_LANGUAGES as readonly unknown[]).includes(input.language)) {
    problems.push({ field: 'language', code: 'invalid_choice' });
  }
  const text = (field: 'ip' | 'userAgent' | 'proof', max: number): string | null => {
    const value = input[field];
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') problems.push({ field, code: 'field_invalid' });
    else if (value.length > max) problems.push({ field, code: 'field_too_long' });
    else return value.trim();
    return null;
  };
  for (const field of ['ip', 'userAgent'] as const) {
    if (input[field] !== undefined && input[field] !== null && input[field] !== '') problems.push({ field, code: 'consent_device_not_allowed' });
  }
  const proof = text('proof', 1000);
  if (problems.length) throw ApiError.invalidFields(problems);
  return {
    purpose: input.purpose as Purpose,
    status: input.status as ConsentState,
    source: source as ConsentSource,
    occurredAt,
    noticeVersionId: (input.noticeVersionId as string | undefined) ?? null,
    language: (input.language as ContactLanguage | undefined) ?? null,
    ip: null,
    userAgent: null,
    proof,
  };
}
