// M28-06: offline conversions (WD-406). Sales made outside WHIN-MKT (a shop till, a phone order, an
// invoice paid elsewhere) come in as a CSV file or through the API, one row per order:
// order id, email and/or phone (or their SHA-256 hashes), amount, currency, date.
//  - Raw emails and phones are hashed as soon as they are read (lower-case email; phone in E.164 with
//    the company's country as default) and never stored or logged; only the hashes are kept.
//  - A row matches a person whose email, phone or WhatsApp number has the same hash. Erased and merged
//    people never match. A matched sale becomes a purchase on the person's timeline (source
//    "offline_upload") only when the person's latest profiling consent is "given"; without it the
//    row is kept as "no consent" (counted in the upload's totals only, nothing written about the
//    person, never sent to an ad platform). An order id is used once per company (a repeat is a duplicate, never counted
//    twice). Unmatched rows keep only their hashes, so they can match when the person turns up.
//  - A matched sale whose person came through an ad platform (their latest lead's click id, ad form
//    or UTM source) is queued as a "paid" conversion for that platform's ad account when the account
//    sends conversions; the ads job checks the person's consent again before anything is sent
//    (practice ad accounts while live ads are off).
// Uploading and matching again: integrations:manage, company-wide; the log: integrations:view.
// Audited in counts only.
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { cameFrom, conversionEventId } from '../ads/ads-conversion-rules.js';
import { AuditService } from '../audit/audit.service.js';
import { normaliseEmail, objectWithOnly, toE164 } from '../contacts/contact-input.js';
import { readCsv } from '../contacts/spreadsheet.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { PROFILING_GIVEN } from '../predictive/predictive.service.js';

export const MAX_ROWS = 5000;
const MAX_CSV_BYTES = 2_000_000;
const HASH = /^[0-9a-f]{64}$/;

export type OfflineRow = { orderId?: unknown; email?: unknown; phone?: unknown; emailSha256?: unknown; phoneSha256?: unknown; amount?: unknown; currency?: unknown; occurredAt?: unknown };
type Clean = { row: number; orderRef: string; emailHash: string | null; phoneHash: string | null; amount: string; currency: string; occurredAt: Date };
type Problem = { row: number; code: string };

export const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

/** CSV header names (case and spaces ignored) → row fields. */
const HEADERS: Record<string, keyof OfflineRow> = {
  orderid: 'orderId',
  order: 'orderId',
  ordernumber: 'orderId',
  email: 'email',
  phone: 'phone',
  mobile: 'phone',
  emailsha256: 'emailSha256',
  phonesha256: 'phoneSha256',
  amount: 'amount',
  value: 'amount',
  currency: 'currency',
  date: 'occurredAt',
  occurredat: 'occurredAt',
  orderdate: 'occurredAt',
};

/** Rows of a CSV file with a header line (the names above). */
export function rowsOfCsv(text: string): { rows: OfflineRow[]; unknownColumns: boolean } {
  const lines = readCsv(Buffer.from(text, 'utf8'));
  const [head, ...body] = lines;
  if (!head) return { rows: [], unknownColumns: false };
  const fields = head.cells.map((cell) => HEADERS[cell.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? null);
  return {
    unknownColumns: !fields.includes('orderId') || !fields.includes('amount') || !fields.some((field) => field === 'email' || field === 'phone' || field === 'emailSha256' || field === 'phoneSha256'),
    rows: body.filter((line) => line.cells.some((cell) => cell.trim() !== '')).map((line) => Object.fromEntries(fields.map((field, i) => [field, line.cells[i]]).filter(([field]) => field !== null))),
  };
}

/** One row checked and hashed (raw identifiers end here). */
export function cleanRow(input: OfflineRow, row: number, country: string, currency: string, now: Date): Clean | Problem {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
  const orderRef = text(input.orderId);
  if (!orderRef || orderRef.length > 100) return { row, code: 'order_id' };
  const rawEmail = text(input.email);
  const email = rawEmail ? normaliseEmail(rawEmail) : null;
  const rawPhone = text(input.phone);
  const phone = rawPhone ? toE164(rawPhone, country) : null;
  const emailHash = email ? sha256(email) : HASH.test(text(input.emailSha256).toLowerCase()) ? text(input.emailSha256).toLowerCase() : null;
  const phoneHash = phone ? sha256(phone) : HASH.test(text(input.phoneSha256).toLowerCase()) ? text(input.phoneSha256).toLowerCase() : null;
  if (!emailHash && !phoneHash) return { row, code: 'identifier' };
  const amountText = text(input.amount).replace(/,/g, '');
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(amountText)) return { row, code: 'amount' };
  const rowCurrency = (text(input.currency) || currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(rowCurrency)) return { row, code: 'currency' };
  const dateText = text(input.occurredAt);
  const at = dateText ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(dateText) ? `${dateText}T12:00:00Z` : dateText) : now;
  if (Number.isNaN(at.getTime()) || at.getTime() > now.getTime() + 86_400_000 || at.getTime() < now.getTime() - 3 * 365 * 86_400_000) return { row, code: 'date' };
  return { row, orderRef, emailHash, phoneHash, amount: Number(amountText).toFixed(2), currency: rowCurrency, occurredAt: at };
}

type UploadRow = { id: string; name: string; via: 'csv' | 'api'; rows_total: number; matched: number; unmatched: number; no_consent: number; duplicates: number; invalid: number; queued_for_ads: number; problems: Problem[]; created_by_name: string | null; created_at: Date };

@Injectable()
export class OfflineService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private static view(row: UploadRow) {
    return { id: row.id, name: row.name, via: row.via, rows: row.rows_total, matched: row.matched, noConsent: row.no_consent, unmatched: row.unmatched, duplicates: row.duplicates, invalid: row.invalid, queuedForAds: row.queued_for_ads, problems: row.problems, createdBy: row.created_by_name, createdAt: row.created_at.toISOString() };
  }

  /** GET /v1/attribution/offline/uploads (integrations:view): the latest uploads, counts only. */
  async list(company: CompanyContext) {
    if (!can(company, 'integrations:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (await client.query<UploadRow>(`SELECT * FROM attribution.offline_uploads ORDER BY created_at DESC LIMIT 50`)).rows;
      const currency = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = app.current_tenant_id()`)).rows[0]!.currency;
      const waiting = Number((await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM attribution.offline_conversions WHERE status = 'unmatched'`)).rows[0]!.n);
      return { items: rows.map(OfflineService.view), currency, unmatchedWaiting: waiting, maxRows: MAX_ROWS, canUpload: can(company, 'integrations:manage') && company.brandIds === null };
    });
  }

  /**
   * POST /v1/attribution/offline/uploads { name?, csv } or { name?, rows: [...] } (integrations:manage,
   * company-wide): checks, hashes, matches and records the sales. Audited (counts only).
   */
  async upload(company: CompanyContext, body: unknown, now = new Date()) {
    if (!can(company, 'integrations:manage') || company.brandIds !== null) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['name', 'csv', 'rows']);
    let raw: OfflineRow[];
    let via: 'csv' | 'api';
    if (typeof input.csv === 'string') {
      if (Buffer.byteLength(input.csv, 'utf8') > MAX_CSV_BYTES) throw ApiError.invalidFields([{ field: 'csv', code: 'field_too_long' }]);
      const parsed = rowsOfCsv(input.csv);
      if (parsed.unknownColumns) throw ApiError.invalidFields([{ field: 'csv', code: 'offline_columns' }]);
      raw = parsed.rows;
      via = 'csv';
    } else if (Array.isArray(input.rows) && input.rows.every((row) => row && typeof row === 'object' && !Array.isArray(row))) {
      raw = input.rows as OfflineRow[];
      via = 'api';
    } else throw ApiError.invalidFields([{ field: 'rows', code: 'field_required' }]);
    if (!raw.length) throw ApiError.invalidFields([{ field: via === 'csv' ? 'csv' : 'rows', code: 'field_required' }]);
    if (raw.length > MAX_ROWS) throw ApiError.invalidFields([{ field: via === 'csv' ? 'csv' : 'rows', code: 'offline_too_many_rows' }]);
    const name = (typeof input.name === 'string' && input.name.trim() ? input.name.trim() : `${via === 'csv' ? 'CSV' : 'API'} ${now.toISOString().slice(0, 16).replace('T', ' ')}`).slice(0, 200);

    return this.database.inTenant(company.tenantId, async (client) => {
      const company_ = (await client.query<{ currency: string; country: string }>(`SELECT currency, country FROM tenant.companies WHERE id = app.current_tenant_id()`)).rows[0]!;
      const problems: Problem[] = [];
      const clean: Clean[] = [];
      const seen = new Set<string>();
      let duplicates = 0;
      raw.forEach((item, index) => {
        const result = cleanRow(item, index + 1, company_.country, company_.currency, now);
        if ('code' in result) problems.push(result);
        else if (seen.has(result.orderRef)) duplicates += 1;
        else {
          seen.add(result.orderRef);
          clean.push(result);
        }
      });
      // Orders already recorded (any earlier upload) are duplicates.
      const known = new Set((await client.query<{ order_ref: string }>(`SELECT order_ref FROM attribution.offline_conversions WHERE order_ref = ANY($1::text[])`, [clean.map((row) => row.orderRef)])).rows.map((row) => row.order_ref));
      const fresh = clean.filter((row) => !known.has(row.orderRef));
      duplicates += clean.length - fresh.length;
      const people = await this.match(client, fresh);
      const consented = await this.consented(client, [...new Set(people.values())]);
      const upload = (
        await client.query<UploadRow>(
          `INSERT INTO attribution.offline_uploads (name, via, rows_total, duplicates, invalid, problems, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [name, via, raw.length, duplicates, problems.length, JSON.stringify(problems.slice(0, 100)), company.userName],
        )
      ).rows[0]!;
      let matched = 0;
      let noConsent = 0;
      let queued = 0;
      for (const row of fresh) {
        const contactId = (row.emailHash ? people.get(`e:${row.emailHash}`) : undefined) ?? (row.phoneHash ? people.get(`p:${row.phoneHash}`) : undefined) ?? null;
        const status = !contactId ? 'unmatched' : consented.has(contactId) ? 'matched' : 'no_consent';
        await client.query(
          `INSERT INTO attribution.offline_conversions (upload_id, order_ref, email_hash, phone_hash, contact_id, amount, currency, occurred_at, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [upload.id, row.orderRef, row.emailHash, row.phoneHash, contactId, row.amount, row.currency, row.occurredAt, status],
        );
        if (status === 'no_consent') noConsent += 1;
        if (status !== 'matched') continue;
        matched += 1;
        queued += await this.record(client, contactId!, row, upload.id, now);
      }
      const unmatched = fresh.length - matched - noConsent;
      const done = (
        await client.query<UploadRow>(`UPDATE attribution.offline_uploads SET matched = $2, unmatched = $3, queued_for_ads = $4, no_consent = $5 WHERE id = $1 RETURNING *`, [upload.id, matched, unmatched, queued, noConsent])
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'offline_upload', id: done.id, label: done.name }, after: { via, rows: raw.length, matched, noConsent, unmatched, duplicates, invalid: problems.length, queuedForAds: queued } });
      return OfflineService.view(done);
    });
  }

  /** People (not erased, not merged) by the hashes of their email, phone and WhatsApp number. */
  private async match(client: pg.PoolClient, rows: Clean[]): Promise<Map<string, string>> {
    const emails = [...new Set(rows.map((row) => row.emailHash).filter((hash): hash is string => hash !== null))];
    const phones = [...new Set(rows.map((row) => row.phoneHash).filter((hash): hash is string => hash !== null))];
    const found = new Map<string, string>();
    if (!emails.length && !phones.length) return found;
    const { rows: people } = await client.query<{ id: string; e: string | null; p: string | null; w: string | null }>(
      `SELECT id, e, p, w FROM (
         SELECT c.id, c.created_at,
                CASE WHEN c.email IS NOT NULL THEN encode(sha256(convert_to(lower(btrim(c.email)), 'UTF8')), 'hex') END AS e,
                CASE WHEN c.phone IS NOT NULL THEN encode(sha256(convert_to(c.phone, 'UTF8')), 'hex') END AS p,
                CASE WHEN c.whatsapp IS NOT NULL THEN encode(sha256(convert_to(c.whatsapp, 'UTF8')), 'hex') END AS w
           FROM contacts.contacts c WHERE c.erased_at IS NULL AND c.merged_into IS NULL AND c.status <> 'archived') x
        WHERE e = ANY($1::text[]) OR p = ANY($2::text[]) OR w = ANY($2::text[])
        ORDER BY created_at`,
      [emails, phones],
    );
    // The oldest person wins when two share an identifier.
    for (const person of people) {
      if (person.e && !found.has(`e:${person.e}`)) found.set(`e:${person.e}`, person.id);
      for (const phone of [person.p, person.w]) if (phone && !found.has(`p:${phone}`)) found.set(`p:${phone}`, person.id);
    }
    return found;
  }

  /** The people whose latest profiling consent is "given" (WD-406): only their sales are recorded. */
  private async consented(client: pg.PoolClient, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const { rows } = await client.query<{ id: string }>(`SELECT c.id FROM contacts.contacts c WHERE c.id = ANY($1::uuid[]) AND ${PROFILING_GIVEN}`, [ids]);
    return new Set(rows.map((row) => row.id));
  }

  /** The purchase on the timeline, and the "paid" conversion for the ad platform the person came from. */
  private async record(client: pg.PoolClient, contactId: string, row: Clean, uploadId: string, now: Date): Promise<number> {
    await client.query(
      `INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source, amount, currency) VALUES ($1, 'purchase', $2, 'offline', $3, 'offline_upload', $4, $5)`,
      [contactId, row.occurredAt, JSON.stringify({ orderRef: row.orderRef, uploadId }), row.amount, row.currency],
    );
    const lead = (
      await client.query<{ id: string; brand_id: string; click_ids: Record<string, string> | null; ad_platform: string | null; utm_source: string | null }>(
        `SELECT id, brand_id, click_ids, ad->>'platform' AS ad_platform, utm->>'utm_source' AS utm_source FROM pipeline.records WHERE kind = 'lead' AND contact_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [contactId],
      )
    ).rows[0];
    if (!lead) return 0;
    const accounts = (await client.query<{ id: string; platform: 'google' | 'meta' | 'linkedin' | 'tiktok' }>(`SELECT id, platform FROM ads.accounts WHERE brand_id = $1 AND status = 'connected' AND conversions_enabled AND 'paid' = ANY(conversion_events)`, [lead.brand_id])).rows;
    let queued = 0;
    for (const account of accounts) {
      if (!cameFrom({ clickIds: lead.click_ids ?? {}, adPlatform: lead.ad_platform, utmSource: lead.utm_source }, account.platform)) continue;
      const added = await client.query(
        `INSERT INTO ads.conversions (account_id, lead_id, event, event_id, occurred_at, value, currency, next_attempt_at) VALUES ($1, $2, 'paid', $3, $4, $5::numeric, $6, $7) ON CONFLICT (account_id, event_id) DO NOTHING`,
        [account.id, lead.id, conversionEventId(lead.id, 'paid', `off-${row.orderRef}`), row.occurredAt, row.amount, row.currency, now],
      );
      queued += added.rowCount ?? 0;
    }
    return queued;
  }

  /**
   * POST /v1/attribution/offline/rematch (integrations:manage, company-wide): tries the unmatched
   * rows again (people added since); a new match is recorded as above. Audited (counts only).
   */
  async rematch(company: CompanyContext, now = new Date()) {
    if (!can(company, 'integrations:manage') || company.brandIds !== null) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const waiting = (
        await client.query<{ id: string; upload_id: string; order_ref: string; email_hash: string | null; phone_hash: string | null; amount: string; currency: string; occurred_at: Date }>(
          `SELECT id, upload_id, order_ref, email_hash, phone_hash, amount::text, currency, occurred_at FROM attribution.offline_conversions WHERE status = 'unmatched' ORDER BY occurred_at LIMIT ${MAX_ROWS} FOR UPDATE`,
        )
      ).rows;
      const rows: (Clean & { id: string; uploadId: string })[] = waiting.map((row, index) => ({ row: index + 1, id: row.id, uploadId: row.upload_id, orderRef: row.order_ref, emailHash: row.email_hash?.trim() ?? null, phoneHash: row.phone_hash?.trim() ?? null, amount: row.amount, currency: row.currency.trim(), occurredAt: row.occurred_at }));
      const people = await this.match(client, rows);
      const consented = await this.consented(client, [...new Set(people.values())]);
      let matched = 0;
      let noConsent = 0;
      let queued = 0;
      for (const row of rows) {
        const contactId = (row.emailHash ? people.get(`e:${row.emailHash}`) : undefined) ?? (row.phoneHash ? people.get(`p:${row.phoneHash}`) : undefined) ?? null;
        if (!contactId) continue;
        if (!consented.has(contactId)) {
          // Found, but no profiling consent: counted only, nothing recorded about the person.
          await client.query(`UPDATE attribution.offline_conversions SET status = 'no_consent', contact_id = $2 WHERE id = $1`, [row.id, contactId]);
          await client.query(`UPDATE attribution.offline_uploads SET no_consent = no_consent + 1, unmatched = unmatched - 1 WHERE id = $1`, [row.uploadId]);
          noConsent += 1;
          continue;
        }
        await client.query(`UPDATE attribution.offline_conversions SET status = 'matched', contact_id = $2 WHERE id = $1`, [row.id, contactId]);
        await client.query(`UPDATE attribution.offline_uploads SET matched = matched + 1, unmatched = unmatched - 1 WHERE id = $1`, [row.uploadId]);
        matched += 1;
        const added = await this.record(client, contactId, row, row.uploadId, now);
        if (added) await client.query(`UPDATE attribution.offline_uploads SET queued_for_ads = queued_for_ads + $2 WHERE id = $1`, [row.uploadId, added]);
        queued += added;
      }
      await this.audit.record(client, { action: 'update', record: { type: 'offline_upload', id: null, label: 'Match again' }, after: { tried: rows.length, matched, noConsent, queuedForAds: queued } });
      return { tried: rows.length, matched, noConsent, queuedForAds: queued };
    });
  }
}
