// M29-02 the Optimisation agent (WD-425): on its schedule (per company, when switched on) and on
// "Run now", it finds — from the company's own figures — practice ad campaigns that lose money
// (pause), one budget shift from the weakest to the strongest practice ad campaign within the
// pacing limits and spend caps (the total stays the same), and draft or scheduled emails whose
// subject looks like a past low-open subject (a rewritten subject as a new Draft version). It acts
// only through tools, each checked by the policy (pause, budget change and content change ask by
// default) and undoable; it has no send tool, so every send still goes through the Compliance guard
// and the Send Governor. Practice (mock) ad accounts only.
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AdsPacingService } from '../ads/ads-pacing.service.js';
import { AGENTS } from '../ai/agents.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { AuditService } from '../audit/audit.service.js';
import { TemplatesService } from '../content/templates.service.js';
import { isUuid } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { type Candidate, AgentLoopService } from './loop.service.js';
import { type AdFigures, budgetShift, losers, type PastSubject, type PlannedEmail, weakSubjects } from './optimiser-rules.js';

const money = (cents: number) => `${Math.trunc(cents / 100)}.${String(Math.abs(cents % 100)).padStart(2, '0')}`;
const centsOf = (amount: string) => Math.round(Number(amount) * 100);
/** A shift amount in cents (0 when it is not a plain positive amount). */
const shiftCents = (amount: unknown) => (typeof amount === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(amount) ? centsOf(amount) : 0);

type PracticeCampaign = AdFigures & { status: string; accountId: string; brandId: string; currency: string };

@Injectable()
export class OptimiserAgentService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(AgentLoopService) private readonly loop: AgentLoopService,
    @Inject(AdsPacingService) private readonly pacing: AdsPacingService,
    @Inject(TemplatesService) private readonly templates: TemplatesService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.registry.register<{ adCampaignId: string }>({
      name: 'ads.pausePractice',
      description: 'Pause a practice ad campaign that loses money (practice ad accounts only; nothing reaches a real platform).',
      agentScope: ['optimiser'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'pause',
      inputSchema: { type: 'object', properties: { adCampaignId: { type: 'string', maxLength: 36 } }, required: ['adCampaignId'], additionalProperties: false },
      preview: (input) => ({ wouldPause: input.adCampaignId }),
      handler: async ({ company, runId }, input) =>
        this.database.inTenant(company.tenantId, async (client) => {
          const campaign = await this.practice(client, company, input.adCampaignId);
          if (campaign.status !== 'active') throw new ApiError(409, 'ads_not_active');
          await client.query(`UPDATE ads.campaigns SET platform_status = 'paused', agent_paused_at = now(), agent_paused_from = $2, agent_paused_run = $3 WHERE id = $1`, [campaign.id, campaign.status, runId]);
          await this.audit.record(client, { action: 'update', record: { type: 'ad_campaign', id: campaign.id, label: campaign.name }, before: { status: campaign.status }, after: { status: 'paused', by: 'optimiser', practice: true } });
          return { id: campaign.id, name: campaign.name, status: 'paused' };
        }),
      undoData: (input) => ({ id: input.adCampaignId }),
      undo: async ({ company, client }, data) => {
        const id = (data as { id: string }).id;
        const row = (await client!.query<{ name: string; agent_paused_from: string | null; platform_status: string }>(`SELECT name, agent_paused_from, platform_status FROM ads.campaigns WHERE id = $1 FOR UPDATE`, [id])).rows[0];
        if (!row || row.platform_status !== 'paused' || !row.agent_paused_from) throw new ApiError(409, 'agent_undo_changed');
        await client!.query(`UPDATE ads.campaigns SET platform_status = $2, agent_paused_at = NULL, agent_paused_from = NULL, agent_paused_run = NULL WHERE id = $1`, [id, row.agent_paused_from]);
        await this.audit.record(client!, { action: 'update', record: { type: 'ad_campaign', id, label: row.name }, before: { status: 'paused' }, after: { status: row.agent_paused_from, undo: true } });
        void company;
        return { id, status: row.agent_paused_from };
      },
    });

    this.registry.register<{ fromId: string; toId: string; amount: string }>({
      name: 'ads.shiftBudget',
      description: 'Move daily budget from one practice ad campaign to another (the total stays the same), within the pacing limits and spend caps.',
      agentScope: ['optimiser'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'budget_change',
      inputSchema: {
        type: 'object',
        properties: { fromId: { type: 'string', maxLength: 36 }, toId: { type: 'string', maxLength: 36 }, amount: { type: 'string', maxLength: 16 } },
        required: ['fromId', 'toId', 'amount'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldMove: input.amount, from: input.fromId, to: input.toId }),
      // M29 fix (WD-430): the amount moved is what the shift spends (the raise), so the
      // budget_change spend line, the approval limits and the agent's daily spend cap apply.
      usage: (input) => ({ spend: shiftCents(input.amount) > 0 ? money(shiftCents(input.amount)) : '0.00' }),
      handler: async ({ company, runId }, input) => {
        // WD-430: changing budgets needs budget:edit of the person the agent works for (as pacing).
        if (!can(company, 'budget:edit')) throw ApiError.forbidden();
        const amount = shiftCents(input.amount);
        if (amount <= 0 || input.fromId === input.toId) throw new ApiError(400, 'ads_shift_invalid');
        const [from, to] = await this.database.inTenant(company.tenantId, async (client) => [await this.practice(client, company, input.fromId), await this.practice(client, company, input.toId)]);
        if (from.status !== 'active' || to.status !== 'active' || from.dailyCents === null || to.dailyCents === null || from.currency !== to.currency || from.dailyCents - amount < 100) throw new ApiError(409, 'ads_shift_invalid');
        // An agent change (pacing on "Act", its per-change percent and daily number of changes);
        // both sides are checked before either is applied.
        const [lowered, raised] = await this.pacing.applyChanges(
          company,
          [
            { adCampaignId: from.id, afterCents: from.dailyCents - amount },
            { adCampaignId: to.id, afterCents: to.dailyCents + amount },
          ],
          { by: 'agent', agentName: AGENTS.optimiser.name, runId },
        );
        return { from: { id: from.id, changeId: lowered!.id, before: lowered!.before, after: lowered!.after }, to: { id: to.id, changeId: raised!.id, before: raised!.before, after: raised!.after }, moved: money(amount) };
      },
      undoData: (_input, output) => output,
      undo: async ({ company, client }, data) => {
        if (!can(company, 'budget:edit')) throw ApiError.forbidden();
        const shift = data as { from: { id: string; changeId: string; before: string; after: string }; to: { id: string; changeId: string; before: string; after: string } };
        const read = async (tx: pg.PoolClient) => {
          const rows = (await tx.query<{ id: string; daily_budget: string }>(`SELECT id, daily_budget::text FROM ads.campaigns WHERE id = ANY($1::uuid[])`, [[shift.from.id, shift.to.id]])).rows;
          return new Map(rows.map((row) => [row.id, centsOf(row.daily_budget)]));
        };
        const now = client ? await read(client) : await this.database.inTenant(company.tenantId, read);
        if (now.get(shift.from.id) !== centsOf(shift.from.after) || now.get(shift.to.id) !== centsOf(shift.to.after)) throw new ApiError(409, 'agent_undo_changed');
        // Both put back or neither: lowered "to" first, then "from" raised, each checked before either applies.
        await this.pacing.applyChanges(
          company,
          [
            { adCampaignId: shift.to.id, afterCents: centsOf(shift.to.before), undoOf: shift.to.changeId },
            { adCampaignId: shift.from.id, afterCents: centsOf(shift.from.before), undoOf: shift.from.changeId },
          ],
          { by: 'person' },
          client,
        );
        return { restored: true };
      },
    });

    this.registry.register<{ templateId: string; subject: string; reason?: string }>({
      name: 'content.rewriteSubject',
      description: 'Save a rewritten email subject as a new Draft version of the template (the approved version stays in use until a person approves the new one).',
      agentScope: ['optimiser'],
      permission: 'content:edit',
      kind: 'write',
      actionType: 'content_change',
      inputSchema: { type: 'object', properties: { templateId: { type: 'string', maxLength: 36 }, subject: { type: 'string', maxLength: 150 } }, required: ['templateId', 'subject'], additionalProperties: false },
      preview: (input) => ({ wouldRewriteSubjectTo: input.subject }),
      handler: async ({ company }, input) => {
        const before = await this.latestBody(company, input.templateId);
        await this.templates.save(company, input.templateId, { body: { ...before.body, subject: input.subject }, note: 'Subject rewritten by the Optimisation agent' });
        return { templateId: input.templateId, before: String(before.body.subject ?? ''), after: input.subject, link: `/content/templates/${input.templateId}` };
      },
      undoData: (_input, output) => output,
      undo: async ({ company }, data) => {
        const change = data as { templateId: string; before: string; after: string };
        const latest = await this.latestBody(company, change.templateId);
        if (latest.body.subject !== change.after) throw new ApiError(409, 'agent_undo_changed');
        await this.templates.save(company, change.templateId, { body: { ...latest.body, subject: change.before }, note: 'Subject put back (undo)' });
        return { templateId: change.templateId, subject: change.before };
      },
    });

    this.loop.register({
      agent: 'optimiser',
      max: 7,
      schedulable: true,
      fields: [],
      params: () => ({}),
      goal: () => 'Pause losing practice ads, move budget to what works, rewrite weak subject lines',
      candidates: async (company) => this.candidates(company),
      instructions: 'Pause clear losers first, then move budget, then rewrite subjects. Skip a step only when the figures given do not support it.',
    });
  }

  /** The candidate actions from the company's figures. */
  async candidates(company: CompanyContext): Promise<Candidate[]> {
    const { campaigns, maxRaise, planned, past } = await this.database.inTenant(company.tenantId, async (client) => ({
      campaigns: await this.practiceCampaigns(client, company),
      maxRaise: (await this.pacing.settings(client)).maxChangePercent,
      planned: await this.plannedEmails(client, company),
      past: await this.pastSubjects(client),
    }));
    const out: Candidate[] = [];
    const active = campaigns.filter((campaign) => campaign.status === 'active');
    const paused = new Set<string>();
    for (const loser of losers(active)) {
      const currency = active.find((campaign) => campaign.id === loser.id)!.currency;
      paused.add(loser.id);
      out.push({
        key: `pause-${loser.id}`,
        tool: 'ads.pausePractice',
        input: { adCampaignId: loser.id },
        title: `Pause ${loser.name}`,
        reason:
          loser.why === 'no_results'
            ? `${loser.name} spent ${money(loser.spend7Cents)} ${currency} in the last 7 days with no result.`
            : `${loser.name} costs ${money(loser.costPerResultCents!)} ${currency} a result, over twice the usual ${money(loser.medianCents!)}.`,
      });
    }
    const shift = budgetShift(
      active.filter((campaign) => !paused.has(campaign.id)),
      maxRaise,
    );
    // WD-430: a budget shift only for a person who may change budgets (budget:edit).
    if (shift && can(company, 'budget:edit')) {
      const currency = campaigns.find((campaign) => campaign.id === shift.from.id)!.currency;
      out.push({
        key: 'shift',
        tool: 'ads.shiftBudget',
        input: { fromId: shift.from.id, toId: shift.to.id, amount: money(shift.amountCents) },
        title: `Move ${money(shift.amountCents)} a day from ${shift.from.name} to ${shift.to.name}`,
        reason: `${shift.to.name} gets results for ${money(shift.toCpr)} ${currency} each, ${shift.from.name} for ${money(shift.fromCpr)}; the total daily budget stays the same.`,
      });
    }
    for (const weak of weakSubjects(planned, past)) {
      out.push({
        key: `subject-${weak.templateId}`,
        tool: 'content.rewriteSubject',
        input: { templateId: weak.templateId, subject: weak.rewrite },
        title: `Rewrite the subject of ${weak.name}`,
        reason: `"${weak.subject}" looks like "${weak.like}", which only ${Math.round(weak.likeOpenRate * 100)}% opened.`,
      });
    }
    return out;
  }

  private async practiceCampaigns(client: pg.PoolClient, company: CompanyContext): Promise<PracticeCampaign[]> {
    const { rows } = await client.query<{ id: string; name: string; platform_status: string; daily_budget: string | null; account_id: string; brand_id: string; currency: string; spend7: string; results7: number; raisable: boolean }>(
      `SELECT c.id, c.name, c.platform_status, c.daily_budget::text, (w.id IS NOT NULL AND w.budget IS NOT NULL AND w.ends_on IS NOT NULL) AS raisable, a.id AS account_id, a.brand_id, a.currency::text AS currency,
              coalesce((SELECT sum(d.spend) FROM ads.campaign_days d WHERE d.ad_campaign_id = c.id AND d.day >= (now() AT TIME ZONE (SELECT time_zone FROM tenant.companies))::date - 7), 0)::text AS spend7,
              coalesce((SELECT sum(d.results) FROM ads.campaign_days d WHERE d.ad_campaign_id = c.id AND d.day >= (now() AT TIME ZONE (SELECT time_zone FROM tenant.companies))::date - 7), 0)::int AS results7
         FROM ads.campaigns c JOIN ads.accounts a ON a.id = c.account_id LEFT JOIN campaigns.campaigns w ON w.id = c.campaign_id AND w.status <> 'archived'
        WHERE a.mode = 'mock' AND a.status = 'connected' AND c.platform_status <> 'removed'
        ORDER BY c.name`,
    );
    return rows
      .filter((row) => mayUseBrand(company, row.brand_id))
      .map((row) => ({ id: row.id, name: row.name, status: row.platform_status, dailyCents: row.daily_budget === null ? null : centsOf(row.daily_budget), spend7Cents: centsOf(row.spend7), results7: row.results7, raisable: row.raisable, accountId: row.account_id, brandId: row.brand_id, currency: row.currency.trim() }));
  }

  private async practice(client: pg.PoolClient, company: CompanyContext, id: string): Promise<PracticeCampaign> {
    if (!isUuid(id)) throw ApiError.notFound();
    const found = (await this.practiceCampaigns(client, company)).find((campaign) => campaign.id === id);
    if (!found) {
      const exists = (await client.query(`SELECT 1 FROM ads.campaigns WHERE id = $1`, [id])).rowCount;
      throw exists ? new ApiError(409, 'ads_not_practice') : ApiError.notFound();
    }
    return found;
  }

  /** Draft or scheduled email sends and their template's newest subject. */
  private async plannedEmails(client: pg.PoolClient, company: CompanyContext): Promise<PlannedEmail[]> {
    const { rows } = await client.query<{ id: string; template_id: string; name: string; subject: string; status: string; brand_id: string }>(
      `SELECT s.id, s.template_id, i.name, coalesce(v.body->>'subject', '') AS subject, s.status, i.brand_id
         FROM email.sends s JOIN content.items i ON i.id = s.template_id
         JOIN LATERAL (SELECT body, status FROM content.item_versions WHERE item_id = i.id ORDER BY version DESC LIMIT 1) v ON true
        WHERE s.status IN ('draft', 'scheduled') AND i.archived_at IS NULL AND v.status <> 'awaiting_approval'
        ORDER BY s.created_at DESC LIMIT 50`,
    );
    return rows.filter((row) => mayUseBrand(company, row.brand_id)).map((row) => ({ sendId: row.id, templateId: row.template_id, name: row.name, subject: row.subject, status: row.status }));
  }

  /** Past sent subjects with how many got and opened them (last 180 days). */
  private async pastSubjects(client: pg.PoolClient): Promise<PastSubject[]> {
    const { rows } = await client.query<{ subject: string; sent: number; opened: number }>(
      `SELECT s.subject, count(m.*) FILTER (WHERE m.status = 'sent')::int AS sent, count(m.opened_at)::int AS opened
         FROM email.sends s JOIN email.send_messages m ON m.send_id = s.id
        WHERE s.status = 'sent' AND s.subject <> '' AND s.created_at >= now() - interval '180 days'
        GROUP BY s.id, s.subject LIMIT 200`,
    );
    return rows;
  }

  private async latestBody(company: CompanyContext, templateId: string): Promise<{ body: Record<string, unknown> }> {
    if (!isUuid(templateId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ body: Record<string, unknown>; channel: string; brand_id: string }>(
        `SELECT v.body, i.channel, i.brand_id FROM content.items i JOIN LATERAL (SELECT body FROM content.item_versions WHERE item_id = i.id ORDER BY version DESC LIMIT 1) v ON true WHERE i.id = $1`,
        [templateId],
      )).rows[0];
      if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
      if (row.channel !== 'email') throw new ApiError(400, 'validation_failed', [{ field: 'templateId', code: 'field_invalid' }]);
      return { body: row.body };
    });
  }
}
