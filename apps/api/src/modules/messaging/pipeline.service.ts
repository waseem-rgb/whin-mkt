// M07-04: leads and tasks made from a conversation (WD-56). ADR-0002 (standalone first): WHIN-MKT
// keeps its own small pipeline — a lead (new → working → qualified | lost) or a task (open → done),
// with the contact, an owner and a due date — in pipeline.records. When the company's WHIN-CRM link
// is connected (Settings › Integrations; the local mock on this computer), the lead is handed to the
// CRM (handOffLead) or the task made there (createTask) instead, and the row here keeps the CRM's id
// as the link back to the conversation. A conversation from an unknown number (no contact) always
// stays built-in: the CRM needs a contact.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { FIRST_STATUS, type RecordKind } from './conversation-rules.js';

export type PipelineRecord = {
  id: string;
  kind: RecordKind;
  title: string;
  note: string | null;
  status: string;
  owner: { id: string; name: string } | null;
  dueOn: string | null;
  system: 'built_in' | 'crm';
  crmId: string | null;
  createdAt: string;
  createdBy: string;
};

type RecordRow = {
  id: string;
  kind: RecordKind;
  title: string;
  note: string | null;
  status: string;
  owner_id: string | null;
  owner_name: string | null;
  due_on: string | null;
  system: 'built_in' | 'crm';
  crm_id: string | null;
  created_at: Date;
  created_by_name: string;
};

export type NewRecord = {
  kind: RecordKind;
  brandId: string;
  contactId: string | null;
  conversationId: string | null;
  title: string;
  note: string | null;
  owner: { id: string; name: string; email: string | null } | null;
  dueOn: string | null;
  /** M12-03: where the lead came from (default: a WhatsApp / SMS conversation). */
  source?: 'conversation' | 'social' | 'survey';
  /** M12-03: what the source allows (default: service replies only); a social item gives none (WD-155). */
  consentBasis?: 'service_reply_only' | 'none';
};

const COLUMNS = `id, kind, title, note, status, owner_id, owner_name, to_char(due_on, 'YYYY-MM-DD') AS due_on, system, crm_id, created_at, created_by_name`;

@Injectable()
export class PipelineService {
  private readonly logger = new Logger('Pipeline');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
  ) {}

  /** Whether the company's WHIN-CRM link is set up and connected (mock or live). */
  async crmConnected(tenantId: string): Promise<boolean> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`);
      return rows[0]?.status === 'connected';
    });
  }

  /** Makes the lead or task: in WHIN-CRM when linked (and the conversation has a contact), else here. */
  async create(company: CompanyContext, input: NewRecord): Promise<PipelineRecord> {
    const id = randomUUID();
    let crmId: string | null = null;
    if (input.contactId && (await this.crmConnected(company.tenantId))) {
      const crm = await this.integrations.crm(company.tenantId);
      try {
        if (input.kind === 'lead') {
          crmId = (await crm.handOffLead({ marketingLeadId: id, contactId: input.contactId, score: 0, campaignId: null, source: input.source === 'social' ? 'social_inbox' : 'whatsapp_sms_conversation', note: input.note ?? input.title })).id;
        } else {
          const due = input.dueOn ?? new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
          crmId = (await crm.createTask({ reference: id, contactId: input.contactId, title: input.title, dueAt: `${due}T09:00:00Z`, assigneeEmail: input.owner?.email ?? null })).id;
        }
      } catch (error) {
        // The CRM did not take it: nothing is half-made; the person tries again (or later, unlinked).
        this.logger.warn(`CRM ${input.kind} failed (${(error as Error).name})`);
        throw new ApiError(502, 'conversation_crm_failed');
      }
    }
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<RecordRow>(
        `INSERT INTO pipeline.records (id, kind, brand_id, contact_id, conversation_id, title, note, status, owner_id, owner_name, due_on, system, crm_id, created_by, created_by_name, source, consent_basis)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING ${COLUMNS}`,
        [
          id,
          input.kind,
          input.brandId,
          input.contactId,
          input.conversationId,
          input.title,
          input.note,
          FIRST_STATUS[input.kind],
          input.owner?.id ?? null,
          input.owner?.name ?? null,
          input.dueOn,
          crmId ? 'crm' : 'built_in',
          crmId,
          company.userId,
          company.userName,
          input.source ?? 'conversation',
          input.consentBasis ?? 'service_reply_only',
        ],
      );
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'pipeline_record', id, label: input.kind },
        // The title and note may name the person: not kept in the log.
        after: { kind: input.kind, system: crmId ? 'crm' : 'built_in', crmId, source: input.source ?? 'conversation', conversationId: input.conversationId, contactId: input.contactId, owner: input.owner?.name ?? null, dueOn: input.dueOn },
      });
      return view(rows[0]!);
    });
  }

  /** The leads and tasks made from a conversation, newest first. */
  async forConversation(client: pg.PoolClient, conversationId: string): Promise<PipelineRecord[]> {
    const { rows } = await client.query<RecordRow>(`SELECT ${COLUMNS} FROM pipeline.records WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 20`, [conversationId]);
    return rows.map(view);
  }
}

function view(row: RecordRow): PipelineRecord {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    note: row.note,
    status: row.status,
    owner: row.owner_id ? { id: row.owner_id, name: row.owner_name ?? '' } : null,
    dueOn: row.due_on,
    system: row.system,
    crmId: row.crm_id,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by_name,
  };
}
