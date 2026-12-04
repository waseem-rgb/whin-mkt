// M13-01: the daily sync of ad accounts and the ad campaigns screen.
//  - Every day from 06:00 company time (the ads job), or on "Sync now", each connected account's
//    campaigns and their days are read from the platform (the first time 30 days, then the last
//    7 days again: platforms restate recent days, WD-171). Days are kept per ad campaign.
//  - An ad campaign's spend becomes a built-in spend entry (actual, channel ads, vendor "Google Ads"
//    / "Meta ads" / "LinkedIn ads") per day, of the WHIN campaign it is mapped to and that campaign's
//    budget line — so budgets, ROI and attribution (M03, M08-10, M10) count it with no change. An
//    unmapped ad campaign's spend is posted untagged. Only in the company's currency (no conversion).
//  - No double counting with spend typed or imported by hand (WD-172): when a hand-made "ads" entry
//    on the mapped campaign's budget line names this platform as vendor in a month, that month's days of
//    the platform's campaigns on that budget line are not posted (and are taken out if they were).
//  - A failed sync is kept with its code (shown per account) and tells the Inbox once; an ad
//    campaign whose report failed shows its own error; access that ended marks the account
//    "Needs reconnect".
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import type { Requester } from '../inbox/inbox-types.js';
import { AD_ACCOUNT_SELECT, ADS_ACCOUNT_ALERT, type AdAccountRow, AdsAccountsService, trimAmount } from './ads-accounts.service.js';
import { type AdPlatform, amountOf, localDayHour, monthOf, PLATFORM_RULES, SYNC_HOUR, syncWindow, vendorIsPlatform } from './ads-rules.js';

export type SyncTrigger = 'daily' | 'manual' | 'connect';
export type SyncResult = { status: 'ok' | 'failed' | 'skipped'; error: string | null; campaigns: number; days: number; spendPosted: number; notPosted: number; warnings: string[] };

type AdCampaignRow = { id: string; account_id: string; external_id: string; name: string; campaign_id: string | null };

const READABLE_ERROR: Record<string, string> = {
  token_expired: 'access ended',
  access_revoked: 'access was taken back',
  billing_issue: 'the ad account has a billing problem on the platform',
  rate_limited: 'the platform asked us to slow down',
  temporary: 'the platform did not answer',
};

@Injectable()
export class AdsSyncService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(AdsAccountsService) private readonly accounts: AdsAccountsService,
  ) {}

  private async companyInfo(client: pg.PoolClient): Promise<{ currency: string; timeZone: string }> {
    const row = (await client.query<{ currency: string; time_zone: string }>('SELECT currency, time_zone FROM tenant.companies')).rows[0]!;
    return { currency: row.currency.trim(), timeZone: row.time_zone };
  }

  /** The accounts whose daily sync is due (06:00 company time passed, not yet synced today). */
  async due(tenantId: string, now: Date): Promise<string[]> {
    return this.database.inTenant(tenantId, async (client) => {
      const info = await this.companyInfo(client);
      const local = localDayHour(now, info.timeZone);
      if (local.hour < SYNC_HOUR) return [];
      const { rows } = await client.query<{ id: string }>(`SELECT id FROM ads.accounts WHERE status = 'connected' AND (last_sync_day IS NULL OR last_sync_day < $1::date)`, [local.day]);
      return rows.map((row) => row.id);
    });
  }

  /** POST /v1/ads/accounts/:id/sync — "Sync now" (integrations:manage). */
  async syncNow(company: CompanyContext, id: string, now = new Date()) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.accounts.row(client, company, id);
      if (row.status !== 'connected') throw new ApiError(409, 'ads_account_not_connected');
    });
    await this.syncAccount(company.tenantId, id, 'manual', now);
    return this.accounts.get(company, id, now);
  }

  /** One account's sync (the ads job, "Sync now", right after connecting). */
  async syncAccount(tenantId: string, accountId: string, trigger: SyncTrigger, now = new Date()): Promise<SyncResult> {
    return this.database.inTenant(tenantId, async (client) => {
      const row = (await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [accountId])).rows[0];
      if (!row || row.status !== 'connected') return { status: 'skipped', error: null, campaigns: 0, days: 0, spendPosted: 0, notPosted: 0, warnings: [] } as SyncResult;
      const info = await this.companyInfo(client);
      const today = localDayHour(now, info.timeZone).day;
      const window = syncWindow(today, row.last_sync_day);
      const token = await this.accounts.usableToken(client, row, now);
      // M13-04: the mock keeps budgets in memory; tell it the ones WHIN-MKT set (after a restart).
      if (row.mode === 'mock') {
        const { rows: set } = await client.query<{ external_id: string; daily_budget: string }>(`SELECT external_id, daily_budget::text FROM ads.campaigns WHERE account_id = $1 AND budget_set_at IS NOT NULL AND daily_budget IS NOT NULL`, [row.id]);
        for (const one of set) this.accounts.providers[row.platform].rememberBudget(one.external_id, Math.round(Number(one.daily_budget) * 100));
      }
      const answer = token ? this.accounts.providers[row.platform].campaigns(token, { externalId: row.external_id, currency: row.currency.trim() }, window.from, window.to) : ({ ok: false, code: 'token_expired' } as const);
      if (!answer.ok) {
        if ((answer.code === 'token_expired' || answer.code === 'access_revoked') && row.status === 'connected') await this.accounts.markNeedsReconnect(client, row, answer.code);
        await client.query(`UPDATE ads.accounts SET sync_status = 'failed', sync_error = $2, last_sync_at = $3, last_sync_day = $4::date, updated_at = now() WHERE id = $1`, [row.id, answer.code, now, today]);
        await this.run(client, row.id, trigger, now, { status: 'failed', error: answer.code, campaigns: 0, days: 0, spendPosted: 0, notPosted: 0, warnings: [] }, window);
        if (row.status === 'connected' && !row.error_request_id) {
          const requestId = await this.inbox.raise(client, {
            type: ADS_ACCOUNT_ALERT,
            title: `${row.name} (${row.platform}): sync failed`.slice(0, 200),
            record: { type: 'ad_account', id: row.id, label: row.name },
            requestedBy: this.accounts.requester(row),
            after: { account: `${row.name} ${row.external_id}`, platform: row.platform, brand: row.brand_name, problem: answer.code },
            reasons: [{ code: 'ads_sync_failed', params: { account: row.name.slice(0, 120), platform: row.platform, problem: READABLE_ERROR[answer.code] ?? answer.code } }],
            risk: 'low',
          });
          await client.query('UPDATE ads.accounts SET error_request_id = $2 WHERE id = $1', [row.id, requestId]);
        }
        await this.audit.record(client, { action: 'sync', actor: SYSTEM, record: { type: 'ad_account', id: row.id, label: `${row.name} (${row.platform})` }, after: { trigger, status: 'failed', error: answer.code } });
        return { status: 'failed', error: answer.code, campaigns: 0, days: 0, spendPosted: 0, notPosted: 0, warnings: [] } as SyncResult;
      }
      let days = 0;
      const touched: AdCampaignRow[] = [];
      for (const campaign of answer.campaigns) {
        const saved = (
          await client.query<AdCampaignRow>(
            `INSERT INTO ads.campaigns (account_id, external_id, name, objective, platform_status, result_type, sync_error, last_synced_at, daily_budget)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::numeric)
             ON CONFLICT (account_id, external_id) DO UPDATE SET name = EXCLUDED.name, objective = EXCLUDED.objective, platform_status = EXCLUDED.platform_status,
               result_type = EXCLUDED.result_type, sync_error = EXCLUDED.sync_error, last_synced_at = EXCLUDED.last_synced_at, daily_budget = EXCLUDED.daily_budget
             RETURNING id, account_id, external_id, name, campaign_id`,
            [row.id, campaign.externalId.slice(0, 100), campaign.name.slice(0, 200), campaign.objective.slice(0, 60), campaign.status, campaign.resultType, campaign.error, now, amountOf(campaign.dailyBudgetMinor)],
          )
        ).rows[0]!;
        touched.push(saved);
        for (const day of campaign.days) {
          await client.query(
            `INSERT INTO ads.campaign_days (ad_campaign_id, day, spend, currency, impressions, clicks, results, synced_at) VALUES ($1, $2, $3::numeric, $4, $5, $6, $7, $8)
             ON CONFLICT (ad_campaign_id, day) DO UPDATE SET spend = EXCLUDED.spend, currency = EXCLUDED.currency, impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks, results = EXCLUDED.results, synced_at = EXCLUDED.synced_at`,
            [saved.id, day.day, amountOf(day.spendMinor), row.currency.trim(), day.impressions, day.clicks, day.results, now],
          );
          days += 1;
        }
      }
      const posted = { spendPosted: 0, notPosted: 0 };
      const warnings = new Set<string>();
      if (row.currency.trim() !== info.currency) warnings.add('currency_differs');
      else
        for (const campaign of touched) {
          const result = await this.postSpend(client, row.platform, campaign, info.currency, window.from);
          posted.spendPosted += result.posted;
          posted.notPosted += result.notPosted;
        }
      if (posted.notPosted > 0) warnings.add('entered_by_hand');
      if (answer.campaigns.some((campaign) => campaign.error)) warnings.add('campaign_errors');
      if (touched.some((campaign) => !campaign.campaign_id)) warnings.add('unmapped_campaigns');
      const result: SyncResult = { status: 'ok', error: null, campaigns: answer.campaigns.length, days, ...posted, warnings: [...warnings] };
      await client.query(`UPDATE ads.accounts SET sync_status = 'ok', sync_error = NULL, sync_warnings = $2, last_sync_at = $3, last_sync_day = $4::date, updated_at = now() WHERE id = $1`, [row.id, result.warnings, now, today]);
      if (row.error_request_id) {
        await this.inbox.withdrawByModule(client, row.error_request_id, this.accounts.requester(row), 'Sync works again');
        await client.query('UPDATE ads.accounts SET error_request_id = NULL WHERE id = $1', [row.id]);
      }
      await this.run(client, row.id, trigger, now, result, window);
      await this.audit.record(client, {
        action: 'sync',
        actor: SYSTEM,
        record: { type: 'ad_account', id: row.id, label: `${row.name} (${row.platform})` },
        after: { trigger, status: 'ok', from: window.from, to: window.to, campaigns: result.campaigns, days, spendDaysPosted: posted.spendPosted, spendDaysNotPosted: posted.notPosted, warnings: result.warnings.join(' ') },
      });
      return result;
    });
  }

  private async run(client: pg.PoolClient, accountId: string, trigger: SyncTrigger, now: Date, result: SyncResult, window: { from: string; to: string }) {
    await client.query(
      `INSERT INTO ads.sync_runs (account_id, trigger, started_at, finished_at, status, error, from_day, to_day, campaigns, days, spend_posted, not_posted, warnings)
       VALUES ($1, $2, $3, now(), $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [accountId, trigger, now, result.status === 'skipped' ? 'ok' : result.status, result.error, window.from, window.to, result.campaigns, result.days, result.spendPosted, result.notPosted, result.warnings],
    );
    // Keep the 60 latest runs of an account.
    await client.query(`DELETE FROM ads.sync_runs WHERE account_id = $1 AND id NOT IN (SELECT id FROM ads.sync_runs WHERE account_id = $1 ORDER BY started_at DESC LIMIT 60)`, [accountId]);
  }

  /**
   * Brings an ad campaign's synced spend entries in step with its days from `from` on (all days when
   * null): one actual entry per day with spend, of the mapped WHIN campaign and its budget line.
   * Days of a month in which spend of this platform was entered by hand on the same budget line
   * (or, unmapped, untagged) are left out (WD-172). Returns how many days are posted and how many are left out.
   */
  async postSpend(client: pg.PoolClient, platform: AdPlatform, campaign: AdCampaignRow, currency: string, from: string | null): Promise<{ posted: number; notPosted: number; amount: string }> {
    const target = campaign.campaign_id
      ? (await client.query<{ id: string; plan_id: string | null; slot_id: string | null; name: string }>('SELECT id, plan_id, slot_id, name FROM campaigns.campaigns WHERE id = $1', [campaign.campaign_id])).rows[0] ?? null
      : null;
    // The budget line the synced days go to (the mapped WHIN campaign's line; none when unmapped).
    const line = target?.plan_id && target.slot_id ? { planId: target.plan_id, slotId: target.slot_id } : null;
    // Hand-made spend is tagged to budget lines (not campaigns): the same line, or both untagged.
    const handMade = await client.query<{ vendor: string; month: string }>(
      `SELECT DISTINCT vendor, to_char(entry_date, 'YYYY-MM') AS month FROM spend.entries
        WHERE NOT removed AND status = 'actual' AND channel = 'ads' AND ads_campaign_id IS NULL AND broadcast_id IS NULL
          AND plan_id IS NOT DISTINCT FROM $1 AND slot_id IS NOT DISTINCT FROM $2`,
      [line?.planId ?? null, line?.slotId ?? null],
    );
    const covered = new Set(handMade.rows.filter((entry) => vendorIsPlatform(entry.vendor, platform)).map((entry) => entry.month));
    const { rows: days } = await client.query<{ day: string; spend: string; currency: string; entry_id: string | null; amount: string | null; removed: boolean | null; plan_id: string | null; slot_id: string | null; entry_campaign: string | null }>(
      `SELECT d.day::text, d.spend::text, d.currency::text, e.id AS entry_id, e.amount::text, e.removed, e.plan_id, e.slot_id, e.campaign_id AS entry_campaign
         FROM ads.campaign_days d LEFT JOIN spend.entries e ON e.ads_campaign_id = d.ad_campaign_id AND e.ads_day = d.day
        WHERE d.ad_campaign_id = $1 AND ($2::date IS NULL OR d.day >= $2::date) ORDER BY d.day`,
      // Whole months, so a month entered by hand is left out (or put back) for every one of its days.
      [campaign.id, from === null ? null : `${monthOf(from)}-01`],
    );
    const vendor = PLATFORM_RULES[platform].vendor;
    const description = `${vendor} · ${campaign.name}`.slice(0, 500);
    let posted = 0;
    let notPosted = 0;
    let total = 0;
    for (const day of days) {
      const want = Number(day.spend) > 0 && day.currency.trim() === currency && !covered.has(monthOf(day.day));
      if (Number(day.spend) > 0 && covered.has(monthOf(day.day))) notPosted += 1;
      // Mapped: the WHIN campaign's line. Unmapped: a line a person tagged it to stays; the line it
      // had from an earlier mapping (the entry still names that campaign) goes with the mapping.
      const fromMapping = day.entry_campaign !== null;
      const planId = target ? (line?.planId ?? null) : fromMapping ? null : (day.plan_id ?? null);
      const slotId = target ? (line?.slotId ?? null) : fromMapping ? null : (day.slot_id ?? null);
      if (!day.entry_id) {
        if (!want) continue;
        await client.query(
          `INSERT INTO spend.entries (entry_date, amount, currency, vendor, description, channel, plan_id, slot_id, status, campaign_id, ads_campaign_id, ads_day, created_by_name)
           VALUES ($1, $2::numeric, $3, $4, $5, 'ads', $6, $7, 'actual', $8, $9, $1, 'WHIN-MKT (ads sync)')`,
          [day.day, day.spend, currency, vendor, description, planId, slotId, campaign.campaign_id, campaign.id],
        );
        posted += 1;
        total += Number(day.spend);
        continue;
      }
      if (!want) {
        // Left out (but kept on the mapping's campaign and line, so it comes back in the right place).
        if (!day.removed || day.entry_campaign !== campaign.campaign_id || day.plan_id !== planId || day.slot_id !== slotId)
          await client.query('UPDATE spend.entries SET removed = true, campaign_id = $2, plan_id = $3, slot_id = $4, updated_at = now() WHERE id = $1', [day.entry_id, campaign.campaign_id, planId, slotId]);
        continue;
      }
      const same = !day.removed && day.amount !== null && Number(day.amount) === Number(day.spend) && day.entry_campaign === campaign.campaign_id && day.plan_id === planId && day.slot_id === slotId;
      if (!same)
        await client.query(`UPDATE spend.entries SET amount = $2::numeric, removed = false, campaign_id = $3, plan_id = $4, slot_id = $5, description = $6, updated_at = now() WHERE id = $1`, [
          day.entry_id,
          day.spend,
          campaign.campaign_id,
          planId,
          slotId,
          description,
        ]);
      posted += 1;
      total += Number(day.spend);
    }
    return { posted, notPosted, amount: total.toFixed(2) };
  }

  // ------------------------------------------------------------ the campaigns screen and mapping

  /**
   * GET /v1/ads/campaigns?brandId=&accountId=&from=&to=: ad campaigns of the visible accounts with
   * their totals in the range (company days; default the last 30). Money only with budget:view.
   */
  async list(company: CompanyContext, query: Record<string, unknown>, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.companyInfo(client);
      const today = localDayHour(now, info.timeZone).day;
      const day = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null);
      const to = day(query.to) ?? today;
      const from = day(query.from) ?? new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
      if (from > to) throw ApiError.invalidFields([{ field: 'from', code: 'field_invalid' }]);
      const brandId = isUuid(query.brandId) ? query.brandId : null;
      const accountId = isUuid(query.accountId) ? query.accountId : null;
      const { rows } = await client.query<{
        id: string;
        account_id: string;
        account_name: string;
        platform: AdPlatform;
        brand_id: string;
        brand_name: string;
        currency: string;
        external_id: string;
        name: string;
        objective: string;
        platform_status: string;
        result_type: string;
        campaign_id: string | null;
        campaign_name: string | null;
        sync_error: string | null;
        last_synced_at: Date | null;
        daily_budget: string | null;
        spend: string | null;
        impressions: number;
        clicks: number;
        results: number;
        account_status: string;
      }>(
        `SELECT c.id, c.account_id, a.name AS account_name, a.platform, a.brand_id, b.name AS brand_name, a.currency::text AS currency, a.status AS account_status, c.external_id, c.name, c.objective,
                c.platform_status, c.result_type, c.campaign_id, w.name AS campaign_name, c.sync_error, c.last_synced_at, c.daily_budget::text AS daily_budget,
                sum(d.spend)::text AS spend, coalesce(sum(d.impressions), 0)::int AS impressions, coalesce(sum(d.clicks), 0)::int AS clicks, coalesce(sum(d.results), 0)::int AS results
           FROM ads.campaigns c JOIN ads.accounts a ON a.id = c.account_id JOIN tenant.brands b ON b.id = a.brand_id
           LEFT JOIN campaigns.campaigns w ON w.id = c.campaign_id
           LEFT JOIN ads.campaign_days d ON d.ad_campaign_id = c.id AND d.day BETWEEN $1::date AND $2::date
          WHERE ($3::uuid IS NULL OR a.brand_id = $3) AND ($4::uuid IS NULL OR a.id = $4)
          GROUP BY c.id, a.id, b.name, w.name
          ORDER BY b.name, a.platform, a.name, c.name`,
        [from, to, brandId, accountId],
      );
      const money = can(company, 'budget:view');
      const visible = rows.filter((row) => mayUseBrand(company, row.brand_id));
      const canMap = can(company, 'campaigns:edit');
      const brands = [...new Set(visible.map((row) => row.brand_id))];
      const { rows: options } = canMap
        ? await client.query<{ id: string; name: string; brand_id: string | null; status: string }>(
            `SELECT id, name, brand_id, status FROM campaigns.campaigns WHERE status NOT IN ('archived') AND (brand_id IS NULL OR brand_id = ANY($1::uuid[])) ORDER BY name`,
            [brands],
          )
        : { rows: [] };
      return {
        from,
        to,
        canMap,
        canSeeSpend: money,
        items: visible.map((row) => {
          const spend = row.spend === null ? '0' : trimAmount(row.spend);
          return {
            id: row.id,
            account: { id: row.account_id, name: row.account_name, platform: row.platform, status: row.account_status },
            brand: { id: row.brand_id, name: row.brand_name },
            externalId: row.external_id,
            name: row.name,
            objective: row.objective,
            platformStatus: row.platform_status,
            resultType: row.result_type,
            campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
            error: row.sync_error,
            lastSyncedAt: row.last_synced_at?.toISOString() ?? null,
            currency: row.currency.trim(),
            spend: money ? spend : null,
            // M13-04: the platform's daily budget (money: budget:view).
            dailyBudget: money && row.daily_budget !== null ? trimAmount(row.daily_budget) : null,
            impressions: row.impressions,
            clicks: row.clicks,
            results: row.results,
            costPerResult: money && row.results > 0 ? (Number(spend) / row.results).toFixed(2) : null,
            // The WHIN campaigns it may be mapped to: of the same brand or of every brand.
            options: canMap ? options.filter((option) => option.brand_id === null || option.brand_id === row.brand_id).map((option) => ({ id: option.id, name: option.name })) : [],
          };
        }),
      };
    });
  }

  /** GET /v1/ads/campaigns/:id: one ad campaign's days in the last 30 (or ?from=&to=). */
  async get(company: CompanyContext, id: string, query: Record<string, unknown>, now = new Date()) {
    if (!isUuid(id)) throw ApiError.notFound();
    const list = await this.list(company, query, now);
    const item = list.items.find((one) => one.id === id);
    if (!item) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ day: string; spend: string; impressions: number; clicks: number; results: number }>(
        `SELECT day::text, spend::text, impressions, clicks, results FROM ads.campaign_days WHERE ad_campaign_id = $1 AND day BETWEEN $2::date AND $3::date ORDER BY day`,
        [id, list.from, list.to],
      );
      return { ...item, from: list.from, to: list.to, canMap: list.canMap, days: rows.map((row) => ({ day: row.day, spend: list.canSeeSpend ? trimAmount(row.spend) : null, impressions: row.impressions, clicks: row.clicks, results: row.results })) };
    });
  }

  /** PUT /v1/ads/campaigns/:id/mapping { campaignId | null } (campaigns:edit): its spend moves with it. */
  async map(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['campaignId']);
    if (input.campaignId !== null && !isUuid(input.campaignId)) throw ApiError.invalidFields([{ field: 'campaignId', code: 'invalid_choice' }]);
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (
        await client.query<AdCampaignRow & { brand_id: string; platform: AdPlatform; account_name: string; account_currency: string; old_name: string | null }>(
          `SELECT c.id, c.account_id, c.external_id, c.name, c.campaign_id, a.brand_id, a.platform, a.name AS account_name, a.currency::text AS account_currency, w.name AS old_name
             FROM ads.campaigns c JOIN ads.accounts a ON a.id = c.account_id LEFT JOIN campaigns.campaigns w ON w.id = c.campaign_id WHERE c.id = $1 FOR UPDATE OF c`,
          [id],
        )
      ).rows[0];
      if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
      let target: { id: string; name: string } | null = null;
      if (input.campaignId !== null) {
        const found = (await client.query<{ id: string; name: string; brand_id: string | null; status: string }>('SELECT id, name, brand_id, status FROM campaigns.campaigns WHERE id = $1', [input.campaignId])).rows[0];
        if (!found || found.status === 'archived' || (found.brand_id !== null && found.brand_id !== row.brand_id)) throw ApiError.invalidFields([{ field: 'campaignId', code: 'ads_campaign_other_brand' }]);
        // Agency: a campaign for every brand is not theirs to charge (as WD-146).
        if (found.brand_id === null && company.brandIds !== null) throw ApiError.invalidFields([{ field: 'campaignId', code: 'ads_campaign_other_brand' }]);
        target = { id: found.id, name: found.name };
      }
      if ((target?.id ?? null) === row.campaign_id) return;
      await client.query('UPDATE ads.campaigns SET campaign_id = $2, mapped_by = $3, mapped_by_name = $4, mapped_at = now() WHERE id = $1', [row.id, target?.id ?? null, company.userId, company.userName.slice(0, 200)]);
      const info = await this.companyInfo(client);
      const spend = row.account_currency.trim() === info.currency ? await this.postSpend(client, row.platform, { ...row, campaign_id: target?.id ?? null }, info.currency, null) : null;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'ad_campaign', id: row.id, label: `${row.name} (${row.account_name})` },
        before: { campaign: row.old_name },
        after: { campaign: target?.name ?? null, spendDaysMoved: spend?.posted ?? 0 },
      });
    });
    return this.get(company, id, {});
  }

  /** The person to show as the requester of the sync's alerts. */
  requester(row: AdAccountRow): Requester {
    return this.accounts.requester(row);
  }
}
