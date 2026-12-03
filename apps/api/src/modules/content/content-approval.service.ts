// M05-04: the content approval workflow, for every kind of content item (templates now; the
// Content agent's drafts in M05-05 and the email and landing page builders later reuse it).
//   - Statuses per version: Draft → Awaiting approval → Approved or Rejected (sent back or
//     withdrawn: Draft again). Editing an approved item saves a new Draft version; the approved
//     version stays usable until a newer one is approved.
//   - Approval happens in the Inbox (type content.approval): content:approve + approvals:decide,
//     nobody approves their own, Reject needs a reason; who and when is recorded on the version.
//   - Comments per version, threaded (one level of replies), the author may change one for 5
//     minutes, then it is fixed. Agency members only on their brands; Viewers read.
//   - "Only approved content can be scheduled" (company setting, default ON): the gate used by
//     campaigns, activities and A/B tests.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import type { Decider, RequestForType } from '../inbox/inbox-types.js';
import { bodyDiff, type ContentStatus, type TemplateBody } from './template-rules.js';

export const CONTENT_APPROVAL = 'content.approval';
export const COMMENT_EDIT_MINUTES = 5;
export const MAX_COMMENT = 2000;

export type ItemRow = {
  id: string;
  kind: 'template';
  brand_id: string;
  brand_name: string;
  name: string;
  channel: string;
  language: string;
  category: string;
  /** M07-02: WhatsApp only — Meta's category (marketing, utility, authentication). */
  whatsapp_category: string | null;
  season: string | null;
  starter_key: string | null;
  copied_from: string | null;
  archived_at: Date | null;
  sample: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

export type VersionRow = {
  id: string;
  item_id: string;
  version: number;
  body: TemplateBody;
  warnings: unknown[];
  note: string;
  status: ContentStatus;
  submitted_by: string | null;
  submitted_by_name: string | null;
  submitted_at: Date | null;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_reason: string | null;
  inbox_request_id: string | null;
  sample: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: Date;
  /** M05-05: the Content agent's run that wrote this version, and its AI chip (null: written by a person). */
  ai_run_id?: string | null;
  ai_draft?: AiDraftMarker | null;
  ai_review?: 'accepted' | 'dismissed' | null;
};

/** M05-05: what an AI-drafted version keeps for its AI chip (fixed with the version). */
export type AiDraftMarker = { agent: 'content'; confidence: string; reasons: string[]; fixes: string[]; brief: Record<string, string> };

export type CommentRow = { id: string; item_id: string; version: number; parent_id: string | null; body: string; author_id: string; author_name: string; created_at: Date; edited_at: Date | null; sample: boolean };

/** A refusal of the gate: which items are not approved. */
export type UnapprovedItem = { itemId: string; name: string; version: number; status: ContentStatus };
/** M05 system test: something already scheduled or running that uses a version not approved. */
export type FlaggedUsage = UnapprovedItem & { type: 'activity' | 'ab_variant'; targetId: string; label: string; variant: string; targetStatus: string; campaign: { id: string; name: string } };

export const ITEM_COLUMNS = `i.id, i.kind, i.brand_id, b.name AS brand_name, i.name, i.channel, i.language, i.category, i.whatsapp_category, i.season, i.starter_key, i.copied_from,
  i.archived_at, i.sample, i.created_by, i.created_by_name, i.created_at, i.updated_at`;

export function versionView(row: VersionRow) {
  return {
    version: row.version,
    status: row.status,
    note: row.note,
    savedAt: row.created_at.toISOString(),
    savedBy: row.created_by_name,
    submittedBy: row.submitted_by_name,
    submittedAt: row.submitted_at?.toISOString() ?? null,
    decidedBy: row.decided_by_name,
    decidedAt: row.decided_at?.toISOString() ?? null,
    decisionReason: row.decision_reason,
    inboxRequestId: row.inbox_request_id,
    // M05-05: the "AI draft" marker with the run log's id.
    aiDraft: row.ai_run_id && row.ai_draft ? { runId: row.ai_run_id, ...row.ai_draft, review: row.ai_review ?? null } : null,
  };
}

@Injectable()
export class ContentApprovalService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(CONTENT_APPROVAL, {
      permission: 'content:approve',
      // A sent-back item is changed (a new version) and submitted again from the item itself.
      resubmitFromRecord: true,
      resubmitFromRecordCode: 'content_resubmit_from_record',
      rejectNeedsComment: true,
      describe: {
        name: { en: 'Content approval', ar: 'اعتماد المحتوى', hi: 'कंटेंट की मंज़ूरी' },
        fields: {
          name: { en: 'Name', ar: 'الاسم', hi: 'नाम' },
          brand: { en: 'Brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
          channel: { en: 'Channel', ar: 'القناة', hi: 'चैनल' },
          language: { en: 'Language', ar: 'اللغة', hi: 'भाषा' },
          version: { en: 'Version', ar: 'النسخة', hi: 'संस्करण' },
          warnings: { en: 'Check warnings', ar: 'تنبيهات الفحص', hi: 'जाँच की चेतावनियाँ' },
          changed: { en: 'Changed since the last approved version', ar: 'ما تغيّر منذ آخر نسخة معتمدة', hi: 'पिछले मंज़ूर संस्करण के बाद बदला' },
        },
        reasons: {
          content_always: {
            en: 'Company rule: content needs approval before it can be scheduled.',
            ar: 'قاعدة الشركة: يحتاج المحتوى إلى اعتماد قبل جدولته.',
            hi: 'कंपनी का नियम: शेड्यूल करने से पहले कंटेंट को मंज़ूरी चाहिए।',
          },
          content_change: {
            en: 'A change to approved content (version {approved} is approved).',
            ar: 'تعديل على محتوى معتمد (النسخة {approved} معتمدة).',
            hi: 'मंज़ूर कंटेंट में बदलाव (संस्करण {approved} मंज़ूर है)।',
          },
        },
      },
      onApproved: (client, request, decider) => this.decided(client, request, decider, 'approved'),
      onRejected: (client, request, decider) => this.decided(client, request, decider, 'rejected'),
      onSentBack: (client, request, decider) => this.decided(client, request, decider, 'draft'),
      onWithdrawn: (client, request, decider) => this.decided(client, request, decider, 'draft'),
    });
  }

  // ------------------------------------------------------------ items

  /** The item, if this person may see it (Agency: their brands only); 404 otherwise. */
  async item(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<ItemRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<ItemRow>(`SELECT ${ITEM_COLUMNS} FROM content.items i JOIN tenant.brands b ON b.id = i.brand_id WHERE i.id = $1${lock ? ' FOR UPDATE OF i' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  async versions(client: pg.PoolClient, itemId: string): Promise<VersionRow[]> {
    return (await client.query<VersionRow>('SELECT * FROM content.item_versions WHERE item_id = $1 ORDER BY version', [itemId])).rows;
  }

  async latest(client: pg.PoolClient, itemId: string, lock = false): Promise<VersionRow> {
    const row = (await client.query<VersionRow>(`SELECT * FROM content.item_versions WHERE item_id = $1 ORDER BY version DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [itemId])).rows[0];
    if (!row) throw ApiError.notFound();
    return row;
  }

  async approvedVersion(client: pg.PoolClient, itemId: string): Promise<VersionRow | null> {
    return (await client.query<VersionRow>(`SELECT * FROM content.item_versions WHERE item_id = $1 AND status = 'approved' ORDER BY version DESC LIMIT 1`, [itemId])).rows[0] ?? null;
  }

  // ------------------------------------------------------------ submit and withdraw

  /**
   * POST …/submit: the newest version, a Draft, goes to the Inbox (Awaiting approval). Needs
   * content:edit (Agency: their brands). Editing is refused while it waits.
   */
  async submit(company: CompanyContext, itemId: string) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.item(client, company, itemId, true);
      if (item.archived_at) throw new ApiError(409, 'content_archived');
      const version = await this.latest(client, item.id, true);
      if (version.status !== 'draft') throw new ApiError(409, 'content_not_draft');
      // M05 system test (as CW1 for campaigns): a request that was sent back is answered by
      // submitting again from the template; the old one is closed so nothing is left "Sent back".
      const { rows: sentBack } = await client.query<{ inbox_request_id: string }>(
        `SELECT v.inbox_request_id FROM content.item_versions v JOIN inbox.requests r ON r.id = v.inbox_request_id WHERE v.item_id = $1 AND r.status = 'sent_back'`,
        [item.id],
      );
      for (const row of sentBack) await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'user', id: company.userId, name: company.userName });
      const approved = await this.approvedVersion(client, item.id);
      const changes = bodyDiff(approved?.body ?? null, version.body);
      const requestId = await this.inbox.raise(client, {
        type: CONTENT_APPROVAL,
        title: `${item.name} · v${version.version}`.slice(0, 200),
        record: { type: 'content_item', id: item.id, label: `${item.brand_name} · ${item.name} · v${version.version}` },
        requestedBy: { type: 'user', id: company.userId, name: company.userName },
        before: approved ? { version: approved.version } : null,
        after: {
          name: item.name,
          brand: item.brand_name,
          channel: item.channel,
          language: item.language,
          version: version.version,
          warnings: (version.warnings as { code: string }[]).map((warning) => warning.code).join(', ') || null,
          changed: approved ? changes.map((change) => change.field).join(', ') || null : null,
        },
        reasons: approved ? [{ code: 'content_change', params: { approved: approved.version } }] : [{ code: 'content_always' }],
        risk: 'normal',
      });
      await client.query(
        `UPDATE content.item_versions SET status = 'awaiting_approval', submitted_by = $2, submitted_by_name = $3, submitted_at = now(), inbox_request_id = $4 WHERE id = $1`,
        [version.id, company.userId, company.userName, requestId],
      );
      await this.audit.record(client, {
        action: 'submit',
        record: { type: 'content_template', id: item.id, label: `${item.name} · v${version.version}` },
        before: { status: 'draft' },
        after: { status: 'awaiting_approval', version: version.version, inboxRequestId: requestId },
      });
      return { requestId };
    });
  }

  /** POST …/withdraw: the person who submitted it takes it back (Draft again; the Inbox request is withdrawn). */
  async withdraw(company: CompanyContext, itemId: string) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.item(client, company, itemId, true);
      const version = await this.latest(client, item.id, true);
      if (version.status !== 'awaiting_approval' || !version.inbox_request_id) throw new ApiError(409, 'content_not_awaiting');
      if (version.submitted_by !== company.userId) throw new ApiError(403, 'not_requester');
      await this.inbox.withdrawByModule(client, version.inbox_request_id, { type: 'user', id: company.userId, name: company.userName });
      await client.query(`UPDATE content.item_versions SET status = 'draft' WHERE id = $1`, [version.id]);
      await this.audit.record(client, { action: 'withdraw', record: { type: 'content_template', id: item.id, label: `${item.name} · v${version.version}` }, before: { status: 'awaiting_approval' }, after: { status: 'draft' } });
      return { withdrawn: true };
    });
  }

  /** The Inbox decided: the version waiting for this request moves (inside the decision's transaction). */
  private async decided(client: pg.PoolClient, request: RequestForType, decider: Decider, to: ContentStatus): Promise<void> {
    const { rows } = await client.query<VersionRow & { name: string }>(
      `SELECT v.*, i.name FROM content.item_versions v JOIN content.items i ON i.id = v.item_id WHERE v.inbox_request_id = $1 FOR UPDATE OF v`,
      [request.id],
    );
    const row = rows[0];
    if (!row || row.status !== 'awaiting_approval') {
      // Withdrawn by the module itself (it already moved the version): nothing to do.
      if (to === 'draft') return;
      throw new ApiError(409, 'content_request_outdated');
    }
    // A newer version saved meanwhile cannot happen (saving is refused while one waits), but be safe:
    // only the newest version can be approved.
    if (to === 'approved') {
      const newest = (await client.query<{ version: number }>('SELECT max(version)::int AS version FROM content.item_versions WHERE item_id = $1', [row.item_id])).rows[0]!.version;
      if (newest !== row.version) throw new ApiError(409, 'content_request_outdated');
    }
    const decidedStatus = to === 'draft' ? 'draft' : to;
    await client.query(
      `UPDATE content.item_versions SET status = $2, decided_by = $3, decided_by_name = $4, decided_at = now(), decision_reason = $5 WHERE id = $1`,
      [row.id, decidedStatus, decider.userId, decider.name, decider.comment ?? null],
    );
    await this.audit.record(client, {
      action: to === 'approved' ? 'approve' : to === 'rejected' ? 'reject' : 'send_back',
      record: { type: 'content_template', id: row.item_id, label: `${row.name} · v${row.version}` },
      before: { status: 'awaiting_approval' },
      after: { status: decidedStatus, version: row.version, ...(decider.comment && { reason: decider.comment }) },
    });
  }

  // ------------------------------------------------------------ "only approved content can be scheduled"

  async approvedOnly(client: pg.PoolClient): Promise<boolean> {
    const { rows } = await client.query<{ approved_only: boolean }>('SELECT approved_only FROM content.settings');
    return rows[0]?.approved_only ?? true;
  }

  settings(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const approvedOnly = await this.approvedOnly(client);
      return { approvedOnly, canEdit: can(company, 'company:edit'), flagged: approvedOnly ? await this.flagged(client, company) : [] };
    });
  }

  /**
   * M05 system test (WD-35): activities and A/B tests already Scheduled or Running (or waiting for a
   * winner) that use a template version that is not approved, e.g. scheduled while the setting was
   * off. Listed as a warning only; nothing is changed. Agency members see their brands' only.
   */
  async flagged(client: pg.PoolClient, company: CompanyContext, campaignId?: string): Promise<FlaggedUsage[]> {
    const { rows } = await client.query<{ item_id: string; name: string; version: number; status: ContentStatus; used_by_type: 'activity' | 'ab_variant'; used_by_id: string; variant: string; label: string; target_status: string; campaign_id: string; campaign_name: string; brand_id: string | null }>(
      `SELECT u.item_id, i.name, u.version, v.status, u.used_by_type, u.used_by_id, u.variant, coalesce(a.name, t.name) AS label, coalesce(a.status, t.status) AS target_status,
              c.id AS campaign_id, c.name AS campaign_name, c.brand_id
         FROM content.template_usages u
         JOIN content.items i ON i.id = u.item_id
         JOIN content.item_versions v ON v.item_id = u.item_id AND v.version = u.version
         JOIN campaigns.campaigns c ON c.id = u.campaign_id
         LEFT JOIN campaigns.activities a ON u.used_by_type = 'activity' AND a.id = u.used_by_id AND a.removed_at IS NULL
         LEFT JOIN campaigns.ab_tests t ON u.used_by_type = 'ab_variant' AND t.id = u.used_by_id
        WHERE v.status <> 'approved' AND ($1::uuid IS NULL OR u.campaign_id = $1::uuid)
          AND (a.status IN ('scheduled', 'running') OR t.status IN ('scheduled', 'running', 'needs_decision'))
        ORDER BY c.name, label, u.variant`,
      [campaignId ?? null],
    );
    return rows
      .filter((row) => company.brandIds === null || (row.brand_id !== null && company.brandIds.includes(row.brand_id)))
      .map((row) => ({ itemId: row.item_id, name: row.name, version: row.version, status: row.status, type: row.used_by_type, targetId: row.used_by_id, label: row.label, variant: row.variant, targetStatus: row.target_status, campaign: { id: row.campaign_id, name: row.campaign_name } }));
  }

  /** PUT /v1/content-settings { approvedOnly }: Owners and Marketing managers (company:edit). */
  setSettings(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['approvedOnly']);
    if (typeof input.approvedOnly !== 'boolean') throw ApiError.invalidFields([{ field: 'approvedOnly', code: 'field_invalid' }]);
    const value = input.approvedOnly;
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.approvedOnly(client);
      await client.query(
        `INSERT INTO content.settings (tenant_id, approved_only, updated_by) VALUES (app.current_tenant_id(), $1, $2)
         ON CONFLICT (tenant_id) DO UPDATE SET approved_only = $1, updated_by = $2, updated_at = now()`,
        [value, company.userId],
      );
      // Switched back on: what is already scheduled with unapproved content is listed (a warning; nothing changes).
      const flagged = value ? await this.flagged(client, company) : [];
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'content_settings', id: company.tenantId, label: 'Content approval' },
        before: { approvedOnly: before },
        after: { approvedOnly: value, ...(flagged.length && { alreadyScheduledNotApproved: flagged.map((row) => `${row.campaign.name} · ${row.label}${row.variant ? ` ${row.variant}` : ''}: ${row.name} v${row.version}`).join('; ').slice(0, 1000) }) },
      });
      return { approvedOnly: value, canEdit: true, flagged };
    });
  }

  /**
   * The gate: when the setting is on, every template version used by these activities / A/B tests
   * / campaign must be Approved, else 409 content_not_approved naming them. Cancelled activities
   * and finished or cancelled A/B tests do not count.
   */
  async refuseUnapproved(client: pg.PoolClient, scope: { activityId: string } | { abTestId: string; variant?: string } | { campaignId: string }): Promise<void> {
    if (!(await this.approvedOnly(client))) return;
    const unapproved = await this.unapproved(client, scope);
    if (unapproved.length) throw new ApiError(409, 'content_not_approved', [], {}, { items: unapproved });
  }

  async unapproved(client: pg.PoolClient, scope: { activityId: string } | { abTestId: string; variant?: string } | { campaignId: string }): Promise<UnapprovedItem[]> {
    const where =
      'activityId' in scope
        ? `u.used_by_type = 'activity' AND u.used_by_id = $1`
        : 'abTestId' in scope
          ? `u.used_by_type = 'ab_variant' AND u.used_by_id = $1${scope.variant ? ' AND u.variant = $2' : ''}`
          : `u.campaign_id = $1
             AND NOT EXISTS (SELECT 1 FROM campaigns.activities a WHERE u.used_by_type = 'activity' AND a.id = u.used_by_id AND (a.status = 'cancelled' OR a.removed_at IS NOT NULL))
             AND NOT EXISTS (SELECT 1 FROM campaigns.ab_tests t WHERE u.used_by_type = 'ab_variant' AND t.id = u.used_by_id AND t.status IN ('completed', 'cancelled'))`;
    const id = 'activityId' in scope ? scope.activityId : 'abTestId' in scope ? scope.abTestId : scope.campaignId;
    const { rows } = await client.query<{ item_id: string; name: string; version: number; status: ContentStatus }>(
      `SELECT DISTINCT u.item_id, i.name, u.version, v.status FROM content.template_usages u
         JOIN content.items i ON i.id = u.item_id
         JOIN content.item_versions v ON v.item_id = u.item_id AND v.version = u.version
        WHERE ${where} AND v.status <> 'approved' ORDER BY i.name, u.version`,
      'abTestId' in scope && scope.variant ? [id, scope.variant] : [id],
    );
    return rows.map((row) => ({ itemId: row.item_id, name: row.name, version: row.version, status: row.status }));
  }

  // ------------------------------------------------------------ comments

  private commentView(row: CommentRow, company: CompanyContext, now: number) {
    const editable = row.author_id === company.userId && now - row.created_at.getTime() < COMMENT_EDIT_MINUTES * 60_000;
    return {
      id: row.id,
      version: row.version,
      parentId: row.parent_id,
      body: row.body,
      author: { id: row.author_id, name: row.author_name },
      createdAt: row.created_at.toISOString(),
      editedAt: row.edited_at?.toISOString() ?? null,
      sample: row.sample,
      canEdit: editable,
      editableUntil: editable ? new Date(row.created_at.getTime() + COMMENT_EDIT_MINUTES * 60_000).toISOString() : null,
    };
  }

  /** May this person write comments: content:edit or content:approve (Viewers read only). */
  mayComment(company: CompanyContext): boolean {
    return can(company, 'content:edit') || can(company, 'content:approve');
  }

  /** GET …/comments?version=n: oldest first; replies follow their parent. */
  comments(company: CompanyContext, itemId: string, versionIn: unknown) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.item(client, company, itemId);
      const version = typeof versionIn === 'string' && /^\d{1,6}$/.test(versionIn) ? Number(versionIn) : null;
      const { rows } = await client.query<CommentRow>(
        `SELECT * FROM content.comments WHERE item_id = $1 AND ($2::int IS NULL OR version = $2) ORDER BY created_at, id`,
        [item.id, version],
      );
      const now = Date.now();
      const views = rows.map((row) => this.commentView(row, company, now));
      const threads = views.filter((view) => !view.parentId).map((view) => ({ ...view, replies: views.filter((reply) => reply.parentId === view.id) }));
      return { items: threads, canComment: this.mayComment(company) };
    });
  }

  /** POST …/comments { version, body, parentId? }: on an existing version; a reply answers a comment on the same version. */
  addComment(company: CompanyContext, itemId: string, body: unknown) {
    if (!this.mayComment(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['version', 'body', 'parentId']);
    const text = commentText(input.body);
    if (typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 1) throw ApiError.invalidFields([{ field: 'version', code: 'field_invalid' }]);
    const parentId = input.parentId ?? null;
    if (parentId !== null && (typeof parentId !== 'string' || !isUuid(parentId))) throw ApiError.invalidFields([{ field: 'parentId', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.item(client, company, itemId);
      const exists = await client.query('SELECT 1 FROM content.item_versions WHERE item_id = $1 AND version = $2', [item.id, input.version]);
      if (!exists.rowCount) throw ApiError.invalidFields([{ field: 'version', code: 'field_invalid' }]);
      if (parentId) {
        const parent = (await client.query<CommentRow>('SELECT * FROM content.comments WHERE id = $1', [parentId])).rows[0];
        // One level of replies, on the same version.
        if (!parent || parent.item_id !== item.id || parent.version !== input.version || parent.parent_id) throw ApiError.invalidFields([{ field: 'parentId', code: 'field_invalid' }]);
      }
      const { rows } = await client.query<CommentRow>(
        `INSERT INTO content.comments (item_id, version, parent_id, body, author_id, author_name) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [item.id, input.version, parentId, text, company.userId, company.userName],
      );
      const row = rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'content_comment', id: row.id, label: `${item.name} · v${row.version}` }, after: { itemId: item.id, version: row.version, parentId, body: text } });
      return this.commentView(row, company, Date.now());
    });
  }

  /** PATCH …/comments/:id { body }: the author only, within 5 minutes of writing it. */
  editComment(company: CompanyContext, itemId: string, commentId: string, body: unknown) {
    if (!this.mayComment(company)) throw ApiError.forbidden();
    const text = commentText(objectWithOnly(body, ['body']).body);
    if (!isUuid(commentId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const item = await this.item(client, company, itemId);
      const row = (await client.query<CommentRow>('SELECT * FROM content.comments WHERE id = $1 AND item_id = $2 FOR UPDATE', [commentId, item.id])).rows[0];
      if (!row) throw ApiError.notFound();
      if (row.author_id !== company.userId) throw new ApiError(403, 'comment_not_author');
      if (Date.now() - row.created_at.getTime() >= COMMENT_EDIT_MINUTES * 60_000) throw new ApiError(409, 'comment_edit_window_passed');
      if (row.body === text) return this.commentView(row, company, Date.now());
      const { rows } = await client.query<CommentRow>('UPDATE content.comments SET body = $2, edited_at = now() WHERE id = $1 RETURNING *', [row.id, text]);
      await this.audit.record(client, { action: 'update', record: { type: 'content_comment', id: row.id, label: `${item.name} · v${row.version}` }, before: { body: row.body }, after: { body: text } });
      return this.commentView(rows[0]!, company, Date.now());
    });
  }
}

function commentText(value: unknown): string {
  if (typeof value !== 'string') throw ApiError.invalidFields([{ field: 'body', code: 'field_required' }]);
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (!text) throw ApiError.invalidFields([{ field: 'body', code: 'field_required' }]);
  if (text.length > MAX_COMMENT) throw ApiError.invalidFields([{ field: 'body', code: 'field_too_long' }]);
  return text;
}
