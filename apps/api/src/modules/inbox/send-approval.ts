// QA audit (QA-14, WD-227): a send outside a campaign whose audience is over the sender's own limit
// waits for approval in the Inbox ("Awaiting approval") instead of being refused. One request type
// covers email sends, WhatsApp/SMS broadcasts and push sends; the send keeps the request's id.
// - The decider needs approvals:decide + sends:approve, and their own limit must cover the audience
//   (the Inbox checks it; nobody approves their own request).
// - Approved: the send is scheduled as it was asked; a time that passed while it waited becomes "now".
//   Every message is checked again when it goes out (consent, quiet hours, suppression).
// - Rejected, sent back or withdrawn: the send is a Draft again. A sent-back send is changed and
//   scheduled again from its own page (which raises a new request).
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { InboxService } from './inbox.service.js';
import type { Decider, RequestForType } from './inbox-types.js';

export const SEND_APPROVAL = 'send.approval';

export type SendKind = 'email_send' | 'messaging_broadcast' | 'push_send';

const KINDS: Record<SendKind, { table: string; toDraft: string }> = {
  email_send: { table: 'email.sends', toDraft: 'scheduled_at = NULL, send_now = false, sto = false' },
  messaging_broadcast: { table: 'messaging.broadcasts', toDraft: 'requested_at = NULL, scheduled_at = NULL, send_now = false' },
  push_send: { table: 'push.sends', toDraft: 'requested_at = NULL, scheduled_at = NULL' },
};

const isKind = (value: string): value is SendKind => value in KINDS;

@Injectable()
export class SendApprovals implements OnModuleInit {
  constructor(
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(SEND_APPROVAL, {
      permission: 'sends:approve',
      resubmitFromRecord: true,
      resubmitFromRecordCode: 'send_resubmit_from_record',
      describe: {
        name: { en: 'Send approval', ar: 'اعتماد إرسال', hi: 'भेजने की मंज़ूरी' },
        fields: {
          channel: { en: 'Channel', ar: 'القناة', hi: 'चैनल' },
          brand: { en: 'Brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
          audience: { en: 'Audience', ar: 'الجمهور', hi: 'ऑडियंस' },
          recipients: { en: 'Recipients', ar: 'المستلمون', hi: 'प्राप्तकर्ता' },
          when: { en: 'Send at', ar: 'وقت الإرسال', hi: 'भेजने का समय' },
        },
        reasons: {
          send_over_limit: {
            en: 'Reaches {audience} people: over the sender’s limit of {limit}.',
            ar: 'يصل إلى {audience} شخص: أكثر من حد المُرسِل ({limit}).',
            hi: '{audience} लोगों तक पहुँचता है: भेजने वाले की सीमा {limit} से ज़्यादा।',
          },
        },
      },
      onApproved: (client, request, decider) => this.approved(client, request, decider),
      onRejected: (client, request) => this.returned(client, request, 'rejected'),
      onSentBack: (client, request) => this.returned(client, request, 'sent_back'),
      onWithdrawn: (client, request) => this.returned(client, request, 'withdrawn'),
    });
  }

  /**
   * Inside the send's own transaction, with the send row locked: closes a request the send still
   * holds from a Send back, raises the new one and returns its id (the caller saves it on the send).
   */
  async raise(
    client: pg.PoolClient,
    company: CompanyContext,
    send: { kind: SendKind; id: string; name: string; previousRequestId: string | null },
    audience: { size: number; limit: number },
    after: Record<string, string>,
  ): Promise<string> {
    const by = { type: 'user' as const, id: company.userId, name: company.userName };
    if (send.previousRequestId) await this.inbox.withdrawByModule(client, send.previousRequestId, by, 'Scheduled again');
    return this.inbox.raise(client, {
      type: SEND_APPROVAL,
      title: send.name,
      record: { type: send.kind, id: send.id, label: send.name },
      requestedBy: by,
      after,
      reasons: [{ code: 'send_over_limit', params: { audience: audience.size, limit: audience.limit } }],
      audienceSize: audience.size,
      risk: 'normal',
    });
  }

  /** Cancel on the send's page while it waits: the request is withdrawn (the caller makes it a Draft). */
  async withdraw(client: pg.PoolClient, company: CompanyContext, requestId: string | null): Promise<void> {
    if (requestId) await this.inbox.withdrawByModule(client, requestId, { type: 'user', id: company.userId, name: company.userName }, 'Cancelled');
  }

  private async locked(client: pg.PoolClient, request: RequestForType) {
    const kind = request.record.type;
    if (!isKind(kind) || !request.record.id) return null;
    const { table } = KINDS[kind];
    const { rows } = await client.query<{ id: string; name: string; status: string; inbox_request_id: string | null; scheduled_at: Date | null }>(
      `SELECT id, name, status, inbox_request_id, scheduled_at FROM ${table} WHERE id = $1 FOR UPDATE`,
      [request.record.id],
    );
    const row = rows[0];
    if (!row || row.status !== 'awaiting_approval' || row.inbox_request_id !== request.id) return null;
    return { kind, table, row };
  }

  private async approved(client: pg.PoolClient, request: RequestForType, decider: Decider): Promise<void> {
    const found = await this.locked(client, request);
    if (!found) throw new ApiError(409, 'send_request_outdated');
    const { kind, table, row } = found;
    const { rows } = await client.query<{ scheduled_at: Date }>(
      `UPDATE ${table} SET status = 'scheduled', scheduled_at = greatest(scheduled_at, now()), updated_at = now() WHERE id = $1 RETURNING scheduled_at`,
      [row.id],
    );
    await this.audit.record(client, {
      action: 'approve',
      record: { type: kind, id: row.id, label: row.name },
      before: { status: 'awaiting_approval' },
      after: { status: 'scheduled', scheduledAt: rows[0]!.scheduled_at.toISOString(), approvedBy: decider.name },
    });
  }

  private async returned(client: pg.PoolClient, request: RequestForType, event: 'rejected' | 'sent_back' | 'withdrawn'): Promise<void> {
    const found = await this.locked(client, request);
    if (!found) return;
    const { kind, table, row } = found;
    await client.query(`UPDATE ${table} SET status = 'draft', ${KINDS[kind].toDraft}, updated_at = now() WHERE id = $1`, [row.id]);
    await this.audit.record(client, { action: 'update', record: { type: kind, id: row.id, label: row.name }, before: { status: 'awaiting_approval' }, after: { status: 'draft', approval: event } });
  }
}
