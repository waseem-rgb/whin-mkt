// M10-01: saved dashboards. A dashboard is a name and an ordered list of built-in widgets, each
// small (one column) or wide (two columns) in a simple grid. Each person keeps their own; one can
// be shared with the whole company (read-only for others). The data of every widget is read with
// the reader's own rights (Agency: their brands; money only with budget:view), never the author's.
// Saving needs campaigns:edit (Viewer is read-only); sharing needs a person who sees every brand
// (WD-122). Every create, change and removal is audited.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { type Plan, PlanError, readPlan } from '../insights/semantic-layer.js';

export const WIDGET_TYPES = ['figures', 'money', 'reach', 'spend_revenue', 'top_campaigns', 'funnel', 'attribution'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];
export const MAX_WIDGETS = 12;
export const MAX_DASHBOARDS = 30;

/** M25-04: a question pinned from Ask your data (its plan, re-run with the reader's rights). */
export const INSIGHT_WIDGET = 'insight';
type Widget = { id: string; type: WidgetType; size: 'small' | 'wide' } | { id: string; type: typeof INSIGHT_WIDGET; size: 'small' | 'wide'; title: string; plan: Plan };
type Row = { id: string; owner_id: string; owner_name: string; name: string; widgets: Widget[]; shared: boolean; sample: boolean; created_at: Date; updated_at: Date; updated_by_name: string };

const COLUMNS = 'id, owner_id, owner_name, name, widgets, shared, sample, created_at, updated_at, updated_by_name';

/** May save dashboards (Viewer is read-only). */
export const mayEditDashboards = (company: CompanyContext) => can(company, 'analytics:view') && can(company, 'campaigns:edit');
/** May share with the company: sees every brand (not Agency). */
export const mayShareDashboards = (company: CompanyContext) => mayEditDashboards(company) && company.brandIds === null;

function readWidgets(value: unknown, problems: FieldProblem[]): Widget[] {
  if (!Array.isArray(value) || value.length > MAX_WIDGETS) {
    problems.push({ field: 'widgets', code: 'field_invalid' });
    return [];
  }
  const ids = new Set<string>();
  return value.map((item, index) => {
    const widget = item as Record<string, unknown> | null;
    const id = typeof widget?.id === 'string' && /^[a-z0-9-]{1,20}$/.test(widget.id) && !ids.has(widget.id) ? widget.id : null;
    if (id) ids.add(id);
    const size = widget?.size === 'wide' || widget?.size === 'small' ? widget.size : null;
    if (widget && typeof widget === 'object' && widget.type === INSIGHT_WIDGET) {
      const title = typeof widget.title === 'string' ? widget.title.trim() : '';
      let plan: Plan | null = null;
      try {
        plan = readPlan(widget.plan);
      } catch (error) {
        if (!(error instanceof PlanError)) throw error;
      }
      if (!id || !size || !plan || !title || title.length > 200 || Object.keys(widget).some((key) => !['id', 'type', 'size', 'title', 'plan'].includes(key))) problems.push({ field: `widgets.${index}`, code: 'field_invalid' });
      return { id: id ?? `w${index}`, type: INSIGHT_WIDGET, size: size ?? 'wide', title: title.slice(0, 200), plan: plan ?? { metric: 'leads', period: { code: 'last_30_days' }, groupBy: null, compare: false, filters: {}, top: null } };
    }
    const type = (WIDGET_TYPES as readonly unknown[]).includes(widget?.type) ? (widget!.type as WidgetType) : null;
    if (!widget || typeof widget !== 'object' || !id || !type || !size || Object.keys(widget).some((key) => !['id', 'type', 'size'].includes(key))) problems.push({ field: `widgets.${index}`, code: 'field_invalid' });
    return { id: id ?? `w${index}`, type: type ?? 'figures', size: size ?? 'small' };
  });
}

@Injectable()
export class DashboardsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private view(row: Row, company: CompanyContext) {
    const mine = row.owner_id === company.userId;
    return {
      id: row.id,
      name: row.name,
      widgets: row.widgets,
      shared: row.shared,
      sample: row.sample,
      owner: { id: row.owner_id, name: row.owner_name },
      mine,
      canEdit: mine && mayEditDashboards(company),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      updatedBy: row.updated_by_name || null,
    };
  }

  /** Mine and the company's shared ones; another person's private dashboard is "not found". */
  private async visible(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<Row> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<Row>(`SELECT ${COLUMNS} FROM analytics.dashboards WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
    if (!row || !(row.owner_id === company.userId || row.shared)) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/analytics/dashboards */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM analytics.dashboards WHERE owner_id = $1 OR shared ORDER BY owner_id = $1 DESC, lower(name), created_at`, [company.userId]);
      return { items: rows.map((row) => this.view(row, company)), widgetTypes: WIDGET_TYPES, maxWidgets: MAX_WIDGETS, canCreate: mayEditDashboards(company), canShare: mayShareDashboards(company) };
    });
  }

  /** GET /v1/analytics/dashboards/:id */
  async get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => ({ ...this.view(await this.visible(client, company, id), company), canShare: mayShareDashboards(company) }));
  }

  private input(body: unknown, company: CompanyContext, partial: boolean) {
    const input = objectWithOnly(body, ['name', 'widgets', 'shared']);
    const problems: FieldProblem[] = [];
    const name = typeof input.name === 'string' ? input.name.trim() : undefined;
    if ((!partial || input.name !== undefined) && (!name || name.length > 80)) problems.push({ field: 'name', code: name ? 'field_too_long' : 'field_required' });
    const widgets = !partial || input.widgets !== undefined ? readWidgets(input.widgets ?? [], problems) : undefined;
    if (input.shared !== undefined && typeof input.shared !== 'boolean') problems.push({ field: 'shared', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    if (input.shared === true && !mayShareDashboards(company)) throw ApiError.forbidden();
    return { name, widgets, shared: input.shared as boolean | undefined };
  }

  /** POST /v1/analytics/dashboards { name, widgets, shared? } */
  async create(company: CompanyContext, body: unknown) {
    if (!mayEditDashboards(company)) throw ApiError.forbidden();
    const input = this.input(body, company, false);
    return this.database.inTenant(company.tenantId, async (client) => {
      const count = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM analytics.dashboards WHERE owner_id = $1`, [company.userId])).rows[0]!.n;
      if (count >= MAX_DASHBOARDS) throw ApiError.invalidFields([{ field: 'name', code: 'field_invalid' }]);
      const row = (
        await client.query<Row>(
          `INSERT INTO analytics.dashboards (owner_id, owner_name, name, widgets, shared, updated_by_name) VALUES ($1, $2, $3, $4, $5, $2) RETURNING ${COLUMNS}`,
          [company.userId, company.userName, input.name, JSON.stringify(input.widgets), input.shared ?? false],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'dashboard', id: row.id, label: row.name }, after: { name: row.name, widgets: row.widgets.map((widget) => `${widget.type}:${widget.size}`).join(', '), shared: row.shared } });
      return this.view(row, company);
    });
  }

  /** PUT /v1/analytics/dashboards/:id { name?, widgets?, shared? }: the author only. */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!mayEditDashboards(company)) throw ApiError.forbidden();
    const input = this.input(body, company, true);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.visible(client, company, id, true);
      if (before.owner_id !== company.userId) throw ApiError.forbidden();
      const row = (
        await client.query<Row>(
          `UPDATE analytics.dashboards SET name = coalesce($2, name), widgets = coalesce($3::jsonb, widgets), shared = coalesce($4, shared), updated_at = now(), updated_by_name = $5 WHERE id = $1 RETURNING ${COLUMNS}`,
          [id, input.name ?? null, input.widgets ? JSON.stringify(input.widgets) : null, input.shared ?? null, company.userName],
        )
      ).rows[0]!;
      const summary = (r: Row) => ({ name: r.name, widgets: r.widgets.map((widget) => `${widget.type}:${widget.size}`).join(', '), shared: r.shared });
      await this.audit.record(client, { action: 'update', record: { type: 'dashboard', id, label: row.name }, before: summary(before), after: summary(row) });
      return this.view(row, company);
    });
  }

  /** DELETE /v1/analytics/dashboards/:id: the author only. */
  async remove(company: CompanyContext, id: string): Promise<void> {
    if (!mayEditDashboards(company)) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.visible(client, company, id, true);
      if (before.owner_id !== company.userId) throw ApiError.forbidden();
      await client.query(`DELETE FROM analytics.dashboards WHERE id = $1`, [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'dashboard', id, label: before.name }, before: { name: before.name, shared: before.shared } });
    });
  }
}
