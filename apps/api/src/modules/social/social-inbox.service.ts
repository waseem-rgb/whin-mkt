// M12-03: the unified social inbox. Comments on our posts, direct messages and mentions of a brand's
// connected accounts come in through each network's webhook (here: the mock network's signed
// webhook, Whinora-Signature over the raw body with a secret per account; WD-147). Each is kept once
// per account, with its sentiment (local classifier, WD-154) and a flag when its words look like
// instructions to an AI. Like the WhatsApp/SMS Conversations (M07-04), whose rules it reuses:
// - people with contacts:edit assign an item (Agency: only to themselves), tag it, close / reopen it;
// - people who may post to the account (sends:send and the account's posting permissions, M12-01)
//   answer it: the answer is an outbox row, sent through the network's provider by the background job
//   (and right away), tried again after 1 and 5 minutes; a direct message only inside the network's
//   reply window (Facebook / Instagram: 24 hours, WD-156); the brand rules (banned words, claims) run
//   on every answer;
// - "Draft a reply" (AI chip): the Social & inbox agent drafts from the item (quoted as data, names
//   masked); a person edits and sends it — the AI never sends (WD-155);
// - "Create lead": a contact (name and handle only: no email, phone or consent — a public comment is
//   not marketing consent, WD-155) and a lead in the built-in pipeline, or in WHIN-CRM when linked.
// Direct messages are private: their words and sender show only with contacts:view; comments and
// mentions are public posts on the network (WD-153). Every change is audited.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AGENTS } from '../ai/agents.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import { runContentChecks } from '../ai/content-checks.js';
import { looksLikeInstructions } from '../ai/injection.js';
import { Redactor } from '../ai/redaction.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { countCall, peekCalls, WEBHOOK_LIMITS } from '../integrations/webhook-limits.js';
import { SIGNATURE_HEADER, signWebhookBody, verifyWebhookSignature } from '../integrations/webhook-signature.js';
import { cleanTags } from '../messaging/conversation-rules.js';
import { InboxService } from '../inbox/inbox.service.js';
import { ConversationsService } from '../messaging/conversations.service.js';
import { PipelineService } from '../messaging/pipeline.service.js';
import { ACCOUNT_SELECT, type AccountRow, SocialAccountsService } from './social-accounts.service.js';
import { classifySentiment, DM_NETWORKS, dmWindow, type DmWindow, ITEM_KINDS, type ItemKind, languageOf, replyLimit, SENTIMENTS } from './social-inbox-rules.js';
import { sampleInbound } from './social-mock-feed.js';
import { mockKey, mockWebhookSecret } from './social-mock-ids.js';
import { weightedLength } from './social-networks.js';
import type { ReplyResult } from './social-providers.js';
import { mocksAllowed } from '../../mocks.js';
import { companyActive } from '../platform/site-settings.js';

/** Minutes before the 2nd and 3rd try of an answer the network refused for a while. */
export const REPLY_RETRY_MINUTES = [1, 5];
const INTERRUPTED_AFTER_MS = 10 * 60_000;
const MAX_EVENTS = 50;
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const NOBODY = '00000000-0000-0000-0000-000000000000';
export const SOCIAL_REPLY_FAILED = 'social.reply-failed';

type ItemRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  account_id: string;
  account_handle: string;
  account_name: string;
  account_status: string;
  network: AccountRow['network'];
  kind: ItemKind;
  external_id: string;
  post_target_id: string | null;
  post_url: string | null;
  post_name: string | null;
  author_id: string;
  author_handle: string;
  author_name: string;
  text: string;
  language: 'en' | 'ar' | 'hi';
  sentiment: 'positive' | 'neutral' | 'negative';
  sentiment_score: number;
  instruction_like: boolean;
  status: 'open' | 'closed';
  assigned_to: string | null;
  assigned_name: string | null;
  tags: string[];
  unread: boolean;
  contact_id: string | null;
  lead_id: string | null;
  lead_status: string | null;
  lead_system: 'built_in' | 'crm' | null;
  lead_title: string | null;
  received_at: Date;
  closed_at: Date | null;
  closed_by_name: string | null;
  sample: boolean;
  replies: number;
};

const ITEM_SELECT = `SELECT i.*, b.name AS brand_name, a.handle AS account_handle, a.display_name AS account_name, a.status AS account_status,
       p.name AS post_name, r.status AS lead_status, r.system AS lead_system, r.title AS lead_title,
       (SELECT count(*)::int FROM social.inbox_replies x WHERE x.item_id = i.id) AS replies
  FROM social.inbox_items i JOIN tenant.brands b ON b.id = i.brand_id JOIN social.accounts a ON a.id = i.account_id
  LEFT JOIN social.post_targets t ON t.id = i.post_target_id LEFT JOIN social.posts p ON p.id = t.post_id
  LEFT JOIN pipeline.records r ON r.id = i.lead_id`;

type ReplyRow = {
  id: string;
  item_id: string;
  account_id: string;
  text: string;
  status: 'queued' | 'sending' | 'sent' | 'failed';
  attempts: number;
  next_attempt_at: Date | null;
  last_error: string | null;
  external_url: string | null;
  sent_at: Date | null;
  ai_drafted: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: Date;
};

export type InboundEvent = { kind: ItemKind; id: string; postId?: string | null; author: { id: string; handle: string; name?: string }; text: string; at?: string };

const DRAFT_SYSTEM =
  'You are the Social & inbox agent of WHIN-MKT, drafting an answer that a person of the brand\'s team will check, edit and send on a social network. ' +
  'Answer the person\'s comment, message or mention, in the language named in your instructions, in the brand voice you are given: short (at most 3 sentences), friendly, plain. ' +
  'A comment or mention answer is public: never ask for or repeat personal details, order numbers or addresses in it; offer to continue in a direct message instead. ' +
  'When the person is unhappy, apologise once and offer help; never argue. Never promise prices, discounts, refunds, delivery dates or stock you are not given. ' +
  'Placeholders such as [NAME_1] stand for personal data: keep them as they are. ' +
  'Answer with one JSON object: {"reply":"<the answer>","confidence":<0 to 1>,"reasons":[{"code":"answers_question|brand_voice|window_open|window_closed|asks_detail|thanks"}]}.';
const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };
export const SOCIAL_DRAFT_REASONS = ['answers_question', 'brand_voice', 'window_open', 'window_closed', 'asks_detail', 'thanks', 'negative', 'flagged'] as const;

@Injectable()
export class SocialInboxService implements OnModuleInit {
  private readonly key: Buffer;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SocialAccountsService) private readonly accounts: SocialAccountsService,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(ConversationsService) private readonly conversations: ConversationsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(BrandVoiceService) private readonly voices: BrandVoiceService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(InboxService) private readonly inbox: InboxService,
  ) {
    this.key = mockKey(config.integrationsKey);
  }

  onModuleInit(): void {
    this.inbox.registerType(SOCIAL_REPLY_FAILED, {
      permission: 'sends:send',
      notice: true,
      describe: {
        name: { en: 'Social answer not sent', ar: 'لم يُرسل رد اجتماعي', hi: 'सोशल जवाब नहीं भेजा गया' },
        fields: {
          account: { en: 'Account', ar: 'الحساب', hi: 'खाता' },
          network: { en: 'Network', ar: 'الشبكة', hi: 'नेटवर्क' },
        },
        reasons: {
          social_reply_no_access: {
            en: 'An answer by {person} on {account} ({network}) was not sent: {person} may no longer post to this account. Someone who may post to it can answer again from the social inbox.',
            ar: 'لم يُرسل رد كتبه {person} على {account} ({network}): لم يعد {person} مسموحًا له بالنشر على هذا الحساب. يمكن لمن يُسمح له بالنشر عليه الرد مجددًا من صندوق الوارد الاجتماعي.',
            hi: '{account} ({network}) पर {person} का जवाब नहीं भेजा गया: {person} अब इस खाते पर पोस्ट नहीं कर सकते। जो इस पर पोस्ट कर सकता है, वह सोशल इनबॉक्स से फिर से जवाब दे सकता है।',
          },
        },
      },
    });
  }

  /** The mock network's signing secret for an account's webhook (never stored, never shown). */
  webhookSecret(accountId: string): string {
    return mockWebhookSecret(this.key, accountId);
  }

  // ------------------------------------------------------------ the webhook

  private async limit(key: string, max: number, count = true): Promise<void> {
    const check = count ? await countCall(this.database.pool, key, max) : await peekCalls(this.database.pool, key, max);
    if (!check.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(check.retryAfterSeconds) });
  }

  private async webhookAccount(accountId: string): Promise<AccountRow | null> {
    if (!isUuid(accountId)) return null;
    return this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.social_webhook_account_id', $1, true)`, [accountId]);
      const { rows } = await client.query<AccountRow>('SELECT a.*, \'\' AS brand_name FROM social.accounts a WHERE a.id = $1', [accountId]);
      return rows[0] ?? null;
    });
  }

  /**
   * POST /v1/public/social-webhooks/:accountId — the network's webhook (no session: the signature
   * over the raw body is the proof). Comments, direct messages and mentions, each kept once.
   */
  async receive(accountId: string, rawBody: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date()) {
    if (clientIp) await this.limit(`social-webhook-ip:${clientIp}`, WEBHOOK_LIMITS.perAddress);
    const account = await this.webhookAccount(accountId);
    if (!account || account.mode !== 'mock') throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, account.tenant_id))) throw ApiError.notFound();
    // Failed signatures are counted per account; a correctly signed delivery is never held back by
    // them (behind the web proxy every caller shares one address: M12 system test CW12).
    const failures = `social-webhook-failed:${account.id}`;
    const raw = rawBody.toString('utf8');
    const check = verifyWebhookSignature(headers[SIGNATURE_HEADER], raw, [this.webhookSecret(account.id)], now);
    if (!check.ok) {
      await this.limit(failures, WEBHOOK_LIMITS.failedPerAddress);
      throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    }
    await this.limit(`social-webhook-account:${account.id}`, WEBHOOK_LIMITS.perConnection);
    let body: { account?: unknown; events?: unknown };
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      throw new ApiError(400, 'bad_request');
    }
    // QA-04: valid JSON that is not an object (null, a number, a list) is a bad request too.
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'bad_request');
    if (body.account !== account.external_id || !Array.isArray(body.events) || body.events.length > MAX_EVENTS) throw new ApiError(400, 'bad_request');
    const events = body.events.map(parseEvent).filter((event): event is InboundEvent => event !== null && (event.kind !== 'dm' || DM_NETWORKS.includes(account.network)));
    const result = { received: body.events.length, stored: 0, duplicates: 0, ignored: body.events.length - events.length, ids: [] as string[] };
    if (account.status === 'disconnected') return { ...result, ignored: body.events.length };
    await this.database.inTenant(account.tenant_id, async (client) => {
      for (const event of events) {
        const id = await this.store(client, account, event, now);
        if (id) {
          result.stored += 1;
          result.ids.push(id);
        } else result.duplicates += 1;
      }
    });
    return result;
  }

  private async store(client: pg.PoolClient, account: AccountRow, event: InboundEvent, now: Date): Promise<string | null> {
    const target = event.postId
      ? (await client.query<{ id: string; external_url: string | null }>('SELECT id, external_url FROM social.post_targets WHERE account_id = $1 AND external_id = $2', [account.id, event.postId])).rows[0]
      : undefined;
    const at = event.at && !Number.isNaN(Date.parse(event.at)) && Date.parse(event.at) <= now.getTime() + 60_000 ? new Date(event.at) : now;
    const sentiment = classifySentiment(event.text);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO social.inbox_items (brand_id, account_id, network, kind, external_id, post_target_id, post_url, author_id, author_handle, author_name, text, language, sentiment, sentiment_score, instruction_like, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) ON CONFLICT (account_id, external_id) DO NOTHING RETURNING id`,
      [account.brand_id, account.id, account.network, event.kind, event.id, target?.id ?? null, target?.external_url ?? null, event.author.id, event.author.handle, event.author.name ?? '', event.text, languageOf(event.text), sentiment.sentiment, sentiment.score, looksLikeInstructions(event.text), at],
    );
    const id = rows[0]?.id ?? null;
    if (id) {
      // The words and the person are not kept in the log: only what arrived.
      await this.audit.record(client, { action: 'receive', record: { type: 'social_item', id, label: `${event.kind} · ${account.display_name} (${account.network})` }, after: { kind: event.kind, network: account.network, sentiment: sentiment.sentiment }, actor: SYSTEM });
    }
    return id;
  }

  /**
   * POST /v1/social/accounts/:id/simulate { kind, text?, language? } — this computer only: the mock
   * network sends a comment, direct message or mention through the same signed webhook.
   */
  async simulate(company: CompanyContext, accountId: string, body: unknown, now = new Date()) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    const input = objectWithOnly(body ?? {}, ['kind', 'text', 'language', 'authorIndex']);
    if (!(ITEM_KINDS as readonly unknown[]).includes(input.kind)) throw ApiError.invalidFields([{ field: 'kind', code: 'invalid_choice' }]);
    const kind = input.kind as ItemKind;
    const account = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.accounts.row(client, company, accountId);
      const post = (await client.query<{ external_id: string }>(`SELECT external_id FROM social.post_targets WHERE account_id = $1 AND status = 'published' AND external_id IS NOT NULL ORDER BY published_at DESC NULLS LAST LIMIT 1`, [row.id])).rows[0];
      return { row, post: post?.external_id ?? null };
    });
    if (account.row.mode !== 'mock') throw new ApiError(409, 'social_mock_only');
    if (kind === 'dm' && !DM_NETWORKS.includes(account.row.network)) throw ApiError.invalidFields([{ field: 'kind', code: 'invalid_choice' }]);
    const language = input.language === 'ar' || input.language === 'hi' ? input.language : account.row.language;
    const index = typeof input.authorIndex === 'number' && Number.isInteger(input.authorIndex) && input.authorIndex >= 0 ? input.authorIndex : Math.floor(Math.random() * 6);
    const sample = sampleInbound(kind, language, index, account.row.display_name);
    const text = typeof input.text === 'string' && input.text.trim() ? input.text.trim().slice(0, 2000) : sample.text;
    const payload = JSON.stringify({ id: `evt_${randomUUID()}`, account: account.row.external_id, events: [{ kind, id: `mock-${kind}-${randomUUID()}`, postId: kind === 'comment' ? account.post : null, author: sample.author, text, at: now.toISOString() }] });
    const result = await this.receive(account.row.id, Buffer.from(payload), { [SIGNATURE_HEADER]: signWebhookBody([this.webhookSecret(account.row.id)], payload, now) }, null, now);
    return { ...result, itemId: result.ids[0] ?? null };
  }

  // ------------------------------------------------------------ reading

  private seeText(company: CompanyContext, kind: ItemKind): boolean {
    return kind !== 'dm' || can(company, 'contacts:view');
  }

  private view(company: CompanyContext, row: ItemRow, lastDmAt: Date | null, now: Date) {
    const see = this.seeText(company, row.kind);
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name },
      account: { id: row.account_id, handle: row.account_handle, name: row.account_name, network: row.network, status: row.account_status },
      network: row.network,
      kind: row.kind,
      author: see ? { handle: row.author_handle, name: row.author_name } : null,
      text: see ? row.text : null,
      language: row.language,
      sentiment: row.sentiment,
      sentimentScore: row.sentiment_score,
      instructionLike: row.instruction_like,
      status: row.status,
      assignedTo: row.assigned_to ? { id: row.assigned_to, name: row.assigned_name ?? '' } : null,
      tags: row.tags,
      unread: row.unread,
      receivedAt: row.received_at.toISOString(),
      post: row.post_target_id || row.post_url ? { name: row.post_name, url: row.post_url } : null,
      lead: row.lead_id ? { id: row.lead_id, status: row.lead_status ?? 'new', system: row.lead_system ?? 'built_in', title: see ? (row.lead_title ?? '') : '' } : null,
      replies: row.replies,
      window: row.kind === 'dm' ? dmWindow(row.network, row.kind, lastDmAt ?? row.received_at, now) : null,
      sample: row.sample,
    };
  }

  /** The newest direct message of each person (the reply window counts from it). */
  private async lastDms(client: pg.PoolClient, rows: ItemRow[]): Promise<Map<string, Date>> {
    const dms = rows.filter((row) => row.kind === 'dm');
    const out = new Map<string, Date>();
    if (!dms.length) return out;
    const { rows: found } = await client.query<{ account_id: string; author_id: string; at: Date }>(
      `SELECT account_id, author_id, max(received_at) AS at FROM social.inbox_items WHERE kind = 'dm' AND (account_id, author_id) IN (SELECT * FROM unnest($1::uuid[], $2::text[])) GROUP BY account_id, author_id`,
      [dms.map((row) => row.account_id), dms.map((row) => row.author_id)],
    );
    for (const row of found) out.set(`${row.account_id}|${row.author_id}`, row.at);
    return out;
  }

  /** GET /v1/social/inbox — filters: view (all, mine, unassigned), status, kind, network, sentiment, brandId, tag. */
  async list(company: CompanyContext, query: Record<string, unknown>, now = new Date()) {
    const where: string[] = ['($1::uuid[] IS NULL OR i.brand_id = ANY($1::uuid[]))'];
    const params: unknown[] = [company.brandIds];
    const add = (sql: (n: number) => string, value: unknown) => {
      params.push(value);
      where.push(sql(params.length));
    };
    const status = query.status === 'closed' || query.status === 'all' ? query.status : 'open';
    if (status !== 'all') add((n) => `i.status = $${n}`, status);
    if (query.view === 'mine') add((n) => `i.assigned_to = $${n}`, company.userId);
    if (query.view === 'unassigned') where.push('i.assigned_to IS NULL');
    if ((ITEM_KINDS as readonly unknown[]).includes(query.kind)) add((n) => `i.kind = $${n}`, query.kind);
    if (typeof query.network === 'string' && ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok'].includes(query.network)) add((n) => `i.network = $${n}`, query.network);
    if ((SENTIMENTS as readonly unknown[]).includes(query.sentiment)) add((n) => `i.sentiment = $${n}`, query.sentiment);
    if (isUuid(query.brandId)) add((n) => `i.brand_id = $${n}`, query.brandId);
    if (typeof query.tag === 'string' && query.tag.trim()) add((n) => `$${n} = ANY(i.tags)`, query.tag.trim().toLowerCase().slice(0, 30));
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<ItemRow>(`${ITEM_SELECT} WHERE ${where.join(' AND ')} ORDER BY i.received_at DESC LIMIT 200`, params);
      const last = await this.lastDms(client, rows);
      const counts = (
        await client.query<{ open: number; mine: number; unassigned: number; negative: number; unread: number }>(
          `SELECT count(*) FILTER (WHERE status = 'open')::int AS open, count(*) FILTER (WHERE status = 'open' AND assigned_to = $2)::int AS mine,
                  count(*) FILTER (WHERE status = 'open' AND assigned_to IS NULL)::int AS unassigned,
                  count(*) FILTER (WHERE status = 'open' AND sentiment = 'negative')::int AS negative, count(*) FILTER (WHERE status = 'open' AND unread)::int AS unread
             FROM social.inbox_items WHERE ($1::uuid[] IS NULL OR brand_id = ANY($1::uuid[]))`,
          [company.brandIds, company.userId],
        )
      ).rows[0]!;
      const tags = (await client.query<{ tag: string }>(`SELECT DISTINCT unnest(tags) AS tag FROM social.inbox_items WHERE ($1::uuid[] IS NULL OR brand_id = ANY($1::uuid[])) ORDER BY 1 LIMIT 100`, [company.brandIds])).rows.map((row) => row.tag);
      const accounts = (await client.query<{ id: string; brand_id: string; network: string; handle: string; display_name: string }>(`SELECT id, brand_id, network, handle, display_name FROM social.accounts WHERE status <> 'disconnected' AND mode = 'mock' ORDER BY network, display_name`)).rows.filter((row) => mayUseBrand(company, row.brand_id));
      return {
        items: rows.map((row) => this.view(company, row, last.get(`${row.account_id}|${row.author_id}`) ?? null, now)),
        counts,
        tags,
        canSimulate: mocksAllowed(this.config) && can(company, 'integrations:manage'),
        simulateAccounts: mocksAllowed(this.config) && can(company, 'integrations:manage') ? accounts.map((row) => ({ id: row.id, network: row.network, handle: row.handle, name: row.display_name })) : [],
      };
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<ItemRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<ItemRow>(`${ITEM_SELECT} WHERE i.id = $1${lock ? ' FOR UPDATE OF i' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/social/inbox/:id — the item, its thread (a direct message: every message of that person on the account) and our answers. */
  async get(company: CompanyContext, id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const see = this.seeText(company, row.kind);
      if (row.unread && see && can(company, 'contacts:edit')) {
        await client.query('UPDATE social.inbox_items SET unread = false WHERE id = $1', [row.id]);
        row.unread = false;
      }
      const thread = row.kind === 'dm'
        ? (await client.query<{ id: string; text: string; received_at: Date }>(`SELECT id, text, received_at FROM social.inbox_items WHERE account_id = $1 AND author_id = $2 AND kind = 'dm' ORDER BY received_at DESC LIMIT 50`, [row.account_id, row.author_id])).rows
        : [{ id: row.id, text: row.text, received_at: row.received_at }];
      const ids = thread.map((item) => item.id);
      const replies = (await client.query<ReplyRow>('SELECT * FROM social.inbox_replies WHERE item_id = ANY($1::uuid[]) ORDER BY created_at', [ids])).rows;
      const lastDm = row.kind === 'dm' ? (thread[0]?.received_at ?? row.received_at) : null;
      const posters = await this.accounts.postersOf(client, [row.account_id]);
      const account = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1`, [row.account_id])).rows[0]!;
      const mayPost = account.status !== 'disconnected' && this.accounts.mayPost(company, account, posters);
      const items = [
        ...thread.map((item) => ({ type: 'in' as const, id: item.id, at: item.received_at.toISOString(), text: see ? item.text : null, current: item.id === row.id })),
        ...replies.map((reply) => ({
          type: 'out' as const,
          id: reply.id,
          at: reply.created_at.toISOString(),
          text: see ? reply.text : null,
          status: reply.status,
          error: reply.last_error,
          url: reply.external_url,
          by: reply.created_by_name,
          aiDrafted: reply.ai_drafted,
          attempts: reply.attempts,
          nextAttemptAt: reply.next_attempt_at?.toISOString() ?? null,
        })),
      ].sort((a, b) => a.at.localeCompare(b.at));
      return {
        ...this.view(company, row, lastDm, now),
        thread: items,
        replyLimit: replyLimit(row.network, row.kind),
        accountState: account.status,
        can: {
          manage: can(company, 'contacts:edit'),
          reply: can(company, 'sends:send') && see && mayPost,
          // Why the answer box is not offered (the screen says it).
          replyBlocked: !can(company, 'sends:send') || !see ? 'role' : !mayPost ? 'account_access' : account.status !== 'connected' ? 'needs_reconnect' : null,
          draft: can(company, 'sends:send') && can(company, 'agents:use') && see,
          createLead: can(company, 'contacts:edit') && see && !row.lead_id,
          seeText: see,
        },
      };
    });
  }

  /** Who an item can be given to (the conversations' list: Agency only themselves). */
  team(company: CompanyContext) {
    return this.conversations.team(company);
  }

  // ------------------------------------------------------------ working on it

  private label(row: Pick<ItemRow, 'kind' | 'account_name' | 'network'>): string {
    return `${row.kind} · ${row.account_name} (${row.network})`;
  }

  async assign(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const { userId } = objectWithOnly(body, ['userId']);
    if (userId !== null && !isUuid(userId)) throw ApiError.invalidFields([{ field: 'userId', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      let name: string | null = null;
      if (userId) {
        if (company.brandIds !== null && userId !== company.userId) throw ApiError.invalidFields([{ field: 'userId', code: 'invalid_choice' }]);
        const found = await client.query<{ name: string }>(
          `SELECT u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.user_id = $1 AND m.role IN ('owner', 'marketing_manager', 'marketer', 'agency')`,
          [userId],
        );
        if (!found.rows[0]) throw ApiError.invalidFields([{ field: 'userId', code: 'invalid_choice' }]);
        name = found.rows[0].name;
      }
      await client.query('UPDATE social.inbox_items SET assigned_to = $2, assigned_name = $3, updated_at = now() WHERE id = $1', [row.id, userId, name]);
      await this.audit.record(client, { action: 'assign', record: { type: 'social_item', id: row.id, label: this.label(row) }, before: { assignedTo: row.assigned_name }, after: { assignedTo: name } });
    });
    return this.get(company, id);
  }

  async setTags(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const { tags } = objectWithOnly(body, ['tags']);
    const clean = cleanTags(tags);
    if (!clean) throw ApiError.invalidFields([{ field: 'tags', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      await client.query('UPDATE social.inbox_items SET tags = $2, updated_at = now() WHERE id = $1', [row.id, clean]);
      await this.audit.record(client, { action: 'update', record: { type: 'social_item', id: row.id, label: this.label(row) }, before: { tags: row.tags.join(', ') }, after: { tags: clean.join(', ') } });
    });
    return this.get(company, id);
  }

  async setStatus(company: CompanyContext, id: string, status: 'open' | 'closed') {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === status) return;
      await client.query(
        `UPDATE social.inbox_items SET status = $2, closed_at = CASE WHEN $2 = 'closed' THEN now() END, closed_by_name = CASE WHEN $2 = 'closed' THEN $3 END, updated_at = now() WHERE id = $1`,
        [row.id, status, company.userName],
      );
      await this.audit.record(client, { action: status === 'closed' ? 'close' : 'reopen', record: { type: 'social_item', id: row.id, label: this.label(row) }, before: { status: row.status }, after: { status } });
    });
    return this.get(company, id);
  }

  // ------------------------------------------------------------ answering

  /**
   * POST /v1/social/inbox/:id/reply { text, aiDrafted? } — checked (who may post to the account, its
   * access, the reply window, the length, the brand rules), queued in the outbox and sent.
   */
  async reply(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['text', 'aiDrafted']);
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    const replyId = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      if (!this.seeText(company, row.kind)) throw ApiError.forbidden();
      const account = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1`, [row.account_id])).rows[0]!;
      const posters = await this.accounts.postersOf(client, [account.id]);
      if (!this.accounts.mayPost(company, account, posters)) throw new ApiError(403, 'social_account_no_access');
      if (account.status === 'disconnected') throw new ApiError(409, 'social_account_disconnected');
      if (account.status !== 'connected') throw new ApiError(409, 'social_account_needs_reconnect');
      const max = replyLimit(row.network, row.kind);
      if (!text || weightedLength(text, row.network) > max) throw ApiError.invalidFields([{ field: 'text', code: text ? 'field_too_long' : 'field_required' }]);
      if (row.kind === 'dm') {
        const last = (await client.query<{ at: Date }>(`SELECT max(received_at) AS at FROM social.inbox_items WHERE account_id = $1 AND author_id = $2 AND kind = 'dm'`, [row.account_id, row.author_id])).rows[0]?.at ?? row.received_at;
        if (!dmWindow(row.network, 'dm', last, now).open) throw new ApiError(409, 'social_dm_window_closed');
      }
      // The brand rules (banned words, claims), as for posts; an answer is a service message.
      const { voice } = await this.voices.effective(company, row.brand_id);
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const blocked = runContentChecks(text, this.voices.checkOptions(voice, { language: languageOf(text), country, channel: 'social', category: 'service' })).filter((violation) => violation.severity === 'block');
      if (blocked.length) throw new ApiError(409, 'social_content_blocked', [{ field: 'text', code: 'social_content_blocked' }], {}, { terms: blocked.map((violation) => violation.term ?? violation.code).slice(0, 5) });
      const { rows } = await client.query<{ id: string }>(
        'INSERT INTO social.inbox_replies (item_id, account_id, text, ai_drafted, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [row.id, row.account_id, text, input.aiDrafted === true, company.userId, company.userName],
      );
      await client.query('UPDATE social.inbox_items SET unread = false, updated_at = now() WHERE id = $1', [row.id]);
      // The words may name the person: the log keeps that an answer went, not what.
      await this.audit.record(client, { action: 'send', record: { type: 'social_item', id: row.id, label: this.label(row) }, after: { reply: rows[0]!.id, network: row.network, kind: row.kind, length: text.length, aiDrafted: input.aiDrafted === true } });
      return rows[0]!.id;
    });
    await this.deliver(company.tenantId, { now, only: [replyId] });
    return this.get(company, id, now);
  }

  /**
   * The outbox: answers due now are claimed (one transaction), sent through the network's provider,
   * and their result saved (another). Run by the background job and right after an answer is queued.
   */
  async deliver(tenantId: string, options: { now?: Date; only?: string[] } = {}): Promise<number> {
    const now = options.now ?? new Date();
    const only = options.only ?? null;
    const claimed = await this.database.inTenant(tenantId, async (client) => {
      await client.query(`UPDATE social.inbox_replies SET status = 'failed', last_error = 'interrupted' WHERE status = 'sending' AND claimed_at < $1`, [new Date(now.getTime() - INTERRUPTED_AFTER_MS)]);
      const { rows } = await client.query<ReplyRow>(
        `UPDATE social.inbox_replies r SET status = 'sending', claimed_at = $1, attempts = r.attempts + 1
          WHERE r.id IN (SELECT id FROM social.inbox_replies WHERE status = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= $1) AND ($2::uuid[] IS NULL OR id = ANY($2))
                          ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED)
          RETURNING r.*`,
        [now, only],
      );
      return rows;
    });
    let sent = 0;
    for (const reply of claimed) if (await this.sendOne(tenantId, reply, now)) sent += 1;
    return sent;
  }

  private async sendOne(tenantId: string, reply: ReplyRow, now: Date): Promise<boolean> {
    const { item, account, window, allowed } = await this.database.inTenant(tenantId, async (client) => {
      const item = (await client.query<ItemRow>(`${ITEM_SELECT} WHERE i.id = $1`, [reply.item_id])).rows[0]!;
      let account = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [reply.account_id])).rows[0]!;
      if (account.status === 'connected' && account.refresh_token_sealed && account.token_expires_at && account.token_expires_at.getTime() <= now.getTime() + 60_000) {
        await this.accounts.refresh(client, account, now);
        account = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1`, [reply.account_id])).rows[0]!;
      }
      let window: DmWindow | null = null;
      if (item.kind === 'dm') {
        const last = (await client.query<{ at: Date }>(`SELECT max(received_at) AS at FROM social.inbox_items WHERE account_id = $1 AND author_id = $2 AND kind = 'dm'`, [item.account_id, item.author_id])).rows[0]?.at ?? item.received_at;
        window = dmWindow(item.network, 'dm', last, now);
      }
      // M12 system test MF2: the person who wrote the answer must still be allowed to post here.
      const allowed = await this.accounts.personMayPost(client, reply.created_by, account);
      return { item, account, window, allowed };
    });
    let result: ReplyResult | { ok: false; code: 'window_closed' | 'account_disconnected' | 'no_access'; retry: false };
    if (account.status === 'disconnected') result = { ok: false, code: 'account_disconnected', retry: false };
    else if (!allowed) result = { ok: false, code: 'no_access', retry: false };
    else if (account.status !== 'connected' || !account.token_expires_at || account.token_expires_at.getTime() <= now.getTime()) result = { ok: false, code: 'token_expired', retry: false };
    else if (window && !window.open) result = { ok: false, code: 'window_closed', retry: false };
    else {
      try {
        result = this.accounts.providers[account.network].reply(
          { accessToken: this.accounts.accessToken(account) ?? '', account: { externalId: account.external_id, handle: account.handle, displayName: account.display_name }, kind: item.kind, inReplyTo: item.external_id, authorId: item.author_id, text: reply.text },
          now,
        );
      } catch {
        result = { ok: false, code: 'temporary', retry: true };
      }
    }
    await this.database.inTenant(tenantId, async (client) => {
      const label = this.label(item);
      if (result.ok) {
        await client.query(`UPDATE social.inbox_replies SET status = 'sent', external_id = $2, external_url = $3, sent_at = $4, last_error = NULL, next_attempt_at = NULL WHERE id = $1`, [reply.id, result.externalId, result.url, now]);
        await this.audit.record(client, { action: 'send', record: { type: 'social_item', id: item.id, label }, after: { reply: reply.id, outcome: 'sent', attempt: reply.attempts }, actor: SYSTEM });
      } else if (result.retry && reply.attempts <= REPLY_RETRY_MINUTES.length) {
        await client.query(`UPDATE social.inbox_replies SET status = 'queued', last_error = $2, next_attempt_at = $3 WHERE id = $1`, [reply.id, result.code, new Date(now.getTime() + REPLY_RETRY_MINUTES[reply.attempts - 1]! * 60_000)]);
      } else {
        await client.query(`UPDATE social.inbox_replies SET status = 'failed', last_error = $2, next_attempt_at = NULL WHERE id = $1`, [reply.id, result.code]);
        if (result.code === 'token_expired' && account.status === 'connected') {
          const locked = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [account.id])).rows[0]!;
          await this.accounts.markNeedsReconnect(client, locked, 'publish_refused');
        }
        await this.audit.record(client, { action: 'send', record: { type: 'social_item', id: item.id, label }, after: { reply: reply.id, outcome: 'failed', reason: result.code, attempts: reply.attempts }, actor: SYSTEM });
        if (result.code === 'no_access') {
          await this.inbox.raise(client, {
            type: SOCIAL_REPLY_FAILED,
            title: `Answer not sent on ${account.network}`,
            record: { type: 'social_item', id: item.id, label },
            requestedBy: { type: 'agent', agentName: AGENTS.social.name, onBehalfOf: { id: reply.created_by ?? NOBODY, name: reply.created_by_name || AGENTS.social.name } },
            after: { account: `${account.display_name} ${account.handle}`, network: account.network },
            reasons: [{ code: 'social_reply_no_access', params: { account: account.display_name.slice(0, 120), network: account.network, person: (reply.created_by_name || '-').slice(0, 120) } }],
            risk: 'low',
          });
        }
      }
    });
    return result.ok;
  }

  // ------------------------------------------------------------ the AI draft

  /**
   * POST /v1/social/inbox/:id/draft { language? } — the Social & inbox agent's answer (AI chip). The
   * person's words are data (quoted, names masked); words that look like instructions to an AI are
   * flagged and lower the confidence. Nothing is saved or sent (WD-155).
   */
  async draft(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'sends:send') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['language']);
    const detail = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      if (!this.seeText(company, row.kind)) throw ApiError.forbidden();
      // Only people who may answer on the account get drafts (no AI quota spent otherwise; CW3).
      const account = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1`, [row.account_id])).rows[0]!;
      if (!this.accounts.mayPost(company, account, await this.accounts.postersOf(client, [account.id]))) throw new ApiError(403, 'social_account_no_access');
      const thread = row.kind === 'dm'
        ? (await client.query<{ text: string }>(`SELECT text FROM social.inbox_items WHERE account_id = $1 AND author_id = $2 AND kind = 'dm' ORDER BY received_at DESC LIMIT 6`, [row.account_id, row.author_id])).rows.map((item) => item.text).reverse()
        : [row.text];
      const last = row.kind === 'dm' ? (await client.query<{ at: Date }>(`SELECT max(received_at) AS at FROM social.inbox_items WHERE account_id = $1 AND author_id = $2 AND kind = 'dm'`, [row.account_id, row.author_id])).rows[0]?.at ?? row.received_at : null;
      return { row, thread, window: row.kind === 'dm' ? dmWindow(row.network, 'dm', last, now) : null };
    });
    const { row, thread, window } = detail;
    const lang: Language = input.language === 'ar' || input.language === 'hi' || input.language === 'en' ? input.language : row.language;
    await this.agents.ensureFeature(company, 'social', 'social.draft');
    const names = [row.author_name, row.author_handle.replace(/^@/, '')].filter((name) => name && name.length >= 3);
    const redactor = new Redactor(names);
    const transcript = thread.map((text) => `Person: ${redactor.redact(text.slice(0, 500))}`).join('\n');
    const voice = await this.voices.promptFor(company, row.brand_id, lang).catch(() => '');
    const kindText = row.kind === 'dm' ? 'a direct message (private)' : row.kind === 'comment' ? 'a public comment on our post' : 'a public post that mentions us';
    const answer = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'social',
      purpose: 'suggest.conversation_reply',
      system: `${DRAFT_SYSTEM}\nWrite in ${LANGUAGE_NAMES[lang]} (${lang}). Network: ${row.network}. It is ${kindText}. The person's mood: ${row.sentiment}.${voice ? `\n${voice}` : ''}`,
      messages: [{ role: 'user', content: 'Draft our answer to the person\'s latest words.' }],
      data: [{ label: 'social_message', text: transcript }],
      knownNames: names,
      json: true,
      schema: { type: 'object', properties: { reply: { type: 'string' }, confidence: { type: 'number' }, reasons: { type: 'array', items: { type: 'object' } } }, required: ['reply', 'confidence'] },
      validate: (value: unknown) => typeof value === 'object' && value !== null && typeof (value as { reply?: unknown }).reply === 'string' && (value as { reply: string }).reply.trim().length > 0,
      maxTokens: 400,
      meta: { facts: { lastCustomer: redactor.redact((thread.at(-1) ?? '').slice(0, 500)), language: lang, channel: row.network, brand: row.brand_name, windowOpen: window ? window.open : null } },
    });
    const json = answer.json as { reply: string; confidence?: unknown; reasons?: unknown };
    const reasons: string[] = (Array.isArray(json.reasons) ? json.reasons : [])
      .map((reason) => (reason as { code?: unknown })?.code)
      .filter((code): code is (typeof SOCIAL_DRAFT_REASONS)[number] => (SOCIAL_DRAFT_REASONS as readonly unknown[]).includes(code) && code !== 'flagged' && code !== 'negative')
      .slice(0, 4);
    if (row.sentiment === 'negative') reasons.push('negative');
    const flagged = row.instruction_like || answer.flags.includes('instruction_like');
    if (flagged) reasons.unshift('flagged');
    let confidence = typeof json.confidence === 'number' && Number.isFinite(json.confidence) ? Math.min(1, Math.max(0, Math.round(json.confidence * 100) / 100)) : 0.5;
    if (flagged) confidence = Math.min(confidence, 0.5);
    let text = redactor.restore(json.reply.trim()).slice(0, 2000);
    const max = replyLimit(row.network, row.kind);
    if ([...text].length > max) text = [...text].slice(0, max).join('');
    // The log keeps that a draft was made, never the words (WD-153).
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, { action: 'draft', record: { type: 'social_item', id: row.id, label: this.label(row) }, after: { network: row.network, kind: row.kind, language: lang, confidence: String(confidence), flagged, aiCall: answer.callId } }),
    );
    return { text, language: lang, confidence: String(confidence), reasons, callId: answer.callId, agentName: 'Social & inbox agent', window, flagged };
  }

  // ------------------------------------------------------------ the lead

  /**
   * POST /v1/social/inbox/:id/lead { title?, note? } — a contact (the person's name and handle only:
   * no email, phone or consent, WD-155) and a lead in the built-in pipeline, or in WHIN-CRM when the
   * CRM link is connected. One lead per item.
   */
  async createLead(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['title', 'note']);
    const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null;
    if (note && note.length > 2000) throw ApiError.invalidFields([{ field: 'note', code: 'field_too_long' }]);
    const { row, contactId, title, owner } = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (!this.seeText(company, row.kind)) throw ApiError.forbidden();
      if (row.lead_id) throw new ApiError(409, 'social_lead_exists');
      // Reserved inside the item's lock, so requests that arrive together make one lead (CW2). A
      // reservation older than 2 minutes is from a request that stopped half way.
      const pending = (await client.query<{ busy: boolean }>(`SELECT lead_pending_at IS NOT NULL AND lead_pending_at > now() - interval '2 minutes' AS busy FROM social.inbox_items WHERE id = $1`, [row.id])).rows[0]?.busy;
      if (pending) throw new ApiError(409, 'social_lead_exists');
      await client.query('UPDATE social.inbox_items SET lead_pending_at = now() WHERE id = $1', [row.id]);
      const title = (typeof input.title === 'string' && input.title.trim() ? input.title.trim() : `${row.author_name || row.author_handle} · ${row.network} ${row.kind}`).slice(0, 200);
      // The same person on the same account already has a contact (an earlier lead): it is reused.
      const known = (await client.query<{ contact_id: string }>(
        `SELECT i.contact_id FROM social.inbox_items i JOIN contacts.contacts c ON c.id = i.contact_id WHERE i.account_id = $1 AND i.author_id = $2 AND c.erased_at IS NULL AND c.merged_into IS NULL ORDER BY i.received_at DESC LIMIT 1`,
        [row.account_id, row.author_id],
      )).rows[0]?.contact_id;
      let contactId = known ?? null;
      if (!contactId) {
        const name = (row.author_name || row.author_handle).slice(0, 200);
        const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
        const made = await client.query<{ id: string }>(
          `INSERT INTO contacts.contacts (display_name, language, country, source, brand_ids, owner_id, created_by, updated_by) VALUES ($1, $2, $3, 'social', $4, $5, $5, $5) RETURNING id`,
          [name, row.language, country, [row.brand_id], company.userId],
        );
        contactId = made.rows[0]!.id;
        // No name or handle in the log: they would outlive a privacy erasure (CW8).
        await this.audit.record(client, { action: 'create', record: { type: 'contact', id: contactId, label: 'Social contact' }, after: { source: 'social', network: row.network, consent: 'none' } });
      }
      await client.query('UPDATE social.inbox_items SET contact_id = $2, updated_at = now() WHERE id = $1', [row.id, contactId]);
      const owner = (await client.query<{ id: string; name: string; email: string }>('SELECT id, name, email FROM identity.users WHERE id = $1', [company.userId])).rows[0] ?? { id: company.userId, name: company.userName, email: null };
      return { row, contactId, title, owner };
    });
    let lead: Awaited<ReturnType<PipelineService['create']>>;
    try {
      lead = await this.pipeline.create(company, { kind: 'lead', brandId: row.brand_id, contactId, conversationId: null, title, note: note ?? `${row.network} ${row.kind}: ${row.text.slice(0, 500)}`, owner, dueOn: null, source: 'social', consentBasis: 'none' });
    } catch (error) {
      await this.database.inTenant(company.tenantId, (client) => client.query('UPDATE social.inbox_items SET lead_pending_at = NULL WHERE id = $1', [row.id]));
      throw error;
    }
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query('UPDATE social.inbox_items SET lead_id = $2, lead_pending_at = NULL, updated_at = now() WHERE id = $1', [row.id, lead.id]);
      await this.audit.record(client, { action: 'create', record: { type: 'social_item', id: row.id, label: this.label(row) }, after: { lead: lead.id, system: lead.system } });
    });
    return this.get(company, id);
  }
}

/** One event of the webhook body, checked; null when it is not one we keep. */
function parseEvent(value: unknown): InboundEvent | null {
  if (typeof value !== 'object' || value === null) return null;
  const event = value as Record<string, unknown>;
  const author = (event.author ?? {}) as Record<string, unknown>;
  const kind = event.kind;
  if (!(ITEM_KINDS as readonly unknown[]).includes(kind)) return null;
  const text = typeof event.text === 'string' ? event.text.slice(0, 2000) : '';
  const str = (item: unknown, max: number) => (typeof item === 'string' && item.trim() && item.length <= max ? item.trim() : null);
  const id = str(event.id, 200);
  const authorId = str(author.id, 100);
  const handle = str(author.handle, 100);
  if (!id || !authorId || !handle || !text.trim()) return null;
  return { kind: kind as ItemKind, id, postId: str(event.postId, 200), author: { id: authorId, handle, name: typeof author.name === 'string' ? author.name.slice(0, 120) : '' }, text, at: typeof event.at === 'string' ? event.at : undefined };
}
