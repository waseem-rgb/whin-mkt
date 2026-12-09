import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import type { Bill, CardSpend, CostCentreBudgetInput, Cursor, FinanceLink, Page, PurchaseOrder } from '../integrations/link-types.js';
import { AmountNotExact, normaliseAmount as exactAmount } from '../integrations/money.js';
import { quartersOf } from '../planning/plan-rules.js';
import { PlansService } from '../planning/plans.service.js';
import { costCentreCode } from './spend-rules.js';
import { SpendService } from './spend.service.js';
import { onlyActive } from '../platform/site-settings.js';

const background = process.env.NODE_ENV !== 'test' && !process.env.VITEST;
const NOBODY = '00000000-0000-0000-0000-000000000000';
export const REFRESH_EVERY_MS = 15 * 60_000;
/** CW1: at most this many passes per send (lines queued during a pass are sent by the next). */
const PUSH_PASSES = 5;

type Kind = 'purchase_order' | 'bill' | 'card_spend';
const KINDS: { kind: Kind; cursor: string; list: (link: FinanceLink, since: Cursor) => Promise<Page<PurchaseOrder | Bill | CardSpend>> }[] = [
  { kind: 'purchase_order', cursor: 'purchaseOrders', list: (link, since) => link.listPurchaseOrders(since, 200) },
  { kind: 'bill', cursor: 'bills', list: (link, since) => link.listBills(since, 200) },
  { kind: 'card_spend', cursor: 'cardSpend', list: (link, since) => link.listCardSpend(since, 200) },
];

/** A failure as a short code (shown with EN/AR/HI text on the page). Details go to the log only. */
function reasonOf(error: unknown): string {
  if (error instanceof AmountNotExact) return 'amount_not_exact';
  const reason = (error as { reason?: unknown })?.reason;
  if (typeof reason === 'string' && /^[a-z_]{1,64}$/.test(reason)) return reason;
  return 'not_reachable';
}

/**
 * M03-04: the WHIN-Finance mirror (purchase orders = committed; posted bills and card spend =
 * actual), pulled by cursor every 15 minutes and on demand; idempotent per document.
 * M03-03: approved budget lines sent to WHIN-Finance as cost centre budgets, one per line slot,
 * idempotent by the slot id (Finance's `reference`), with the Finance id kept per line.
 */
@Injectable()
export class FinanceSpendService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Spend');
  private readonly running = new Map<string, Promise<unknown>>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
    @Inject(SpendService) private readonly spend: SpendService,
    @Inject(PlansService) private readonly plans: PlansService,
  ) {}

  onModuleInit(): void {
    this.plans.onPlanApproved(async (client, planId) => void (await this.queueBudgets(client, planId, true)));
    if (!background) return;
    this.timer = setInterval(() => void this.tick().catch((error: Error) => this.logger.warn(`Spend refresh failed: ${error.message.split('\n')[0]}`)), REFRESH_EVERY_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await Promise.allSettled([...this.running.values()]);
  }

  /** The 15-minute run: every company that uses Finance spend or has budgets waiting. */
  async tick(): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NOBODY, (client) => client.query<{ id: string }>('SELECT spend.companies_to_refresh() AS id'))).rows);
    for (const { id } of rows) {
      await this.refresh(id).catch(() => undefined);
      await this.pushBudgets(id).catch(() => undefined);
    }
  }

  /** One at a time per company: a second call while one runs waits for it (no double pull). */
  private once<T>(key: string, work: () => Promise<T>): Promise<T> {
    const busy = this.running.get(key) as Promise<T> | undefined;
    if (busy) return busy;
    const run = work().finally(() => this.running.delete(key));
    this.running.set(key, run);
    return run;
  }

  // ------------------------------------------------------------ M03-04: the mirror

  /** "Refresh now" (budget:edit): needs a Connected link. */
  async refreshNow(company: CompanyContext) {
    const connected = await this.database.inTenant(company.tenantId, (client) => this.spend.financeConnected(client));
    if (!connected) throw new ApiError(409, 'spend_finance_not_connected');
    await this.refresh(company.tenantId, company.userId);
    return this.database.inTenant(company.tenantId, (client) => this.spend.sourceView(client, company));
  }

  /** Pulls changes since the stored cursors; returns how many documents were stored. Never throws for a Finance failure. */
  refresh(tenantId: string, userId: string | null = null): Promise<{ ok: boolean; stored: number; reason: string | null }> {
    return this.once(`refresh:${tenantId}`, async () => {
      const connected = await this.database.inTenant(tenantId, (client) => this.spend.financeConnected(client));
      if (!connected) return { ok: false, stored: 0, reason: 'not_connected' };
      const link = await this.integrations.finance(tenantId);
      let stored = 0;
      try {
        for (const { kind, cursor, list } of KINDS) {
          let since = (await this.database.inTenant(tenantId, (client) => this.spend.settings(client))).cursors[cursor] ?? null;
          for (let pages = 0; pages < 100; pages++) {
            const page = await list(link, since);
            // Every amount is checked before anything of the page is stored (exact to the paisa/fils).
            const items = page.items.map((item) => ({ item, total: exactAmount(item.total.amount, item.total.currency) }));
            await this.database.inTenant(tenantId, async (client) => {
              for (const { item, total } of items) await this.store(client, kind, item, total.amount, total.currency);
              await client.query(`UPDATE spend.settings SET cursors = cursors || jsonb_build_object($1::text, $2::text)`, [cursor, page.nextCursor]);
            });
            stored += items.length;
            since = page.nextCursor;
            if (!page.hasMore) break;
          }
        }
        await this.database.inTenant(tenantId, async (client) => {
          await client.query(`UPDATE spend.settings SET refreshed_at = now(), refresh_status = 'ok', refresh_reason = NULL`);
          if (userId) await this.audit.record(client, { action: 'sync', record: { type: 'finance_spend', id: tenantId, label: 'WHIN-Finance spend' }, after: { stored } });
        });
        return { ok: true, stored, reason: null };
      } catch (error) {
        const reason = reasonOf(error);
        this.logger.warn(`Finance spend refresh failed (${reason}): ${(error as Error).message?.split('\n')[0]}`);
        await this.database.inTenant(tenantId, (client) => client.query(`UPDATE spend.settings SET refresh_status = 'failed', refresh_reason = $1`, [reason]));
        return { ok: false, stored, reason };
      }
    });
  }

  private async store(client: pg.PoolClient, kind: Kind, item: PurchaseOrder | Bill | CardSpend, amount: string, currency: string) {
    const vendor = 'vendorName' in item ? item.vendorName : 'merchant' in item ? item.merchant : '';
    const purchaseOrderId = 'purchaseOrderId' in item ? item.purchaseOrderId : null;
    await client.query(
      `INSERT INTO spend.finance_items (kind, source_id, number, finance_status, item_date, amount, currency, vendor, cost_centre_code, marketing_reference, purchase_order_id, finance_updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (tenant_id, kind, source_id) DO UPDATE SET number = EXCLUDED.number, finance_status = EXCLUDED.finance_status, item_date = EXCLUDED.item_date,
         amount = EXCLUDED.amount, currency = EXCLUDED.currency, vendor = EXCLUDED.vendor, cost_centre_code = EXCLUDED.cost_centre_code,
         marketing_reference = EXCLUDED.marketing_reference, purchase_order_id = EXCLUDED.purchase_order_id, finance_updated_at = EXCLUDED.finance_updated_at, pulled_at = now()`,
      [kind, item.id, item.number ?? '', item.status, item.date, amount, currency, vendor.slice(0, 200), item.costCentreCode, item.marketingReference, purchaseOrderId, item.updatedAt ?? null],
    );
  }

  // ------------------------------------------------------------ M03-03: budgets to Finance

  /**
   * Marks a plan's lines in force to be sent to Finance (and slots no longer in the plan to be set
   * to zero). Inside the approval's transaction; nothing is sent while the link is not Connected.
   * The push follows after the commit.
   */
  async queueBudgets(client: pg.PoolClient, planId: string, afterCommit = false): Promise<number> {
    if (!(await this.spend.financeConnected(client))) return 0;
    const lines = (await this.spend.targets(client)).filter((line) => line.planId === planId);
    const { rows: known } = await client.query<{ slot_id: string }>('SELECT slot_id FROM spend.finance_budgets WHERE plan_id = $1', [planId]);
    const inForce = new Set(lines.map((line) => line.slotId));
    const queue = [...lines.map((line) => ({ slotId: line.slotId, amount: line.amount })), ...known.filter((row) => !inForce.has(row.slot_id)).map((row) => ({ slotId: row.slot_id, amount: '0' }))];
    for (const item of queue) {
      await client.query(
        `INSERT INTO spend.finance_budgets (plan_id, slot_id, cost_centre_code, amount, status) VALUES ($1, $2, $3, $4, 'pending')
         ON CONFLICT (tenant_id, slot_id) DO UPDATE SET amount = EXCLUDED.amount, status = 'pending', reason = NULL, updated_at = now()`,
        [planId, item.slotId, costCentreCode(planId, item.slotId), item.amount],
      );
    }
    if (afterCommit) {
      const { rows } = await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`);
      const tenantId = rows[0]!.id;
      if (background) setTimeout(() => void this.pushBudgets(tenantId).catch(() => undefined), 500).unref();
    }
    return queue.length;
  }

  /** "Sync to WHIN-Finance" / "Retry" on a plan (budget:edit): queue its lines again and send them now. */
  async syncPlan(company: CompanyContext, planId: string) {
    if (!isUuid(planId)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query('SELECT status FROM planning.plans WHERE id = $1', [planId]);
      if (!rows[0]) throw ApiError.notFound();
      if (rows[0].status !== 'approved' && rows[0].status !== 'closed') throw new ApiError(409, 'spend_plan_not_approved');
      if (!(await this.spend.financeConnected(client))) throw new ApiError(409, 'spend_finance_not_connected');
      await this.queueBudgets(client, planId);
    });
    await this.pushBudgets(company.tenantId, company.userId);
    return this.spend.totalsByLine(planId, company.tenantId);
  }

  /**
   * Sends every waiting line; each line's result is stored (Synced, or Failed with a reason).
   * CW1: a result is stored only if the line was not queued again while it was being sent
   * (`updated_at` as read); lines queued during a running send are picked up by further passes
   * (at most PUSH_PASSES), and a caller that meets a running send waits for it and then sends what
   * is still waiting.
   */
  async pushBudgets(tenantId: string, userId: string | null = null): Promise<{ synced: number; failed: number }> {
    const busy = this.running.get(`budgets:${tenantId}`);
    if (busy) await busy.catch(() => undefined);
    return this.once(`budgets:${tenantId}`, async () => {
      const total = { synced: 0, failed: 0 };
      for (let pass = 0; pass < PUSH_PASSES; pass++) {
        const result = await this.pushPass(tenantId, userId);
        total.synced += result.synced;
        total.failed += result.failed;
        if (!result.sent) break;
      }
      return { synced: total.synced, failed: total.failed };
    });
  }

  private async pushPass(tenantId: string, _userId: string | null): Promise<{ synced: number; failed: number; sent: number }> {
    {
      const pending = await this.database.inTenant(tenantId, async (client) => {
        if (!(await this.spend.financeConnected(client))) return [];
        const info = await this.spend.company(client);
        const { rows } = await client.query(
          `SELECT b.id, b.plan_id, b.slot_id, b.cost_centre_code, b.finance_id, b.amount::text, b.updated_at::text AS read_at, p.name AS plan_name, p.starts_on::text, p.ends_on::text,
                  (SELECT l.campaign_name || ' · ' || l.channel || '|' || l.period FROM planning.budget_lines l JOIN planning.plan_versions v ON v.id = l.version_id
                    WHERE l.slot_id = b.slot_id AND NOT l.removed AND v.status IN ('approved', 'superseded') ORDER BY v.number DESC LIMIT 1) AS line
             FROM spend.finance_budgets b JOIN planning.plans p ON p.id = b.plan_id WHERE b.status = 'pending' ORDER BY b.updated_at`,
        );
        return rows.map((row) => {
          const [label = '', period = ''] = String(row.line ?? '').split('|');
          const quarter = quartersOf({ startsOn: row.starts_on, endsOn: row.ends_on }, info.fiscalStart).find((q) => q.label === period);
          const input: CostCentreBudgetInput = {
            reference: row.slot_id,
            costCentreCode: row.cost_centre_code,
            name: `${row.plan_name} · ${label}`.slice(0, 200),
            periodStart: quarter?.startsOn ?? row.starts_on,
            periodEnd: quarter?.endsOn ?? row.ends_on,
            amount: exactAmount(row.amount, info.currency),
          };
          return { id: row.id as string, planId: row.plan_id as string, financeId: row.finance_id as string | null, readAt: row.read_at as string, input };
        });
      });
      if (!pending.length) return { synced: 0, failed: 0, sent: 0 };
      const link = await this.integrations.finance(tenantId);
      let synced = 0;
      let failed = 0;
      for (const item of pending) {
        try {
          const budget = item.financeId ? await link.updateCostCentreBudget(item.financeId, item.input) : await link.createCostCentreBudget(item.input);
          await this.database.inTenant(tenantId, (client) =>
            client.query(
              // Queued again meanwhile: keep it pending (sent by the next pass), only remember the Finance id.
              `UPDATE spend.finance_budgets SET finance_id = $2, attempts = attempts + 1,
                      status = CASE WHEN updated_at = $3::timestamptz THEN 'synced' ELSE status END, reason = CASE WHEN updated_at = $3::timestamptz THEN NULL ELSE reason END,
                      synced_at = CASE WHEN updated_at = $3::timestamptz THEN now() ELSE synced_at END, updated_at = CASE WHEN updated_at = $3::timestamptz THEN now() ELSE updated_at END
                WHERE id = $1`,
              [item.id, budget.id, item.readAt],
            ),
          );
          synced++;
        } catch (error) {
          const reason = reasonOf(error);
          this.logger.warn(`Finance budget push failed (${reason})`);
          await this.database.inTenant(tenantId, (client) =>
            client.query(`UPDATE spend.finance_budgets SET status = 'failed', reason = $2, attempts = attempts + 1, updated_at = now() WHERE id = $1 AND updated_at = $3::timestamptz`, [item.id, reason, item.readAt]),
          );
          failed++;
        }
      }
      await this.database.inTenant(tenantId, async (client) => {
        for (const planId of new Set(pending.map((item) => item.planId))) {
          await this.audit.record(client, {
            action: 'sync',
            record: { type: 'plan', id: planId, label: 'Budget to WHIN-Finance' },
            after: { lines: pending.filter((item) => item.planId === planId).length, synced, failed },
          });
        }
      });
      return { synced, failed, sent: pending.length };
    }
  }
}
