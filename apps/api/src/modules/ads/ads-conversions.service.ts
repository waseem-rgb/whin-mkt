// M13-03: offline conversions. A lead's lead / qualified / won / paid events go back to the ad
// platform it came from, so the platform's bidding learns which clicks became customers.
//  - Per ad account (integrations:manage): on or off, and which of the four events to send.
//  - The ads job collects new events every few minutes (leads of the account's brand that came from
//    that platform, WD-179; "paid" from WHIN-Finance's paid invoices when Finance is linked) and
//    uploads what is due through the platform's API (Google Data Manager API, Meta and LinkedIn
//    Conversions APIs: local mocks, WD-170).
//  - At upload time the person's consent is read again (country pack `ads.conversions`, WD-177):
//    without it the event is left out ("No consent"); only SHA-256 hashes of the consented
//    identifiers and the ad click id are sent. Nothing personal is stored or logged here.
//  - Each event has one id (dedupe: a repeat is never sent twice, and the platform drops
//    repeats). Failures are kept per event with their code; temporary ones are retried (5 min,
//    30 min, 2 h, 12 h), then they fail and can be retried by hand. Three uploads failing in a row
//    tell the Inbox once (closed by the next good upload). Audited in counts only.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import type { Invoice } from '../integrations/link-types.js';
import { AD_ACCOUNT_SELECT, type AdAccountRow, AdsAccountsService, trimAmount } from './ads-accounts.service.js';
import {
  ALERT_AFTER_FAILED_UPLOADS,
  cameFrom,
  CONVERSION_API,
  CONVERSION_EVENTS,
  CONVERSION_WINDOW_DAYS,
  type ConversionEvent,
  conversionEventId,
  conversionIdentity,
  isConversionEvent,
  isFinalCode,
  nextAttempt,
  type OutgoingConversion,
  PLATFORM_EVENT_NAMES,
  STRICT_CONVERSION_RULE,
  UPLOAD_BATCH,
} from './ads-conversion-rules.js';
import type { AudienceConsentRule, ConsentState } from './ads-rules.js';

export const ADS_CONVERSIONS_ALERT = 'ads.conversions';
/** Minutes between two collections of new events per company (the ads job runs every minute). */
const COLLECT_EVERY_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

type Trigger = 'auto' | 'manual' | 'retry';
export type UploadResult = { sent: number; failed: number; skipped: number; duplicates: number; status: 'ok' | 'partly' | 'failed' | 'nothing'; error: string | null };
type LeadRow = {
  id: string;
  contact_id: string;
  created_at: Date;
  sql_at: Date | null;
  closed_at: Date | null;
  status: string;
  won_amount: string | null;
  won_currency: string | null;
  click_ids: Record<string, string>;
  ad_platform: string | null;
  utm_source: string | null;
  email: string | null;
};

const READABLE: Record<string, string> = {
  token_expired: 'access ended',
  access_revoked: 'access was taken back',
  billing_issue: 'the ad account has a billing problem on the platform',
  rate_limited: 'the platform asked us to slow down',
  temporary: 'the platform did not answer',
};

@Injectable()
export class AdsConversionsService implements OnModuleInit {
  private readonly collectedAt = new Map<string, number>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(AdsAccountsService) private readonly accounts: AdsAccountsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(ADS_CONVERSIONS_ALERT, {
      permission: 'integrations:manage',
      notice: true,
      describe: {
        name: { en: 'Offline conversions', ar: 'التحويلات غير المتصلة', hi: 'ऑफ़लाइन कन्वर्ज़न' },
        fields: {
          account: { en: 'Ad account', ar: 'حساب الإعلانات', hi: 'विज्ञापन खाता' },
          platform: { en: 'Platform', ar: 'المنصة', hi: 'प्लैटफ़ॉर्म' },
          problem: { en: 'Problem', ar: 'المشكلة', hi: 'समस्या' },
          failedUploads: { en: 'Uploads failed in a row', ar: 'عمليات رفع فاشلة متتالية', hi: 'लगातार विफल अपलोड' },
        },
        reasons: {
          ads_conversions_failing: {
            en: 'The last {count} uploads of offline conversions to the ad account {account} ({platform}) failed: {problem}. Open Ads › Conversions to see the errors; uploads are tried again by themselves.',
            ar: 'فشلت آخر {count} عمليات رفع للتحويلات غير المتصلة إلى حساب الإعلانات {account} ({platform}): {problem}. افتح الإعلانات › التحويلات لرؤية الأخطاء؛ تُعاد المحاولة تلقائيًا.',
            hi: 'विज्ञापन खाते {account} ({platform}) पर ऑफ़लाइन कन्वर्ज़न के पिछले {count} अपलोड विफल रहे: {problem}। गलतियाँ देखने के लिए विज्ञापन › कन्वर्ज़न खोलें; अपलोड अपने आप फिर से कोशिश करते हैं।',
          },
        },
      },
    });
  }

  private async rule(client: pg.PoolClient): Promise<AudienceConsentRule> {
    const country = (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]?.country ?? '';
    try {
      return this.packs.get(country).ads?.conversions ?? STRICT_CONVERSION_RULE;
    } catch {
      return STRICT_CONVERSION_RULE;
    }
  }

  // ------------------------------------------------------------ the ads job

  /** One company's conversions round: collect new events (every few minutes, or when forced), then upload what is due. */
  async run(tenantId: string, now = new Date(), options: { collect?: boolean } = {}): Promise<UploadResult[]> {
    if (options.collect ?? now.getTime() - (this.collectedAt.get(tenantId) ?? 0) >= COLLECT_EVERY_MS) {
      this.collectedAt.set(tenantId, now.getTime());
      await this.collect(tenantId, now);
    }
    const accounts = await this.database.inTenant(tenantId, async (client) => (await client.query<{ id: string }>(`SELECT DISTINCT account_id AS id FROM ads.conversions WHERE status = 'pending' AND next_attempt_at <= $1`, [now])).rows);
    const out: UploadResult[] = [];
    for (const account of accounts) out.push(await this.upload(tenantId, account.id, 'auto', now));
    return out;
  }

  /** Finds the events not yet recorded for every account that sends conversions. Returns how many were added. */
  async collect(tenantId: string, now = new Date()): Promise<number> {
    const accounts = await this.database.inTenant(tenantId, async (client) => (await client.query<AdAccountRow & { conversion_events: string[] }>(`${AD_ACCOUNT_SELECT} WHERE a.status = 'connected' AND a.conversions_enabled`)).rows);
    if (accounts.length === 0) return 0;
    const wantsPaid = accounts.some((account) => account.conversion_events.includes('paid'));
    const invoices = wantsPaid ? await this.paidInvoices(tenantId) : [];
    // CW4 (WD-188): each fully paid invoice belongs to ONE won lead: the lead its marketing reference
    // names, else the latest won lead of the contact with that email that was created by the invoice date.
    const invoiceLead = invoices.length ? await this.database.inTenant(tenantId, (client) => this.invoiceLeads(client, invoices)) : new Map<string, string>();
    let added = 0;
    for (const account of accounts) {
      added += await this.database.inTenant(tenantId, async (client) => {
        const since = new Date(now.getTime() - CONVERSION_WINDOW_DAYS[account.platform] * DAY_MS);
        const { rows: leads } = await client.query<LeadRow>(
          `SELECT r.id, r.contact_id, r.created_at, r.sql_at, r.closed_at, r.status, r.won_amount::text, r.won_currency::text, r.click_ids,
                  r.ad->>'platform' AS ad_platform, r.utm->>'utm_source' AS utm_source, c.email
             FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id
            WHERE r.kind = 'lead' AND r.brand_id = $1 AND greatest(r.created_at, coalesce(r.sql_at, r.created_at), coalesce(r.closed_at, r.created_at)) >= $2`,
          [account.brand_id, since],
        );
        let count = 0;
        const add = async (lead: LeadRow, event: ConversionEvent, at: Date, value: { amount: string; currency: string } | null, invoiceId?: string) => {
          if (at < since || at > new Date(now.getTime() + 60_000)) return;
          const inserted = await client.query(
            `INSERT INTO ads.conversions (account_id, lead_id, event, event_id, occurred_at, value, currency, next_attempt_at)
             VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8) ON CONFLICT (account_id, event_id) DO NOTHING`,
            [account.id, lead.id, event, conversionEventId(lead.id, event, invoiceId), at, value?.amount ?? null, value?.currency ?? null, now],
          );
          count += inserted.rowCount ?? 0;
        };
        // CW3 (WD-188): an event left out for missing consent is looked at again while the platform
        // still takes it: once the person gave the consent, it waits to be sent again.
        added += await this.reconsider(client, account, since, now);
        for (const lead of leads) {
          if (!cameFrom({ clickIds: lead.click_ids ?? {}, adPlatform: lead.ad_platform, utmSource: lead.utm_source }, account.platform)) continue;
          const events = new Set(account.conversion_events);
          if (events.has('lead')) await add(lead, 'lead', lead.created_at, null);
          if (events.has('qualified') && lead.sql_at) await add(lead, 'qualified', lead.sql_at, null);
          if (lead.status === 'won' && lead.closed_at) {
            if (events.has('won')) await add(lead, 'won', lead.closed_at, lead.won_amount && lead.won_currency ? { amount: lead.won_amount, currency: lead.won_currency.trim() } : null);
            if (events.has('paid')) {
              for (const invoice of invoices) {
                // Only when fully paid, with the whole amount (one event per invoice).
                if (invoiceLead.get(invoice.id) !== lead.id || invoice.status !== 'paid' || Number(invoice.amountDue.amount) > 0) continue;
                const at = new Date(Number.isNaN(Date.parse(invoice.updatedAt)) ? `${invoice.date}T12:00:00Z` : invoice.updatedAt);
                await add(lead, 'paid', at, { amount: Number(invoice.total.amount).toFixed(2), currency: invoice.total.currency }, invoice.id);
              }
            }
          }
        }
        return count;
      });
    }
    return added;
  }

  /** CW4: the one won lead each invoice is for (by its marketing reference, else by the contact's email). */
  private async invoiceLeads(client: pg.PoolClient, invoices: Invoice[]): Promise<Map<string, string>> {
    const { rows } = await client.query<{ id: string; created_at: Date; closed_at: Date; email: string | null }>(
      `SELECT r.id, r.created_at, r.closed_at, lower(c.email) AS email FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id
        WHERE r.kind = 'lead' AND r.status = 'won' AND r.closed_at IS NOT NULL ORDER BY r.closed_at DESC, r.id`,
    );
    const byId = new Set(rows.map((row) => row.id));
    const out = new Map<string, string>();
    for (const invoice of invoices) {
      const referenced = invoice.marketingReference?.startsWith('lead:') ? invoice.marketingReference.slice(5) : null;
      if (referenced && byId.has(referenced)) {
        out.set(invoice.id, referenced);
        continue;
      }
      const email = invoice.contactEmail?.toLowerCase();
      if (!email) continue;
      const lead = rows.find((row) => row.email === email && row.created_at.toISOString().slice(0, 10) <= invoice.date);
      if (lead) out.set(invoice.id, lead.id);
    }
    return out;
  }

  /** CW3: no-consent events of an account still inside the platform's window that may now be sent go back to waiting. */
  private async reconsider(client: pg.PoolClient, account: AdAccountRow, since: Date, now: Date): Promise<number> {
    const { rows } = await client.query<{ id: string; contact_id: string; email: string | null; phone: string | null; whatsapp: string | null; click_ids: Record<string, string> }>(
      `SELECT v.id, c.id AS contact_id, c.email, c.phone, c.whatsapp, r.click_ids FROM ads.conversions v JOIN pipeline.records r ON r.id = v.lead_id JOIN contacts.contacts c ON c.id = r.contact_id
        WHERE v.account_id = $1 AND v.status = 'skipped' AND v.reason = 'no_consent' AND v.occurred_at >= $2 AND c.status = 'active' AND c.merged_into IS NULL AND c.erased_at IS NULL`,
      [account.id, since],
    );
    if (rows.length === 0) return 0;
    const { rows: consentRows } = await client.query<{ contact_id: string; purpose: string; status: ConsentState }>(`SELECT contact_id, purpose, status FROM contacts.consent_current WHERE contact_id = ANY($1::uuid[])`, [rows.map((row) => row.contact_id)]);
    const consents = new Map<string, Map<string, ConsentState>>();
    for (const row of consentRows) consents.set(row.contact_id, (consents.get(row.contact_id) ?? new Map()).set(row.purpose, row.status));
    const rule = await this.rule(client);
    const ready = rows.filter((row) => conversionIdentity(row, consents.get(row.contact_id) ?? new Map(), rule, account.platform, row.click_ids ?? {}).ok).map((row) => row.id);
    if (ready.length === 0) return 0;
    const updated = await client.query(`UPDATE ads.conversions SET status = 'pending', reason = NULL, next_attempt_at = $2, updated_at = now() WHERE id = ANY($1::uuid[]) AND status = 'skipped'`, [ready, now]);
    return updated.rowCount ?? 0;
  }

  /** WHIN-Finance's paid and partly paid invoices (the mock here), when Finance is linked (ADR-0002). */
  private async paidInvoices(tenantId: string): Promise<Invoice[]> {
    const linked = await this.database.inTenant(tenantId, async (client) => (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'finance'`)).rows[0]?.status === 'connected');
    if (!linked) return [];
    try {
      const link = await this.integrations.finance(tenantId);
      const out: Invoice[] = [];
      let since: string | null = null;
      for (let page = 0; page < 20; page++) {
        const result = await link.listInvoices(since, 100);
        out.push(...result.items.filter((invoice) => ['paid', 'partly_paid'].includes(invoice.status)));
        if (!result.hasMore) break;
        since = result.nextCursor;
      }
      return out;
    } catch {
      // Finance did not answer: "paid" events wait for the next round.
      return [];
    }
  }

  /** Uploads one account's due events (at most UPLOAD_BATCH). */
  async upload(tenantId: string, accountId: string, trigger: Trigger, now = new Date()): Promise<UploadResult> {
    return this.database.inTenant(tenantId, async (client) => {
      const account = (await client.query<AdAccountRow & { conversion_fail_streak: number; conversion_alert_request_id: string | null }>(`${AD_ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [accountId])).rows[0];
      const result: UploadResult = { sent: 0, failed: 0, skipped: 0, duplicates: 0, status: 'nothing', error: null };
      if (!account) return result;
      const { rows: due } = await client.query<{ id: string; lead_id: string; event: ConversionEvent; event_id: string; occurred_at: Date; value: string | null; currency: string | null; attempts: number }>(
        `SELECT id, lead_id, event, event_id, occurred_at, value::text, currency::text, attempts FROM ads.conversions
          WHERE account_id = $1 AND status = 'pending' AND next_attempt_at <= $2 ORDER BY occurred_at LIMIT $3 FOR UPDATE SKIP LOCKED`,
        [accountId, now, UPLOAD_BATCH],
      );
      if (due.length === 0) return result;
      const { rows: leadRows } = await client.query<{ id: string; click_ids: Record<string, string>; contact_id: string; email: string | null; phone: string | null; whatsapp: string | null; usable: boolean }>(
        `SELECT r.id, r.click_ids, r.contact_id, c.email, c.phone, c.whatsapp, (c.status = 'active' AND c.merged_into IS NULL AND c.erased_at IS NULL) AS usable
           FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.id = ANY($1::uuid[])`,
        [[...new Set(due.map((row) => row.lead_id))]],
      );
      const leads = new Map(leadRows.map((row) => [row.id, row]));
      const { rows: consentRows } = await client.query<{ contact_id: string; purpose: string; status: ConsentState }>(`SELECT contact_id, purpose, status FROM contacts.consent_current WHERE contact_id = ANY($1::uuid[])`, [leadRows.map((row) => row.contact_id)]);
      const consents = new Map<string, Map<string, ConsentState>>();
      for (const row of consentRows) consents.set(row.contact_id, (consents.get(row.contact_id) ?? new Map()).set(row.purpose, row.status));
      const rule = await this.rule(client);
      const windowStart = new Date(now.getTime() - CONVERSION_WINDOW_DAYS[account.platform] * DAY_MS);
      const outgoing: (OutgoingConversion & { rowId: string; attempts: number; matchedWith: string[] })[] = [];
      const uploadId = (await client.query<{ id: string }>(`INSERT INTO ads.conversion_uploads (account_id, at, trigger, status) VALUES ($1, $2, $3, 'ok') RETURNING id`, [accountId, now, trigger])).rows[0]!.id;
      const skip = async (id: string, reason: string) => {
        await client.query(`UPDATE ads.conversions SET status = 'skipped', reason = $2, upload_id = $3, next_attempt_at = NULL, updated_at = now() WHERE id = $1`, [id, reason, uploadId]);
        result.skipped += 1;
      };
      for (const row of due) {
        const lead = leads.get(row.lead_id);
        if (!lead || !lead.usable) {
          await skip(row.id, 'person_gone');
          continue;
        }
        if (row.occurred_at < windowStart) {
          await skip(row.id, 'too_old');
          continue;
        }
        const identity = conversionIdentity(lead, consents.get(lead.contact_id) ?? new Map(), rule, account.platform, lead.click_ids ?? {});
        if (!identity.ok) {
          await skip(row.id, identity.reason);
          continue;
        }
        outgoing.push({ rowId: row.id, attempts: row.attempts, eventId: row.event_id, event: row.event, occurredAt: row.occurred_at, value: row.value, currency: row.currency?.trim() ?? null, identity: identity.identity, matchedWith: identity.matchedWith });
      }
      let accountError: string | null = null;
      // CW2: per-event refusals that a retry could fix (not a bad click id or hash).
      let retryable = 0;
      if (outgoing.length > 0) {
        const token = account.status === 'connected' ? await this.accounts.usableToken(client, account, now) : null;
        const answer = token ? this.accounts.providers[account.platform].uploadConversions(token, { externalId: account.external_id }, outgoing, now) : ({ ok: false, code: 'token_expired' } as const);
        if (!answer.ok) {
          accountError = answer.code;
          for (const item of outgoing) await this.fail(client, item.rowId, item.attempts + 1, answer.code, uploadId, now);
          result.failed += outgoing.length;
        } else {
          const byId = new Map(answer.results.map((item) => [item.eventId, item]));
          for (const item of outgoing) {
            const answered = byId.get(item.eventId);
            if (answered?.ok) {
              await client.query(`UPDATE ads.conversions SET status = 'sent', reason = $2, attempts = attempts + 1, matched_with = $3, upload_id = $4, sent_at = $5, next_attempt_at = NULL, updated_at = now() WHERE id = $1`, [
                item.rowId,
                answered.duplicate ? 'already_received' : null,
                item.matchedWith,
                uploadId,
                now,
              ]);
              result.sent += 1;
              if (answered.duplicate) result.duplicates += 1;
            } else {
              await this.fail(client, item.rowId, item.attempts + 1, answered?.code ?? 'temporary', uploadId, now);
              result.failed += 1;
              if (!isFinalCode(answered?.code ?? 'temporary')) retryable += 1;
            }
          }
        }
      }
      result.error = accountError;
      result.status = accountError || (result.failed > 0 && result.sent === 0) ? 'failed' : result.failed > 0 ? 'partly' : 'ok';
      await client.query(`UPDATE ads.conversion_uploads SET status = $2, sent = $3, failed = $4, skipped = $5, duplicates = $6, error = $7 WHERE id = $1`, [
        uploadId,
        result.status,
        result.sent,
        result.failed,
        result.skipped,
        result.duplicates,
        accountError,
      ]);
      // Keep the 200 latest uploads of an account.
      await client.query(`DELETE FROM ads.conversion_uploads WHERE account_id = $1 AND id NOT IN (SELECT id FROM ads.conversion_uploads WHERE account_id = $1 ORDER BY at DESC LIMIT 200)`, [accountId]);
      await this.alert(client, account, result, accountError !== null || (result.sent === 0 && retryable > 0));
      await this.audit.record(client, {
        action: 'send',
        actor: SYSTEM,
        record: { type: 'ad_conversions', id: account.id, label: `${account.name} (${account.platform})` },
        after: { api: CONVERSION_API[account.platform], trigger, status: result.status, sent: result.sent, failed: result.failed, leftOut: result.skipped, alreadyReceived: result.duplicates, error: accountError },
      });
      return result;
    });
  }

  private async fail(client: pg.PoolClient, id: string, attempts: number, code: string, uploadId: string, now: Date) {
    const next = nextAttempt(attempts, now, code);
    await client.query(`UPDATE ads.conversions SET status = $2, reason = $3, attempts = $4, next_attempt_at = $5, upload_id = $6, updated_at = now() WHERE id = $1`, [id, next ? 'pending' : 'failed', code, attempts, next, uploadId]);
  }

  /** Three failed uploads in a row tell the Inbox once; a good upload closes it. */
  private async alert(client: pg.PoolClient, account: AdAccountRow & { conversion_fail_streak: number; conversion_alert_request_id: string | null }, result: UploadResult, counts: boolean) {
    // CW2 (WD-188): only an account-level failure, or events refused for a reason that may pass,
    // count toward the streak; an upload whose events were all refused for good (a bad click id) does not.
    if (counts) {
      const streak = account.conversion_fail_streak + 1;
      await client.query('UPDATE ads.accounts SET conversion_fail_streak = $2 WHERE id = $1', [account.id, streak]);
      if (streak >= ALERT_AFTER_FAILED_UPLOADS && !account.conversion_alert_request_id) {
        const problem = result.error ?? 'every event was refused';
        const requestId = await this.inbox.raise(client, {
          type: ADS_CONVERSIONS_ALERT,
          title: `${account.name} (${account.platform}): offline conversions failing`.slice(0, 200),
          record: { type: 'ad_account', id: account.id, label: account.name },
          requestedBy: this.accounts.requester(account),
          after: { account: `${account.name} ${account.external_id}`, platform: account.platform, problem, failedUploads: streak },
          reasons: [{ code: 'ads_conversions_failing', params: { count: streak, account: account.name.slice(0, 120), platform: account.platform, problem: READABLE[problem] ?? problem } }],
          risk: 'low',
        });
        await client.query('UPDATE ads.accounts SET conversion_alert_request_id = $2 WHERE id = $1', [account.id, requestId]);
      }
      return;
    }
    if (result.sent > 0) {
      await client.query('UPDATE ads.accounts SET conversion_fail_streak = 0 WHERE id = $1', [account.id]);
      if (account.conversion_alert_request_id) {
        await this.inbox.withdrawByModule(client, account.conversion_alert_request_id, this.accounts.requester(account), 'Uploads work again');
        await client.query('UPDATE ads.accounts SET conversion_alert_request_id = NULL WHERE id = $1', [account.id]);
      }
    }
  }

  // ------------------------------------------------------------ the screen

  /** GET /v1/ads/conversions: per account its settings and counts, the latest uploads and events (no personal data). */
  async overview(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<AdAccountRow & { conversions_enabled: boolean; conversion_events: string[]; conversions_updated_by_name: string | null; conversions_updated_at: Date | null; conversion_fail_streak: number }>(
        `${AD_ACCOUNT_SELECT} WHERE a.status <> 'disconnected' ORDER BY b.name, a.platform, a.name`,
      );
      const accounts = rows.filter((row) => mayUseBrand(company, row.brand_id));
      const ids = accounts.map((row) => row.id);
      const since = new Date(now.getTime() - 30 * DAY_MS);
      const { rows: counts } = await client.query<{ account_id: string; status: string; n: number }>(
        `SELECT account_id, status, count(*)::int AS n FROM ads.conversions WHERE account_id = ANY($1::uuid[]) AND created_at >= $2 GROUP BY 1, 2`,
        [ids, since],
      );
      const { rows: uploads } = await client.query<{ id: string; account_id: string; at: Date; trigger: string; status: string; sent: number; failed: number; skipped: number; duplicates: number; error: string | null }>(
        `SELECT id, account_id, at, trigger, status, sent, failed, skipped, duplicates, error FROM ads.conversion_uploads WHERE account_id = ANY($1::uuid[]) ORDER BY at DESC LIMIT 30`,
        [ids],
      );
      const { rows: events } = await client.query<{ id: string; account_id: string; lead_id: string; lead_title: string; event: string; event_id: string; occurred_at: Date; value: string | null; currency: string | null; status: string; reason: string | null; attempts: number; next_attempt_at: Date | null; matched_with: string[]; sent_at: Date | null }>(
        `SELECT v.id, v.account_id, v.lead_id, r.title AS lead_title, v.event, v.event_id, v.occurred_at, v.value::text, v.currency::text, v.status, v.reason, v.attempts, v.next_attempt_at, v.matched_with, v.sent_at
           FROM ads.conversions v JOIN pipeline.records r ON r.id = v.lead_id WHERE v.account_id = ANY($1::uuid[]) ORDER BY v.updated_at DESC, v.occurred_at DESC LIMIT 100`,
        [ids],
      );
      const money = can(company, 'budget:view');
      const name = new Map(accounts.map((row) => [row.id, { id: row.id, name: row.name, platform: row.platform }]));
      const finance = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'finance'`)).rows[0]?.status === 'connected';
      return {
        canManage: can(company, 'integrations:manage'),
        financeLinked: finance,
        events: CONVERSION_EVENTS,
        accounts: accounts.map((row) => {
          const of = (status: string) => counts.find((item) => item.account_id === row.id && item.status === status)?.n ?? 0;
          return {
            id: row.id,
            name: row.name,
            platform: row.platform,
            brand: { id: row.brand_id, name: row.brand_name },
            state: row.status,
            api: CONVERSION_API[row.platform],
            enabled: row.conversions_enabled,
            sendEvents: row.conversion_events,
            eventNames: PLATFORM_EVENT_NAMES[row.platform],
            windowDays: CONVERSION_WINDOW_DAYS[row.platform],
            failingUploads: row.conversion_fail_streak,
            updatedBy: row.conversions_updated_by_name,
            updatedAt: row.conversions_updated_at?.toISOString() ?? null,
            last30: { sent: of('sent'), failed: of('failed'), pending: of('pending'), skipped: of('skipped') },
          };
        }),
        uploads: uploads.map((row) => ({ id: row.id, account: name.get(row.account_id)!, at: row.at.toISOString(), trigger: row.trigger, status: row.status, sent: row.sent, failed: row.failed, skipped: row.skipped, duplicates: row.duplicates, error: row.error })),
        items: events.map((row) => ({
          id: row.id,
          account: name.get(row.account_id)!,
          lead: { id: row.lead_id, title: row.lead_title },
          event: row.event,
          eventId: row.event_id,
          occurredAt: row.occurred_at.toISOString(),
          value: money && row.value !== null ? trimAmount(row.value) : null,
          currency: row.currency?.trim() ?? null,
          status: row.status,
          reason: row.reason,
          attempts: row.attempts,
          nextAttemptAt: row.next_attempt_at?.toISOString() ?? null,
          matchedWith: row.matched_with,
          sentAt: row.sent_at?.toISOString() ?? null,
        })),
      };
    });
  }

  /** PUT /v1/ads/accounts/:id/conversions { enabled?, events? } (integrations:manage). Audited. */
  async updateSettings(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['enabled', 'events']);
    const problems: { field: string; code: 'field_invalid' | 'invalid_choice' }[] = [];
    if (input.enabled !== undefined && typeof input.enabled !== 'boolean') problems.push({ field: 'enabled', code: 'field_invalid' });
    if (input.events !== undefined && (!Array.isArray(input.events) || input.events.length === 0 || !input.events.every(isConversionEvent))) problems.push({ field: 'events', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await this.accounts.row(client, company, id, true)) as AdAccountRow & { conversions_enabled: boolean; conversion_events: string[] };
      if (row.status === 'disconnected') throw new ApiError(409, 'ads_account_disconnected');
      const enabled = (input.enabled as boolean | undefined) ?? row.conversions_enabled;
      const events = input.events ? CONVERSION_EVENTS.filter((event) => (input.events as string[]).includes(event)) : row.conversion_events;
      await client.query(`UPDATE ads.accounts SET conversions_enabled = $2, conversion_events = $3, conversions_updated_by_name = $4, conversions_updated_at = $5, updated_at = now() WHERE id = $1`, [
        row.id,
        enabled,
        events,
        company.userName.slice(0, 200),
        now,
      ]);
      // Turned off: events still waiting are not sent.
      if (!enabled) await client.query(`UPDATE ads.conversions SET status = 'skipped', reason = 'turned_off', next_attempt_at = NULL, updated_at = now() WHERE account_id = $1 AND status = 'pending'`, [row.id]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'ad_conversions', id: row.id, label: `${row.name} (${row.platform})` },
        before: { enabled: row.conversions_enabled, events: row.conversion_events.join(', ') },
        after: { enabled, events: events.join(', ') },
      });
    });
    if ((input.enabled as boolean | undefined) === true) this.collectedAt.delete(company.tenantId);
    return this.overview(company, now);
  }

  /** POST /v1/ads/accounts/:id/conversions/upload: collect and upload now (integrations:manage). */
  async uploadNow(company: CompanyContext, id: string, now = new Date()) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await this.accounts.row(client, company, id)) as AdAccountRow & { conversions_enabled: boolean };
      if (row.status !== 'connected') throw new ApiError(409, 'ads_account_not_connected');
      if (!row.conversions_enabled) throw new ApiError(409, 'ads_conversions_off');
    });
    await this.collect(company.tenantId, now);
    this.collectedAt.set(company.tenantId, now.getTime());
    const result = await this.upload(company.tenantId, id, 'manual', now);
    return { result, ...(await this.overview(company, now)) };
  }

  /** POST /v1/ads/conversions/:id/retry: a failed event is tried again with the next upload (integrations:manage). */
  async retry(company: CompanyContext, id: string, now = new Date()) {
    if (!isUuid(id)) throw ApiError.notFound();
    const accountId = await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ id: string; account_id: string; status: string; event: string; brand_id: string; name: string; platform: string }>(
        `SELECT v.id, v.account_id, v.status, v.event, a.brand_id, a.name, a.platform FROM ads.conversions v JOIN ads.accounts a ON a.id = v.account_id WHERE v.id = $1 FOR UPDATE OF v`,
        [id],
      )).rows[0];
      if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
      if (row.status !== 'failed') throw new ApiError(409, 'ads_conversion_not_failed');
      await client.query(`UPDATE ads.conversions SET status = 'pending', attempts = 0, next_attempt_at = $2, updated_at = now() WHERE id = $1`, [row.id, now]);
      await this.audit.record(client, { action: 'resubmit', record: { type: 'ad_conversions', id: row.account_id, label: `${row.name} (${row.platform})` }, after: { event: row.event, retried: 1 } });
      return row.account_id;
    });
    const result = await this.upload(company.tenantId, accountId, 'retry', now);
    return { result, ...(await this.overview(company, now)) };
  }
}
