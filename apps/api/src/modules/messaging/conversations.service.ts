// M07-04: the shared inbox for WhatsApp and SMS replies ("Conversations" — not the approvals Inbox
// of M00-08). A conversation is one brand + channel + number; it is opened by the person's first
// reply (MessagingEventsService.storeReply calls `fromInbound`) and shows every reply and every
// message of ours to that number (broadcasts, replies typed here) with the team's internal notes.
// - People with contacts:edit assign it, write notes (never sent), tag, close and reopen it.
// - People with sends:send reply: WhatsApp free-form only inside the 24-hour customer service window
//   (WD-54), otherwise an approved template; SMS through the pack's service category (India: a DLT
//   template). Every reply goes through MessagingSendService (the Compliance guard, the providers
//   with failover, the cost) exactly like any other message.
// - "Draft a reply" (AI chip): the Content agent drafts from the thread (masked) in the brand voice;
//   the person edits and sends it. Nothing is ever sent by the AI (WD-55).
// - "Create lead" / "Create task": PipelineService (built-in, or WHIN-CRM when linked; WD-56).
// Replies are personal data (WD-48): the words, the full number and the contact's name only for
// contacts:view; everything is erased with the contact.
import type { AdReferral } from './providers/types.js';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AgentsService } from '../ai/agents.service.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import { Redactor } from '../ai/redaction.js';
import { AuditService } from '../audit/audit.service.js';
import type { GuardTemplate } from '../compliance/compliance-guard.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { renderText, sampleValues, type VariableName } from '../content/template-rules.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { Category } from '../country-packs/pack-types.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import {
  CONVERSATION_STATES,
  CONVERSATION_VIEWS,
  type ConversationState,
  type ConversationView,
  cleanTags,
  DRAFT_REASONS,
  RECORD_KINDS,
  type RecordKind,
  replyCategory,
  type ServiceWindow,
  serviceWindow,
} from './conversation-rules.js';
import { maskPhone, MessagingSendService, type SendResult } from './messaging-send.service.js';
import { type PipelineRecord, PipelineService } from './pipeline.service.js';
import { WhatsAppTemplatesService } from './whatsapp-templates.service.js';

type ConversationRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  channel: 'whatsapp' | 'sms';
  phone: string;
  contact_id: string | null;
  contact_name: string | null;
  contact_first_name: string | null;
  contact_language: string | null;
  status: 'open' | 'closed';
  assigned_to: string | null;
  assigned_name: string | null;
  tags: string[];
  last_inbound_at: Date | null;
  last_outbound_at: Date | null;
  last_message_at: Date;
  unread: number;
  closed_at: Date | null;
  closed_by_name: string | null;
  created_at: Date;
};

const SELECT = `SELECT v.id, v.brand_id, b.name AS brand_name, v.channel, v.phone, v.contact_id, c.display_name AS contact_name, c.first_name AS contact_first_name, c.language AS contact_language,
       v.status, v.assigned_to, v.assigned_name, v.tags, v.last_inbound_at, v.last_outbound_at, v.last_message_at, v.unread, v.closed_at, v.closed_by_name, v.created_at
  FROM messaging.conversations v JOIN tenant.brands b ON b.id = v.brand_id LEFT JOIN contacts.contacts c ON c.id = v.contact_id`;

export type ConversationSummary = {
  id: string;
  brand: { id: string; name: string };
  channel: 'whatsapp' | 'sms';
  /** The full number for contacts:view, else masked. */
  phone: string;
  contact: { id: string; name: string } | null;
  /** A known contact the person may not see (no contacts:view). */
  contactHidden: boolean;
  status: 'open' | 'closed';
  assignedTo: { id: string; name: string } | null;
  tags: string[];
  lastMessageAt: string;
  lastInboundAt: string | null;
  unread: number;
  /** WhatsApp only. */
  window: ServiceWindow | null;
  /** The newest message in a few words (contacts:view only), else its kind. */
  preview: { direction: 'in' | 'out'; kind: string; text: string | null } | null;
};

export type ThreadItem =
  | { type: 'in'; id: string; at: string; kind: string; text: string | null; mediaType: string | null; keyword: string | null }
  | { type: 'out'; id: string; at: string; kind: string; text: string | null; status: string; failure: string | null; reasons: string[]; by: string | null; broadcast: { id: string; name: string } | null; template: string | null }
  | { type: 'note'; id: string; at: string; text: string | null; by: string };

export type ConversationDetail = ConversationSummary & {
  closedAt: string | null;
  closedBy: string | null;
  items: ThreadItem[];
  records: PipelineRecord[];
  can: { manage: boolean; reply: boolean; draft: boolean; createRecords: boolean; seeText: boolean };
};

const DRAFT_SYSTEM =
  'You are the Content agent of WHIN-MKT, drafting a reply that a person of the brand\'s team will check, edit and send to a customer on WhatsApp or SMS. ' +
  'Reply to the customer\'s latest message, in the language named in your instructions, in the brand voice you are given: short (at most 3 sentences), friendly, plain. ' +
  'Never promise prices, discounts, delivery dates or stock you are not given; offer to check instead. Never ask for card numbers, passwords or codes. ' +
  'Placeholders such as [NAME_1] stand for personal data: keep them as they are. ' +
  'Answer with one JSON object: {"reply":"<the reply>","confidence":<0 to 1>,"reasons":[{"code":"answers_question|brand_voice|window_open|window_closed|asks_detail|thanks"}]}.';

const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };

/** M08-09: an inbound message opened (or added to) a conversation. */
export type InboundHook = (client: pg.PoolClient, input: { brandId: string; channel: 'whatsapp' | 'sms'; phone: string; contactId: string | null; at: Date; conversationId: string; opened: boolean; text: string | null; referral: AdReferral | null }) => Promise<void>;
/** M08-05: a person sent a reply from Conversations. */
export type ReplyHook = (client: pg.PoolClient, input: { contactId: string | null; brandId: string; channel: string; by: string; now: Date }) => Promise<void>;

@Injectable()
export class ConversationsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MessagingSendService) private readonly sender: MessagingSendService,
    @Inject(WhatsAppTemplatesService) private readonly templates: WhatsAppTemplatesService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(BrandVoiceService) private readonly voice: BrandVoiceService,
  ) {}

  // ------------------------------------------------------------ from the webhook

  /** A reply arrived: open (or reopen) the conversation and count it unread. Inside the webhook's company. */
  private readonly inboundHooks: InboundHook[] = [];
  private readonly replyHooks: ReplyHook[] = [];

  /** M08-09: the lead inbox registers here (a WhatsApp message from a new person can become a lead). */
  onInbound(hook: InboundHook): void {
    this.inboundHooks.push(hook);
  }

  /** M08-05: the pipeline registers here (a person's reply counts as contacting the lead). */
  onReplySent(hook: ReplyHook): void {
    this.replyHooks.push(hook);
  }

  async fromInbound(client: pg.PoolClient, input: { brandId: string; channel: 'whatsapp' | 'sms'; phone: string; contactId: string | null; at: Date; text?: string | null; referral?: AdReferral | null }): Promise<string> {
    const previous = await client.query<{ status: string }>('SELECT status FROM messaging.conversations WHERE brand_id = $1 AND channel = $2 AND phone = $3', [input.brandId, input.channel, input.phone]);
    const opened = previous.rows[0]?.status !== 'open';
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO messaging.conversations (brand_id, channel, phone, contact_id, last_inbound_at, last_message_at, unread)
       VALUES ($1, $2, $3, $4, $5, $5, 1)
       ON CONFLICT (tenant_id, brand_id, channel, phone) DO UPDATE SET
         contact_id = coalesce(EXCLUDED.contact_id, conversations.contact_id),
         last_inbound_at = greatest(conversations.last_inbound_at, EXCLUDED.last_inbound_at),
         last_message_at = greatest(conversations.last_message_at, EXCLUDED.last_message_at),
         unread = conversations.unread + 1,
         status = 'open', closed_at = NULL, closed_by_name = NULL, updated_at = now()
       RETURNING id`,
      [input.brandId, input.channel, input.phone, input.contactId, input.at],
    );
    for (const hook of this.inboundHooks) await hook(client, { ...input, conversationId: rows[0]!.id, opened, text: input.text ?? null, referral: input.referral ?? null });
    return rows[0]!.id;
  }

  // ------------------------------------------------------------ reading

  async list(company: CompanyContext, query: Record<string, unknown>, now = new Date()) {
    const view: ConversationView = (CONVERSATION_VIEWS as readonly unknown[]).includes(query.view) ? (query.view as ConversationView) : 'all';
    const state: ConversationState = (CONVERSATION_STATES as readonly unknown[]).includes(query.status) ? (query.status as ConversationState) : 'open';
    const where: string[] = ['($1::uuid[] IS NULL OR v.brand_id = ANY($1::uuid[]))'];
    const params: unknown[] = [company.brandIds];
    const add = (sql: (n: number) => string, value: unknown) => {
      params.push(value);
      where.push(sql(params.length));
    };
    if (state !== 'all') add((n) => `v.status = $${n}`, state);
    if (view === 'mine') add((n) => `v.assigned_to = $${n}`, company.userId);
    if (view === 'unassigned') where.push('v.assigned_to IS NULL');
    if (typeof query.brandId === 'string' && isUuid(query.brandId)) add((n) => `v.brand_id = $${n}`, query.brandId);
    if (query.channel === 'whatsapp' || query.channel === 'sms') add((n) => `v.channel = $${n}`, query.channel);
    if (typeof query.tag === 'string' && query.tag.trim()) add((n) => `$${n} = ANY(v.tags)`, query.tag.trim().toLowerCase().slice(0, 30));
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<ConversationRow>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY v.last_message_at DESC LIMIT 200`, params);
      const previews = await this.previews(client, rows);
      const counts = (
        await client.query<{ open: number; mine: number; unassigned: number; unread: number }>(
          `SELECT count(*) FILTER (WHERE status = 'open')::int AS open, count(*) FILTER (WHERE status = 'open' AND assigned_to = $2)::int AS mine,
                  count(*) FILTER (WHERE status = 'open' AND assigned_to IS NULL)::int AS unassigned, coalesce(sum(unread) FILTER (WHERE status = 'open'), 0)::int AS unread
             FROM messaging.conversations WHERE ($1::uuid[] IS NULL OR brand_id = ANY($1::uuid[]))`,
          [company.brandIds, company.userId],
        )
      ).rows[0]!;
      const tags = (await client.query<{ tag: string }>(`SELECT DISTINCT unnest(tags) AS tag FROM messaging.conversations WHERE ($1::uuid[] IS NULL OR brand_id = ANY($1::uuid[])) ORDER BY 1 LIMIT 100`, [company.brandIds])).rows.map((row) => row.tag);
      return { items: rows.map((row) => this.summary(company, row, previews.get(row.id) ?? null, now)), counts, tags };
    });
  }

  async get(company: CompanyContext, id: string, now = new Date()): Promise<ConversationDetail> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const seeText = can(company, 'contacts:view');
      // Opening it marks the replies seen (only for people who may read them).
      if (seeText && row.unread > 0 && can(company, 'contacts:edit')) {
        await client.query('UPDATE messaging.conversations SET unread = 0 WHERE id = $1', [row.id]);
        row.unread = 0;
      }
      const items = await this.thread(client, row, seeText);
      const records = await this.pipeline.forConversation(client, row.id);
      const last = [...items].reverse().find((item) => item.type !== 'note');
      const summary = this.summary(company, row, last ? { direction: last.type === 'in' ? 'in' : 'out', kind: last.kind, text: seeText ? last.text : null } : null, now);
      return {
        ...summary,
        closedAt: row.closed_at?.toISOString() ?? null,
        closedBy: row.closed_by_name,
        items,
        records: seeText ? records : records.map((record) => ({ ...record, title: '', note: null })),
        can: {
          manage: can(company, 'contacts:edit'),
          reply: can(company, 'sends:send') && seeText,
          draft: can(company, 'sends:send') && can(company, 'agents:use') && seeText,
          createRecords: can(company, 'contacts:edit'),
          seeText,
        },
      };
    });
  }

  /** Who a conversation can be given to: the company's people who may work on it (Agency: only themselves). */
  async team(company: CompanyContext) {
    if (company.brandIds !== null) return { items: [{ id: company.userId, name: company.userName }] };
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; name: string }>(
        `SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.role IN ('owner', 'marketing_manager', 'marketer') ORDER BY u.name`,
      );
      return { items: rows };
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<ConversationRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<ConversationRow>(`${SELECT} WHERE v.id = $1${lock ? ' FOR UPDATE OF v' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  private summary(company: CompanyContext, row: ConversationRow, preview: ConversationSummary['preview'], now: Date): ConversationSummary {
    const seeText = can(company, 'contacts:view');
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name },
      channel: row.channel,
      phone: seeText ? row.phone : maskPhone(row.phone),
      contact: row.contact_id && seeText ? { id: row.contact_id, name: row.contact_name ?? '' } : null,
      // CW-3: a known contact the person may not see is said to be hidden, not "unknown".
      contactHidden: Boolean(row.contact_id) && !seeText,
      status: row.status,
      assignedTo: row.assigned_to ? { id: row.assigned_to, name: row.assigned_name ?? '' } : null,
      tags: row.tags,
      lastMessageAt: row.last_message_at.toISOString(),
      lastInboundAt: row.last_inbound_at?.toISOString() ?? null,
      unread: row.unread,
      window: row.channel === 'whatsapp' ? serviceWindow(row.last_inbound_at, now) : null,
      preview: preview ? { ...preview, text: seeText ? preview.text : null } : null,
    };
  }

  /** The newest message of each conversation (one query each way). */
  private async previews(client: pg.PoolClient, rows: ConversationRow[]): Promise<Map<string, ConversationSummary['preview']>> {
    const out = new Map<string, ConversationSummary['preview'] & { at: number }>();
    if (!rows.length) return out;
    const ids = rows.map((row) => row.id);
    const inbound = await client.query<{ id: string; kind: string; text: string | null; at: Date }>(
      `SELECT DISTINCT ON (v.id) v.id, r.kind, r.text, r.received_at AS at FROM messaging.conversations v
         JOIN messaging.inbound_messages r ON r.brand_id = v.brand_id AND r.channel = v.channel AND r.from_phone = v.phone
        WHERE v.id = ANY($1::uuid[]) ORDER BY v.id, r.received_at DESC`,
      [ids],
    );
    for (const row of inbound.rows) out.set(row.id, { direction: 'in', kind: row.kind, text: row.text, at: row.at.getTime() });
    const outbound = await client.query<{ id: string; kind: string; text: string | null; at: Date }>(
      `SELECT DISTINCT ON (v.id) v.id, m.kind, m.body AS text, m.created_at AS at FROM messaging.conversations v
         JOIN messaging.messages m ON m.brand_id = v.brand_id AND m.channel = v.channel AND m.to_phone = v.phone AND m.kind IN ('campaign', 'reply') AND m.status <> 'blocked'
        WHERE v.id = ANY($1::uuid[]) ORDER BY v.id, m.created_at DESC`,
      [ids],
    );
    for (const row of outbound.rows) {
      const existing = out.get(row.id);
      if (!existing || existing.at < row.at.getTime()) out.set(row.id, { direction: 'out', kind: row.kind, text: row.text, at: row.at.getTime() });
    }
    return new Map([...out].map(([key, { at: _at, ...value }]) => [key, value]));
  }

  /** Replies, our messages and the notes, oldest first (the last 150). */
  private async thread(client: pg.PoolClient, row: ConversationRow, seeText: boolean): Promise<ThreadItem[]> {
    const inbound = await client.query<{ id: string; kind: string; text: string | null; button_payload: string | null; media_type: string | null; keyword: string | null; at: Date }>(
      `SELECT id, kind, text, button_payload, media_type, keyword, received_at AS at FROM messaging.inbound_messages
        WHERE brand_id = $1 AND channel = $2 AND from_phone = $3 ORDER BY received_at DESC LIMIT 150`,
      [row.brand_id, row.channel, row.phone],
    );
    const outbound = await client.query<{
      id: string;
      kind: string;
      body: string | null;
      status: string;
      failure: string | null;
      compliance: { reasons?: { code: string; outcome: string }[] };
      by: string | null;
      broadcast_id: string | null;
      broadcast_name: string | null;
      template_name: string | null;
      at: Date;
    }>(
      `SELECT m.id, m.kind, m.body, m.status, m.failure, m.compliance, u.name AS by, m.broadcast_id, br.name AS broadcast_name, i.name AS template_name, m.created_at AS at
         FROM messaging.messages m
         LEFT JOIN identity.users u ON u.id = m.created_by
         LEFT JOIN messaging.broadcasts br ON br.id = m.broadcast_id
         LEFT JOIN content.items i ON i.id = br.template_id
        WHERE m.brand_id = $1 AND m.channel = $2 AND m.to_phone = $3 AND (m.kind = 'reply' OR (m.kind = 'campaign' AND m.status <> 'blocked'))
        ORDER BY m.created_at DESC LIMIT 150`,
      [row.brand_id, row.channel, row.phone],
    );
    const notes = await client.query<{ id: string; text: string; author_name: string; created_at: Date }>(
      'SELECT id, text, author_name, created_at FROM messaging.conversation_notes WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 100',
      [row.id],
    );
    const items: ThreadItem[] = [
      ...inbound.rows.map((item) => ({
        type: 'in' as const,
        id: item.id,
        at: item.at.toISOString(),
        kind: item.kind,
        text: seeText ? (item.text ?? item.button_payload) : null,
        mediaType: item.media_type,
        keyword: item.keyword,
      })),
      ...outbound.rows.map((item) => ({
        type: 'out' as const,
        id: item.id,
        at: item.at.toISOString(),
        kind: item.kind,
        text: seeText ? item.body : null,
        status: item.status,
        failure: item.failure,
        reasons: (item.compliance.reasons ?? []).filter((reason) => reason.outcome === 'block').map((reason) => reason.code),
        by: item.by,
        broadcast: item.broadcast_id ? { id: item.broadcast_id, name: item.broadcast_name ?? '' } : null,
        template: item.template_name,
      })),
      ...notes.rows.map((item) => ({ type: 'note' as const, id: item.id, at: item.created_at.toISOString(), text: seeText ? item.text : null, by: item.author_name })),
    ];
    return items.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).slice(-150);
  }

  // ------------------------------------------------------------ working on it

  /** { userId } (or null: unassigned). */
  async assign(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const { userId } = objectWithOnly(body, ['userId']);
    if (userId !== null && (typeof userId !== 'string' || !isUuid(userId))) throw ApiError.invalidFields([{ field: 'userId', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      let name: string | null = null;
      if (userId) {
        // Agency members may only take it themselves (they do not see the company's people).
        if (company.brandIds !== null && userId !== company.userId) throw ApiError.invalidFields([{ field: 'userId', code: 'invalid_choice' }]);
        const found = await client.query<{ name: string }>(
          `SELECT u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.user_id = $1 AND m.role IN ('owner', 'marketing_manager', 'marketer', 'agency')`,
          [userId],
        );
        if (!found.rows[0]) throw ApiError.invalidFields([{ field: 'userId', code: 'invalid_choice' }]);
        name = found.rows[0].name;
      }
      await client.query('UPDATE messaging.conversations SET assigned_to = $2, assigned_name = $3, updated_at = now() WHERE id = $1', [row.id, userId, name]);
      await this.audit.record(client, {
        action: 'assign',
        record: { type: 'conversation', id: row.id, label: `${row.channel} · ${maskPhone(row.phone)}` },
        before: { assignedTo: row.assigned_name },
        after: { assignedTo: name },
      });
    });
    return this.get(company, id);
  }

  /** { text }: an internal note (never sent to the person). */
  async addNote(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const { text } = objectWithOnly(body, ['text']);
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean || clean.length > 2000) throw ApiError.invalidFields([{ field: 'text', code: clean ? 'field_too_long' : 'field_required' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const { rows } = await client.query<{ id: string }>('INSERT INTO messaging.conversation_notes (conversation_id, text, author_id, author_name) VALUES ($1, $2, $3, $4) RETURNING id', [row.id, clean, company.userId, company.userName]);
      await client.query('UPDATE messaging.conversations SET updated_at = now() WHERE id = $1', [row.id]);
      // The note's words may name the person: the log keeps that a note was written, not what.
      await this.audit.record(client, { action: 'create', record: { type: 'conversation', id: row.id, label: `${row.channel} · ${maskPhone(row.phone)}` }, after: { note: rows[0]!.id, length: clean.length } });
    });
    return this.get(company, id);
  }

  /** { tags: [...] }: the whole set. */
  async setTags(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const { tags } = objectWithOnly(body, ['tags']);
    const clean = cleanTags(tags);
    if (!clean) throw ApiError.invalidFields([{ field: 'tags', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      await client.query('UPDATE messaging.conversations SET tags = $2, updated_at = now() WHERE id = $1', [row.id, clean]);
      await this.audit.record(client, { action: 'update', record: { type: 'conversation', id: row.id, label: `${row.channel} · ${maskPhone(row.phone)}` }, before: { tags: row.tags.join(', ') }, after: { tags: clean.join(', ') } });
    });
    return this.get(company, id);
  }

  async setStatus(company: CompanyContext, id: string, status: 'open' | 'closed') {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === status) return;
      await client.query(
        `UPDATE messaging.conversations SET status = $2, closed_at = CASE WHEN $2 = 'closed' THEN now() END, closed_by_name = CASE WHEN $2 = 'closed' THEN $3 END, updated_at = now() WHERE id = $1`,
        [row.id, status, company.userName],
      );
      await this.audit.record(client, {
        action: status === 'closed' ? 'close' : 'reopen',
        record: { type: 'conversation', id: row.id, label: `${row.channel} · ${maskPhone(row.phone)}` },
        before: { status: row.status },
        after: { status },
      });
    });
    return this.get(company, id);
  }

  // ------------------------------------------------------------ replying

  /** What a reply may use: WhatsApp templates approved at Meta (outside the window), SMS DLT templates. */
  async replyOptions(company: CompanyContext, id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const country = await this.country(client);
      const window = row.channel === 'whatsapp' ? serviceWindow(row.last_inbound_at, now) : null;
      if (row.channel === 'whatsapp') {
        const { rows } = await client.query<{ meta_name: string; language: string; category: string; meta_category: string | null; item_name: string; body: { body?: string } }>(
          `SELECT s.meta_name, s.language, s.category, s.meta_category, i.name AS item_name, v.body
             FROM messaging.whatsapp_template_submissions s JOIN content.items i ON i.id = s.item_id
             JOIN content.item_versions v ON v.item_id = s.item_id AND v.version = s.version
            WHERE s.brand_id = $1 AND s.status = 'approved' ORDER BY i.name, s.language`,
          [row.brand_id],
        );
        return {
          channel: row.channel,
          window,
          category: replyCategory('whatsapp', this.packs.get(country)),
          templates: rows.map((item) => ({ name: item.meta_name, language: item.language, category: item.meta_category ?? item.category, label: item.item_name, text: item.body.body ?? '' })),
          dltTemplates: [],
        };
      }
      const { rows } = await client.query<{ id: string; name: string; dlt_template_id: string; dlt_template_text: string }>(
        `SELECT i.id, i.name, i.dlt_template_id, i.dlt_template_text FROM content.items i
          WHERE i.brand_id = $1 AND i.channel = 'sms' AND i.dlt_template_id IS NOT NULL AND i.dlt_template_text IS NOT NULL
            AND EXISTS (SELECT 1 FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved') ORDER BY i.name`,
        [row.brand_id],
      );
      return {
        channel: row.channel,
        window: null,
        category: replyCategory('sms', this.packs.get(country)),
        templates: [],
        dltTemplates: rows.map((item) => ({ id: item.dlt_template_id, label: item.name, text: item.dlt_template_text })),
        dltRequired: country === 'IN',
      };
    });
  }

  /**
   * { text } (WhatsApp inside the window, or SMS), { template, language } (an approved WhatsApp
   * template: the only way outside the window), SMS: { text, dltTemplateId } in India. Sent through
   * the Compliance guard and the brand's providers; the answer says what happened.
   */
  async reply(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'sends:send') || !can(company, 'contacts:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['text', 'template', 'language', 'dltTemplateId']);
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const country = await this.country(client);
      const pack = this.packs.get(country);
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      if (row.channel === 'whatsapp' && typeof input.template === 'string' && input.template) {
        // An approved template, filled with the person's own values.
        const templateLanguage = typeof input.language === 'string' && /^[a-z]{2}(_[A-Z]{2})?$/.test(input.language) ? input.language : (row.contact_language ?? 'en');
        const stored = await this.templates.forSend(client, row.brand_id, input.template, templateLanguage);
        if (!stored || stored.status !== 'approved') throw new ApiError(409, 'conversation_template_not_approved');
        const version = await client.query<{ body: { body?: string } }>(
          `SELECT v.body FROM messaging.whatsapp_template_submissions s JOIN content.item_versions v ON v.item_id = s.item_id AND v.version = s.version WHERE s.brand_id = $1 AND s.meta_name = $2 AND s.language = $3 AND s.status = 'approved' LIMIT 1`,
          [row.brand_id, input.template, templateLanguage],
        );
        const values = await this.valuesFor(client, row, templateLanguage);
        const ordered = [...(stored.mapping.body ?? [])].sort((a, b) => a.position - b.position);
        const parameters = ordered.map((item) => values[item.variable] ?? '');
        // CW-4: Meta refuses empty parameters; a reply never goes with a variable left blank (offer values belong in a broadcast).
        const blank = [...new Set(ordered.filter((item) => !(values[item.variable] ?? '').trim()).map((item) => item.variable))];
        if (blank.length) throw new ApiError(409, 'conversation_template_values_missing', blank.map((variable) => ({ field: `template.${variable}`, code: 'field_required' as const })));
        return {
          row,
          request: {
            category: (stored.whatsappCategory ?? 'utility') as Category,
            text: renderText(version.rows[0]?.body.body ?? '', values),
            language: templateLanguage,
            template: { ...stored, parameters } as GuardTemplate & { name: string; parameters: string[] },
            dltTemplateId: null,
          },
        };
      }
      if (!text || text.length > 4096) throw ApiError.invalidFields([{ field: 'text', code: text ? 'field_too_long' : 'field_required' }]);
      if (row.channel === 'whatsapp') {
        // WD-54: free-form only inside the 24-hour customer service window.
        if (!serviceWindow(row.last_inbound_at, now).open) throw new ApiError(409, 'conversation_window_closed');
        return { row, request: { category: replyCategory('whatsapp', pack), text, language: row.contact_language ?? null, template: null, dltTemplateId: null } };
      }
      // SMS: India sends only on a DLT-registered template; the words must match its wording (the guard checks).
      let template: (GuardTemplate & { parameters: string[] }) | null = null;
      let dltTemplateId: string | null = null;
      if (typeof input.dltTemplateId === 'string' && input.dltTemplateId) {
        const found = await client.query<{ id: string; dlt_template_text: string; category: string }>(
          `SELECT i.id, i.dlt_template_text, i.category FROM content.items i WHERE i.brand_id = $1 AND i.channel = 'sms' AND i.dlt_template_id = $2
              AND EXISTS (SELECT 1 FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved') LIMIT 1`,
          [row.brand_id, input.dltTemplateId],
        );
        if (!found.rows[0]) throw ApiError.invalidFields([{ field: 'dltTemplateId', code: 'invalid_choice' }]);
        dltTemplateId = input.dltTemplateId;
        // MF-1: with the template's own category, so a promotional DLT template cannot go as a service reply.
        template = { id: found.rows[0].id, status: 'approved', dltTemplateId, dltText: found.rows[0].dlt_template_text, category: found.rows[0].category as GuardTemplate['category'], parameters: [] };
      }
      return { row, request: { category: replyCategory('sms', pack), text, language: row.contact_language ?? null, template, dltTemplateId } };
    });

    const { row, request } = prepared;
    const result: SendResult = await this.sender.send(
      company.tenantId,
      {
        brandId: row.brand_id,
        channel: row.channel,
        category: request.category,
        kind: 'reply',
        contactId: row.contact_id,
        phone: row.contact_id ? null : row.phone,
        text: request.text,
        language: request.language,
        template: request.template,
        dltTemplateId: request.dltTemplateId,
        campaignId: null,
      },
      company.userId,
      language,
      now,
    );
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query('UPDATE messaging.messages SET body = $2, conversation_id = $3 WHERE id = $1', [result.messageId, request.text.slice(0, 4096), row.id]);
      if (result.status === 'sent') {
        await client.query(`UPDATE messaging.conversations SET last_outbound_at = $2, last_message_at = greatest(last_message_at, $2), unread = 0, updated_at = now() WHERE id = $1`, [row.id, now]);
        for (const hook of this.replyHooks) await hook(client, { contactId: row.contact_id, brandId: row.brand_id, channel: row.channel, by: company.userName, now });
      }
    });
    return {
      result: {
        messageId: result.messageId,
        status: result.status,
        failure: result.failure,
        decision: result.compliance.decision,
        reasons: result.compliance.reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome, message: reason.message })),
        cost: result.cost,
      },
      conversation: await this.get(company, id, now),
    };
  }

  /** The variable values of the conversation's person (the sample person when the number is unknown). */
  private async valuesFor(client: pg.PoolClient, row: ConversationRow, language: string): Promise<Partial<Record<VariableName, string>>> {
    const lang = (['en', 'ar', 'hi'].includes(language.slice(0, 2)) ? language.slice(0, 2) : 'en') as Language;
    const base: Partial<Record<VariableName, string>> = sampleValues(lang, row.brand_name);
    if (row.contact_id) {
      const { rows } = await client.query<{ first_name: string | null; last_name: string | null; display_name: string; company_name: string | null; city: string | null }>(
        'SELECT first_name, last_name, display_name, company_name, city FROM contacts.contacts WHERE id = $1',
        [row.contact_id],
      );
      const person = rows[0];
      if (person) Object.assign(base, { first_name: person.first_name ?? '', last_name: person.last_name ?? '', name: person.display_name, company: person.company_name ?? '', city: person.city ?? '' });
    }
    return { ...base, brand_name: row.brand_name, offer_code: '', offer_end_date: '', store_link: '', unsubscribe_link: '', preferences_link: '' };
  }

  private async country(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
  }

  // ------------------------------------------------------------ the AI draft

  /**
   * POST …/draft: the Content agent's reply in the brand voice, from the last messages (masked
   * before the model sees them, whatever the company's redaction setting). A suggestion only: the
   * person edits and sends it; nothing is saved or sent here (WD-55).
   */
  async draft(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'sends:send') || !can(company, 'agents:use') || !can(company, 'contacts:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['language']);
    const lang: Language = input.language === 'ar' || input.language === 'hi' || input.language === 'en' ? input.language : language;
    const { row, items } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.row(client, company, id);
      return { row: found, items: await this.thread(client, found, true) };
    });
    const messages = items.filter((item) => item.type !== 'note' && item.text).slice(-12);
    if (!messages.some((item) => item.type === 'in')) throw new ApiError(409, 'conversation_nothing_to_answer');
    await this.agents.ensureFeature(company, 'content', 'conversations.draft');
    const names = [row.contact_name, row.contact_first_name].filter((name): name is string => Boolean(name && name !== 'erased'));
    const redactor = new Redactor(names);
    const transcript = messages.map((item) => `${item.type === 'in' ? 'Customer' : 'Us'}: ${redactor.redact(String(item.text).slice(0, 500))}`).join('\n');
    const lastCustomer = redactor.redact(String([...messages].reverse().find((item) => item.type === 'in')?.text ?? '').slice(0, 500));
    const window = row.channel === 'whatsapp' ? serviceWindow(row.last_inbound_at, now) : null;
    const voice = await this.voice.promptFor(company, row.brand_id, lang).catch(() => '');
    const answer = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'content',
      purpose: 'suggest.conversation_reply',
      system: `${DRAFT_SYSTEM}\nWrite in ${LANGUAGE_NAMES[lang]} (${lang}). Channel: ${row.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}.${voice ? `\n${voice}` : ''}`,
      messages: [{ role: 'user', content: 'Draft our reply to the customer\'s latest message.' }],
      data: [{ label: 'conversation', text: transcript }],
      knownNames: names,
      json: true,
      schema: { type: 'object', properties: { reply: { type: 'string' }, confidence: { type: 'number' }, reasons: { type: 'array', items: { type: 'object' } } }, required: ['reply', 'confidence'] },
      validate: (value: unknown) => typeof value === 'object' && value !== null && typeof (value as { reply?: unknown }).reply === 'string' && (value as { reply: string }).reply.trim().length > 0,
      maxTokens: 400,
      meta: { facts: { lastCustomer, language: lang, channel: row.channel, brand: row.brand_name, windowOpen: window?.open ?? null } },
    });
    const json = answer.json as { reply: string; confidence?: unknown; reasons?: unknown };
    const reasons = (Array.isArray(json.reasons) ? json.reasons : [])
      .map((reason) => (reason as { code?: unknown })?.code)
      .filter((code): code is (typeof DRAFT_REASONS)[number] => (DRAFT_REASONS as readonly unknown[]).includes(code))
      .slice(0, 4);
    if (window && !window.open && !reasons.includes('window_closed')) reasons.push('window_closed');
    const confidence = typeof json.confidence === 'number' && Number.isFinite(json.confidence) ? Math.min(1, Math.max(0, Math.round(json.confidence * 100) / 100)) : 0.5;
    return {
      text: redactor.restore(json.reply.trim()).slice(0, 1000),
      language: lang,
      confidence: String(confidence),
      reasons,
      callId: answer.callId,
      agentName: 'Content agent',
      window,
    };
  }

  // ------------------------------------------------------------ leads and tasks

  /** { kind: lead | task, title, note?, dueOn?, ownerId? } → built-in or WHIN-CRM (when linked). */
  async createRecord(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['kind', 'title', 'note', 'dueOn', 'ownerId']);
    const problems = [];
    if (!(RECORD_KINDS as readonly unknown[]).includes(input.kind)) problems.push({ field: 'kind', code: 'invalid_choice' as const });
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > 200) problems.push({ field: 'title', code: title ? ('field_too_long' as const) : ('field_required' as const) });
    const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null;
    if (note && note.length > 2000) problems.push({ field: 'note', code: 'field_too_long' as const });
    const dueOn = typeof input.dueOn === 'string' && input.dueOn ? input.dueOn : null;
    if (dueOn && (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn) || Number.isNaN(Date.parse(`${dueOn}T00:00:00Z`)))) problems.push({ field: 'dueOn', code: 'field_invalid' as const });
    if (input.ownerId !== undefined && input.ownerId !== null && (typeof input.ownerId !== 'string' || !isUuid(input.ownerId))) problems.push({ field: 'ownerId', code: 'field_invalid' as const });
    if (problems.length) throw ApiError.invalidFields(problems);
    const { row, owner } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.row(client, company, id);
      const ownerId = typeof input.ownerId === 'string' ? input.ownerId : company.userId;
      if (company.brandIds !== null && ownerId !== company.userId) throw ApiError.invalidFields([{ field: 'ownerId', code: 'invalid_choice' }]);
      const person = await client.query<{ id: string; name: string; email: string }>(`SELECT u.id, u.name, u.email FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.user_id = $1 AND m.role <> 'viewer'`, [ownerId]);
      if (!person.rows[0]) throw ApiError.invalidFields([{ field: 'ownerId', code: 'invalid_choice' }]);
      return { row: found, owner: person.rows[0] };
    });
    await this.pipeline.create(company, { kind: input.kind as RecordKind, brandId: row.brand_id, contactId: row.contact_id, conversationId: row.id, title, note, owner, dueOn });
    return this.get(company, id);
  }
}
