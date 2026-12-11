// M22-08: Slack and Microsoft Teams.
// - Alerts: new approval requests (with Approve and Reject buttons), insight alerts (M25-07 anomalies)
//   and failed connector syncs go to the channel the company chose (hub.chat-alerts loop, every
//   minute; or "Send alerts now"), each once.
// - Linking: a person makes a one-time code in WHIN-MKT (10 minutes, once, kept only as its hash)
//   and types "/whin link <code>" in Slack (or "link <code>" to the Teams bot). From then on that chat
//   user is that person, for this company's connection only.
// - Approvals: a button carries a signed action (company, connection, request, decision, expiry;
//   HMAC with a key derived from the integrations key). The click is checked twice: the provider's
//   own signature on the request (hub webhook), then the action's signature. The decision is then
//   made by InboxService as the linked person, with that person's role, brands and approval limits
//   today: nobody can approve from chat what they could not approve in the app.
// - "/whin inbox": how many requests wait for the linked person's own decision (the Inbox count).
// - The practice workspace (mock) lets integrations:manage type as a chat user, but only as their
//   own linked chat user or one nobody has linked: never as another person (review fix round 1).
import { createHash, createHmac, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../../config.module.js';
import type { AppConfig } from '../../../config.js';
import { Database } from '../../../database/database.js';
import { ApiError } from '../../../errors/api-error.js';
import { type Language, LANGUAGES, messageIn } from '../../../errors/messages.js';
import { registerLoop } from '../../../background/loops.js';
import { anomalyHeadline, anomalyText } from '../../insights/anomaly-text.js';
import { metricOf, type MetricKey } from '../../insights/semantic-layer.js';
import { setRequestPerson } from '../../audit/request-context.js';
import { asUser, AuditService, SYSTEM } from '../../audit/audit.service.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { BRAND_SCOPED_ROLES, permissionsOf } from '../../identity/permissions.js';
import type { RoleKey } from '../../identity/roles.js';
import type { CompanyContext } from '../../identity/session-context.js';
import type { ProviderDef } from './catalogue.js';
import { MockClient, type RemoteRecord } from './connector-client.js';
import type { Counts } from './hub-records.service.js';
import { HubSyncService } from './hub-sync.service.js';
import { type ConnectionRow, hubContext, HubService } from './hub.service.js';
import { signatureHeaders } from './signatures.js';

export const CHAT_PROVIDERS = ['slack', 'teams'] as const;
type ChatProvider = (typeof CHAT_PROVIDERS)[number];
const LINK_MINUTES = 10;
const ACTION_HOURS = 72;
const ALERTS_PER_RUN = 20;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CHAT_USER = /^[A-Za-z0-9:_.-]{1,120}$/;
/** A time as Postgres or JavaScript writes it (kept as text in the alert cursors). */
const TIME_TEXT = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;
const CHANNEL = /^[#@]?[\p{L}\p{N} ._:@-]{1,80}$/u;

export type ChatSettings = { channel: string | null; approvals: boolean; syncFailures: boolean; insights: boolean };
/** Another person's chat user id is not shown (only that they are linked). */
export type ChatLinkView = { id: string; userName: string; chatUserId: string | null; linkedAt: string; mine: boolean };
export type ChatMessage = { id: string; kind: 'approval' | 'sync_failed' | 'insight' | 'reply'; channel: string | null; to: string | null; text: string; at: string; actions: { decision: 'approve' | 'reject'; token: string }[] };
export type ChatView = { settings: ChatSettings; links: ChatLinkView[]; linked: boolean; messages: ChatMessage[] };
type Decision = 'approve' | 'reject';
type Incoming = { chatUserId: string; text: string | null; action: { decision: Decision; token: string } | null };

/** What the bot says, in the linked person's language (English before anyone is linked). */
const SAY = {
  help: { en: 'Type "/whin link <code>" with the code from WHIN-MKT (Settings › Connectors) to link your account, and "/whin inbox" to see how many approvals wait for you.', ar: 'اكتب "/whin link <الرمز>" مع الرمز من WHIN-MKT (الإعدادات › الموصلات) لربط حسابك، و"/whin inbox" لمعرفة عدد الموافقات التي تنتظرك.', hi: 'अपना खाता जोड़ने के लिए WHIN-MKT (सेटिंग्स › कनेक्टर) से मिला कोड लेकर "/whin link <कोड>" लिखें, और कितनी स्वीकृतियाँ आपकी प्रतीक्षा में हैं यह देखने के लिए "/whin inbox" लिखें।' },
  inbox: { en: 'Waiting for your decision: {count}. Open the Inbox in WHIN-MKT to see them.', ar: 'بانتظار قرارك: {count}. افتح البريد الوارد في WHIN-MKT لرؤيتها.', hi: 'आपके निर्णय की प्रतीक्षा में: {count}। इन्हें देखने के लिए WHIN-MKT में इनबॉक्स खोलें।' },
  insight: { en: 'Insight alert: {text} Open Insights in WHIN-MKT.', ar: 'تنبيه رؤى: {text} افتح الرؤى في WHIN-MKT.', hi: 'इनसाइट अलर्ट: {text} WHIN-MKT में इनसाइट्स खोलें।' },
  linked: { en: 'Linked. You are {name} in {company}.', ar: 'تم الربط. أنت {name} في {company}.', hi: 'जुड़ गया। आप {company} में {name} हैं।' },
  badCode: { en: 'That code is wrong or has expired. Make a new one in WHIN-MKT.', ar: 'هذا الرمز غير صحيح أو انتهت صلاحيته. أنشئ رمزًا جديدًا في WHIN-MKT.', hi: 'यह कोड गलत है या इसकी समय-सीमा खत्म हो गई है। WHIN-MKT में नया कोड बनाएं।' },
  notLinked: { en: 'Link your account first: type "/whin link <code>".', ar: 'اربط حسابك أولًا: اكتب "/whin link <الرمز>".', hi: 'पहले अपना खाता जोड़ें: "/whin link <कोड>" लिखें।' },
  badAction: { en: 'This button has expired. Open the request in WHIN-MKT.', ar: 'انتهت صلاحية هذا الزر. افتح الطلب في WHIN-MKT.', hi: 'इस बटन की समय-सीमा खत्म हो गई है। अनुरोध WHIN-MKT में खोलें।' },
  approved: { en: 'Approved: {title}', ar: 'تمت الموافقة: {title}', hi: 'स्वीकृत: {title}' },
  rejected: { en: 'Rejected: {title}', ar: 'تم الرفض: {title}', hi: 'अस्वीकृत: {title}' },
  refused: { en: 'Not done: {reason}', ar: 'لم يتم: {reason}', hi: 'नहीं हुआ: {reason}' },
  via: { en: 'From {provider}', ar: 'من {provider}', hi: '{provider} से' },
  waiting: { en: 'Waiting for approval: {title} (asked by {by})', ar: 'بانتظار الموافقة: {title} (طلبه {by})', hi: 'स्वीकृति की प्रतीक्षा: {title} ({by} ने माँगा)' },
  syncFailed: { en: '{provider} sync failed ({reason}). Open Settings › Connectors in WHIN-MKT.', ar: 'فشلت مزامنة {provider} ({reason}). افتح الإعدادات › الموصلات في WHIN-MKT.', hi: '{provider} सिंक विफल ({reason})। WHIN-MKT में सेटिंग्स › कनेक्टर खोलें।' },
} satisfies Record<string, Record<Language, string>>;

function say(key: keyof typeof SAY, language: Language, values: Record<string, string> = {}): string {
  return SAY[key][language].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');
}

@Injectable()
export class HubChatService implements OnModuleInit {
  private readonly logger = new Logger('HubChat');
  private readonly actionKey: Buffer;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(HubService) private readonly hub: HubService,
    @Inject(HubSyncService) private readonly sync: HubSyncService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.actionKey = Buffer.from(hkdfSync('sha256', config.integrationsKey, 'whin-mkt', 'hub chat action v1', 32));
  }

  onModuleInit(): void {
    this.sync.registerWebhook('slack', (input) => this.receive(input), readSlackBody);
    this.sync.registerWebhook('teams', (input) => this.receive(input));
    registerLoop({ name: 'hub.chat-alerts', everyMs: 60_000, firstAfterMs: 45_000, run: () => this.deliverAll() });
  }

  // ------------------------------------------------------------------ settings and links (the app)

  async view(company: CompanyContext, providerId: string): Promise<ChatView> {
    const provider = chatProvider(this.hub, providerId);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.hub.row(client, provider.id);
      if (!row || row.status !== 'connected') return { settings: settingsOf(null), links: [], linked: false, messages: [] };
      const { rows } = await client.query<{ id: string; user_id: string; name: string; chat_user_id: string; linked_at: Date }>(
        `SELECT l.id, l.user_id, u.name, l.chat_user_id, l.linked_at FROM integrations.chat_links l JOIN identity.users u ON u.id = l.user_id
          WHERE l.connection_id = $1 ORDER BY u.name`,
        [row.id],
      );
      // Everyone with integrations:view sees who is linked; a member without it sees only their own link.
      const all = company.permissions.includes('integrations:view');
      // Only one's own chat user id is shown: others' are not needed to see who is linked or to unlink them.
      const links = rows.filter((link) => all || link.user_id === company.userId).map((link) => ({ id: link.id, userName: link.name, chatUserId: link.user_id === company.userId ? link.chat_user_id : null, linkedAt: link.linked_at.toISOString(), mine: link.user_id === company.userId }));
      const messages = row.mode === 'mock' && company.permissions.includes('integrations:manage') ? await mockMessages(client, provider.id) : [];
      return { settings: settingsOf(row), links, linked: rows.some((link) => link.user_id === company.userId), messages };
    });
  }

  async saveSettings(company: CompanyContext, providerId: string, body: unknown): Promise<ChatView> {
    const provider = chatProvider(this.hub, providerId);
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const channel = typeof input.channel === 'string' ? input.channel.trim() : '';
    const errors: { field: string; code: 'field_invalid' }[] = [];
    if (channel && !CHANNEL.test(channel)) errors.push({ field: 'channel', code: 'field_invalid' });
    if (typeof input.approvals !== 'boolean') errors.push({ field: 'approvals', code: 'field_invalid' });
    if (typeof input.syncFailures !== 'boolean') errors.push({ field: 'syncFailures', code: 'field_invalid' });
    if (input.insights !== undefined && typeof input.insights !== 'boolean') errors.push({ field: 'insights', code: 'field_invalid' });
    if (errors.length) throw ApiError.invalidFields(errors);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.connected(client, provider.id, true);
      const before = settingsOf(row);
      const after: ChatSettings = { channel: channel || null, approvals: input.approvals as boolean, syncFailures: input.syncFailures as boolean, insights: typeof input.insights === 'boolean' ? input.insights : before.insights };
      await client.query(`UPDATE integrations.hub_connections SET settings = settings || $2::jsonb, updated_by = $3, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify({ channel: after.channel, alertApprovals: after.approvals, alertSyncFailures: after.syncFailures, alertInsights: after.insights }), company.userId]);
      // Alerts start from now: what was already waiting is not sent again.
      const start: Record<string, string> = {};
      if (!row.cursors?.alertRequests) start.alertRequests = (await client.query<{ seq: string }>('SELECT coalesce(max(seq), 0)::text AS seq FROM inbox.requests')).rows[0]!.seq;
      if (!row.cursors?.alertFailures) start.alertFailures = new Date().toISOString();
      if (!row.cursors?.alertInsights) start.alertInsights = await insightsStart(client);
      if (Object.keys(start).length) await client.query(`UPDATE integrations.hub_connections SET cursors = cursors || $2::jsonb WHERE id = $1`, [row.id, JSON.stringify(start)]);
      await this.audit.record(client, { action: 'update', record: { type: 'connector', id: row.id, label: provider.name }, before, after });
    });
    return this.view(company, provider.id);
  }

  /** A one-time code for "/whin link <code>": 10 minutes, once; a new one replaces an unused one. */
  async linkCode(company: CompanyContext, providerId: string, now = new Date()): Promise<{ code: string; expiresAt: string }> {
    const provider = chatProvider(this.hub, providerId);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.connected(client, provider.id, false);
      const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
      const expiresAt = new Date(now.getTime() + LINK_MINUTES * 60_000);
      await client.query('DELETE FROM integrations.chat_link_codes WHERE connection_id = $1 AND user_id = $2', [row.id, company.userId]);
      await client.query('INSERT INTO integrations.chat_link_codes (connection_id, user_id, code_hash, expires_at) VALUES ($1, $2, $3, $4)', [row.id, company.userId, codeHash(code), expiresAt]);
      return { code, expiresAt: expiresAt.toISOString() };
    });
  }

  /** Unlink: one's own link, or anyone's with integrations:manage. */
  async unlink(company: CompanyContext, providerId: string, linkId: string): Promise<ChatView> {
    const provider = chatProvider(this.hub, providerId);
    if (!/^[0-9a-f-]{36}$/i.test(linkId)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.hub.row(client, provider.id);
      const link = row ? (await client.query<{ id: string; user_id: string; chat_user_id: string }>('SELECT id, user_id, chat_user_id FROM integrations.chat_links WHERE id = $1 AND connection_id = $2', [linkId, row.id])).rows[0] : undefined;
      if (!link) throw ApiError.notFound();
      if (link.user_id !== company.userId && !company.permissions.includes('integrations:manage')) throw ApiError.forbidden();
      await client.query('DELETE FROM integrations.chat_links WHERE id = $1', [link.id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'chat_link', id: link.id, label: provider.name }, before: { chatUserId: link.chat_user_id, userId: link.user_id } });
    });
    return this.view(company, provider.id);
  }

  // ------------------------------------------------------------------ from chat (the hub webhook)

  private async receive({ client, tenantId, row, provider, body, now }: { client: pg.PoolClient; tenantId: string; row: ConnectionRow; provider: ProviderDef; body: unknown; now: Date }): Promise<Counts> {
    const incoming = provider.id === 'slack' ? fromSlack(body) : fromTeams(body);
    if (!incoming) return { received: 1, ignored: 1 };
    const remote = row.mode === 'mock' ? new MockClient(client, provider.id, row.account_label ?? provider.name) : null;
    const reply = async (text: string) => {
      if (remote) await remote.push('messages', [message('reply', settingsOf(row).channel, incoming.chatUserId, text, [], now)]);
    };
    if (incoming.action) return this.decide(client, tenantId, row, provider, incoming, incoming.action, now, reply);
    const words = (incoming.text ?? '').trim().replace(/^\/whin\s*/i, '').split(/\s+/);
    if (words[0]?.toLowerCase() === 'inbox' && words.length === 1) return this.inboxCount(client, tenantId, row, incoming, reply);
    if (words[0]?.toLowerCase() !== 'link' || !words[1]) {
      await reply(say('help', 'en'));
      return { received: 1, ignored: 1 };
    }
    const code = (await client.query<{ id: string; user_id: string }>(
      `UPDATE integrations.chat_link_codes SET used_at = $3 WHERE connection_id = $1 AND code_hash = $2 AND used_at IS NULL AND expires_at > $3 RETURNING id, user_id`,
      [row.id, codeHash(words[1].toUpperCase()), now],
    )).rows[0];
    const person = code ? await personOf(client, code.user_id) : null;
    if (!code || !person) {
      await reply(say('badCode', 'en'));
      return { received: 1, refused: 1 };
    }
    // One chat user per person and one person per chat user: a new link replaces the old ones.
    await client.query('DELETE FROM integrations.chat_links WHERE connection_id = $1 AND (chat_user_id = $2 OR user_id = $3)', [row.id, incoming.chatUserId, code.user_id]);
    const link = (await client.query<{ id: string }>('INSERT INTO integrations.chat_links (connection_id, chat_user_id, user_id, linked_at) VALUES ($1, $2, $3, $4) RETURNING id', [row.id, incoming.chatUserId, code.user_id, now])).rows[0]!;
    await this.audit.record(client, { action: 'create', actor: asUser({ id: code.user_id, name: person.name }), record: { type: 'chat_link', id: link.id, label: provider.name }, after: { chatUserId: incoming.chatUserId } });
    const company = (await client.query<{ name: string }>('SELECT display_name AS name FROM tenant.companies WHERE id = $1', [tenantId])).rows[0]?.name ?? '';
    await reply(say('linked', person.language, { name: person.name, company }));
    return { received: 1, linked: 1 };
  }

  /** "/whin inbox": how many requests wait for the linked person's own decision (as the Inbox counts them). */
  private async inboxCount(client: pg.PoolClient, tenantId: string, row: ConnectionRow, incoming: Incoming, reply: (text: string) => Promise<void>): Promise<Counts> {
    const link = (await client.query<{ user_id: string }>('SELECT user_id FROM integrations.chat_links WHERE connection_id = $1 AND chat_user_id = $2', [row.id, incoming.chatUserId])).rows[0];
    const person = link ? await personOf(client, link.user_id) : null;
    const company = link && person ? await companyOf(client, tenantId, link.user_id, person.name) : null;
    if (!link || !person || !company) {
      await reply(say('notLinked', person?.language ?? 'en'));
      return { received: 1, refused: 1 };
    }
    const count = await this.inbox.count(company);
    await reply(say('inbox', person.language, { count: String(count) }));
    return { received: 1, answered: 1 };
  }

  private async decide(client: pg.PoolClient, tenantId: string, row: ConnectionRow, provider: ProviderDef, incoming: Incoming, action: { decision: Decision; token: string }, now: Date, reply: (text: string) => Promise<void>): Promise<Counts> {
    const link = (await client.query<{ user_id: string }>('SELECT user_id FROM integrations.chat_links WHERE connection_id = $1 AND chat_user_id = $2', [row.id, incoming.chatUserId])).rows[0];
    const person = link ? await personOf(client, link.user_id) : null;
    if (!link || !person) {
      await reply(say('notLinked', 'en'));
      return { received: 1, refused: 1 };
    }
    const signed = this.readAction(action.token, now);
    if (!signed || signed.tenant !== tenantId || signed.connection !== row.id || signed.decision !== action.decision) {
      await reply(say('badAction', person.language));
      return { received: 1, refused: 1 };
    }
    const company = await companyOf(client, tenantId, link.user_id, person.name);
    if (!company) {
      await reply(say('refused', person.language, { reason: messageIn('forbidden', person.language) }));
      return { received: 1, refused: 1 };
    }
    // The audit log names the person who clicked, as if they had clicked in the app.
    setRequestPerson({ id: link.user_id, name: person.name });
    const comment = say('via', person.language, { provider: provider.name });
    try {
      // As in the app: rejecting needs approvals:decide (the Inbox route checks it); approving is checked by the Inbox itself.
      if (action.decision === 'reject' && !company.permissions.includes('approvals:decide')) throw ApiError.forbidden();
      const done = action.decision === 'approve' ? await this.inbox.approve(company, person.language, signed.request, comment) : await this.inbox.reject(company, person.language, signed.request, comment);
      await reply(say(action.decision === 'approve' ? 'approved' : 'rejected', person.language, { title: done.title }));
      return { received: 1, [action.decision === 'approve' ? 'approved' : 'rejected']: 1 };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      await reply(say('refused', person.language, { reason: messageIn(error.code, person.language) }));
      return { received: 1, refused: 1 };
    }
  }

  /** A signed button value: "<payload>.<signature>", both base64url. */
  actionToken(input: { tenant: string; connection: string; request: string; decision: Decision }, now: Date): string {
    const payload = Buffer.from(JSON.stringify({ t: input.tenant, c: input.connection, r: input.request, d: input.decision, e: Math.floor(now.getTime() / 1000) + ACTION_HOURS * 3600 })).toString('base64url');
    return `${payload}.${createHmac('sha256', this.actionKey).update(payload).digest('base64url')}`;
  }

  private readAction(token: string, now: Date): { tenant: string; connection: string; request: string; decision: Decision } | null {
    if (typeof token !== 'string' || token.length > 600) return null;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const expected = createHmac('sha256', this.actionKey).update(payload).digest();
    const given = Buffer.from(signature, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    try {
      const value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { t?: unknown; c?: unknown; r?: unknown; d?: unknown; e?: unknown };
      if (typeof value.e !== 'number' || value.e * 1000 < now.getTime()) return null;
      if (typeof value.t !== 'string' || typeof value.c !== 'string' || typeof value.r !== 'string' || (value.d !== 'approve' && value.d !== 'reject')) return null;
      return { tenant: value.t, connection: value.c, request: value.r, decision: value.d };
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------ alerts (to the channel)

  /** The loop: every company with a connected Slack or Teams and a channel. */
  async deliverAll(now = new Date()): Promise<number> {
    const companies = (await this.database.pool.query<{ id: string }>('SELECT integrations.hub_chat_companies() AS id')).rows;
    let sent = 0;
    for (const { id } of companies) {
      try {
        sent += await this.deliver(id, now);
      } catch (error) {
        this.logger.warn(`Chat alerts not sent (${(error as Error).name})`);
      }
    }
    return sent;
  }

  /** "Send alerts now" on the connector page (and the loop, per company). */
  async deliverNow(company: CompanyContext, providerId: string, now = new Date()): Promise<{ sent: number }> {
    const provider = chatProvider(this.hub, providerId);
    await this.database.inTenant(company.tenantId, (client) => this.connected(client, provider.id, false));
    return { sent: await this.deliver(company.tenantId, now, provider.id) };
  }

  private async deliver(tenantId: string, now: Date, only?: string): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const rows = (await client.query<ConnectionRow>(`SELECT * FROM integrations.hub_connections WHERE provider = ANY($1::text[]) AND status = 'connected' FOR UPDATE SKIP LOCKED`, [only ? [only] : [...CHAT_PROVIDERS]])).rows;
      let total = 0;
      for (const row of rows) {
        const settings = settingsOf(row);
        if (!settings.channel) continue;
        const provider = this.hub.provider(row.provider);
        const cursors = (row.cursors ?? {}) as Record<string, string | null>;
        // The first time: start from now (no flood of old requests).
        const lastRequest = /^\d+$/.test(cursors.alertRequests ?? '') ? cursors.alertRequests! : (await client.query<{ seq: string }>('SELECT coalesce(max(seq), 0)::text AS seq FROM inbox.requests')).rows[0]!.seq;
        const lastFailure = cursors.alertFailures && TIME_TEXT.test(cursors.alertFailures) ? cursors.alertFailures : now.toISOString();
        const out: RemoteRecord[] = [];
        let nextRequest = lastRequest;
        let nextFailure = lastFailure;
        const requests = (await client.query<{ id: string; seq: string; title: string; requester_name: string; agent_name: string | null }>(
          // Notices addressed to one person (e.g. insight notices) are not channel approvals.
          `SELECT id, seq::text, title, requester_name, agent_name FROM inbox.requests WHERE seq > $1::bigint AND status = 'awaiting_approval' AND recipient_id IS NULL ORDER BY seq LIMIT $2`,
          [lastRequest, ALERTS_PER_RUN],
        )).rows;
        for (const request of requests) {
          nextRequest = request.seq;
          if (!settings.approvals) continue;
          const by = request.agent_name ? `${request.agent_name} (${request.requester_name})` : request.requester_name;
          const actions = (['approve', 'reject'] as const).map((decision) => ({ decision, token: this.actionToken({ tenant: tenantId, connection: row.id, request: request.id, decision }, now) }));
          out.push(message('approval', settings.channel, null, say('waiting', 'en', { title: request.title, by }), actions, now, request.id));
        }
        const failures = (await client.query<{ id: string; provider: string; error_code: string | null; finished_at: string }>(
          `SELECT r.id, c.provider, r.error_code, r.finished_at::text AS finished_at FROM integrations.hub_sync_runs r JOIN integrations.hub_connections c ON c.id = r.connection_id
            WHERE r.status = 'failed' AND r.finished_at > $1::timestamptz ORDER BY r.finished_at LIMIT $2`,
          [lastFailure, ALERTS_PER_RUN],
        )).rows;
        for (const failure of failures) {
          nextFailure = failure.finished_at;
          if (!settings.syncFailures) continue;
          const name = this.hub.provider(failure.provider).name;
          out.push(message('sync_failed', settings.channel, null, say('syncFailed', 'en', { provider: name, reason: failure.error_code ?? 'error' }), [], now, failure.id));
        }
        // Insight alerts (M25-07): once each; a money figure is not posted to a shared channel (WD-280).
        const lastInsight = /^[^|]+\|[0-9a-f-]{36}$/.test(cursors.alertInsights ?? '') && TIME_TEXT.test(cursors.alertInsights!.split('|')[0]!) ? cursors.alertInsights! : await insightsStart(client);
        let nextInsight = lastInsight;
        const [insightTime, insightId] = lastInsight.split('|');
        const insights = (await client.query<{ id: string; metric: MetricKey; currency: string; day: string; value: string; low: string; high: string; direction: 'up' | 'down'; at: string }>(
          // The time as Postgres text (microseconds), so the cursor never falls just before a sent alert.
          `SELECT id, metric, currency, day::text, value::text, low::text, high::text, direction, created_at::text AS at FROM insights.anomalies
            WHERE status = 'open' AND (created_at, id) > ($1::timestamptz, $2::uuid) ORDER BY created_at, id LIMIT $3`,
          [insightTime, insightId, ALERTS_PER_RUN],
        )).rows;
        for (const insight of insights) {
          nextInsight = `${insight.at}|${insight.id}`;
          if (!settings.insights || !metricOf(insight.metric)) continue;
          const text = metricOf(insight.metric)!.money ? anomalyHeadline(insight, 'en') : anomalyText(insight, 'en');
          out.push(message('insight', settings.channel, null, say('insight', 'en', { text }), [], now, insight.id));
        }
        let sent = 0;
        if (out.length && row.mode === 'mock') sent = await new MockClient(client, provider.id, row.account_label ?? provider.name).push('messages', out);
        // Live: posting to Slack (chat.postMessage) or Teams (the bot's conversation) needs the owner's
        // sandbox workspace; it is not exercised here (WD-267), so nothing is marked as sent.
        await client.query(`UPDATE integrations.hub_connections SET cursors = cursors || $2::jsonb WHERE id = $1`, [row.id, JSON.stringify({ alertRequests: nextRequest, alertFailures: nextFailure, alertInsights: nextInsight })]);
        if (sent) await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'connector', id: row.id, label: provider.name }, after: { alerts: sent, channel: settings.channel } });
        total += sent;
      }
      return total;
    });
  }

  // ------------------------------------------------------------------ mock (hand tests)

  /**
   * Mock only: a chat user types a message or clicks a button in the practice workspace. It is
   * signed with the connection's own secret and goes through the same public webhook check.
   */
  async simulate(company: CompanyContext, providerId: string, body: unknown, now = new Date()): Promise<{ reply: string | null }> {
    const provider = chatProvider(this.hub, providerId);
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const chatUserId = typeof input.chatUserId === 'string' && CHAT_USER.test(input.chatUserId) ? input.chatUserId : null;
    if (!chatUserId) throw ApiError.invalidFields([{ field: 'chatUserId', code: 'field_invalid' }]);
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.connected(client, provider.id, false);
      if (row.mode !== 'mock') throw new ApiError(409, 'integration_mock_only');
      // Only as oneself: the caller's own linked chat user, or one nobody has linked (to try "link"
      // and "help"); never as another person's linked chat user. Buttons only as one's own link.
      const linked = (await client.query<{ user_id: string }>('SELECT user_id FROM integrations.chat_links WHERE connection_id = $1 AND chat_user_id = $2', [row.id, chatUserId])).rows[0];
      if (linked && linked.user_id !== company.userId) throw new ApiError(403, 'hub_chat_user_not_yours');
      if (input.decision !== undefined && !linked) throw new ApiError(403, 'hub_chat_user_not_yours');
      let action: { decision: Decision; token: string } | null = null;
      if (input.decision !== undefined) {
        if ((input.decision !== 'approve' && input.decision !== 'reject') || typeof input.messageId !== 'string') throw ApiError.invalidFields([{ field: 'decision', code: 'field_invalid' }]);
        const found = (await client.query<{ data: { actions?: { decision: string; token: string }[] } }>(`SELECT data FROM integrations.hub_mock_objects WHERE provider = $1 AND object = 'messages' AND external_id = $2`, [provider.id, input.messageId])).rows[0];
        const token = found?.data.actions?.find((one) => one.decision === input.decision)?.token;
        if (!token) throw ApiError.notFound();
        action = { decision: input.decision, token };
      }
      const text = typeof input.text === 'string' ? input.text.slice(0, 200) : '';
      const secret = row.webhook_secret_encrypted ? this.hub.box.open(row.webhook_secret_encrypted, hubContext(company.tenantId, provider.id, 'webhook')) : null;
      if (!secret) throw new ApiError(409, 'hub_not_connected');
      return { row, action, text, secret };
    });
    const { raw, contentType } = chatBody(provider.id as ChatProvider, chatUserId, prepared.text, prepared.action, now);
    const path = `/v1/public/connector-webhooks/${prepared.row.id}`;
    const headers = signatureHeaders(provider.webhook!, prepared.secret, raw, { method: 'POST', url: `${this.config.apiPublicUrl}${path}` }, now);
    await this.sync.receiveWebhook(prepared.row.id, Buffer.from(raw), (name) => headers[name.toLowerCase()], { method: 'POST', path, contentType, clientIp: null }, now);
    const last = await this.database.inTenant(company.tenantId, async (client) => (await mockMessages(client, provider.id)).find((one) => one.kind === 'reply' && one.to === chatUserId));
    return { reply: last?.text ?? null };
  }

  private async connected(client: pg.PoolClient, provider: string, lock: boolean): Promise<ConnectionRow> {
    const row = await this.hub.row(client, provider, lock);
    if (!row || row.status !== 'connected') throw new ApiError(409, 'hub_not_connected');
    return row;
  }
}

function chatProvider(hub: HubService, id: string): ProviderDef {
  if (!(CHAT_PROVIDERS as readonly string[]).includes(id)) throw ApiError.notFound();
  return hub.provider(id);
}

function settingsOf(row: ConnectionRow | null): ChatSettings {
  const settings = (row?.settings ?? {}) as Record<string, unknown>;
  return {
    channel: typeof settings.channel === 'string' && settings.channel ? settings.channel : null,
    approvals: settings.alertApprovals !== false,
    syncFailures: settings.alertSyncFailures !== false,
    insights: settings.alertInsights !== false,
  };
}

/** Insight alerts start from the newest one there is (no flood of old ones). */
async function insightsStart(client: pg.PoolClient): Promise<string> {
  const last = (await client.query<{ at: string; id: string }>('SELECT created_at::text AS at, id FROM insights.anomalies ORDER BY created_at DESC, id DESC LIMIT 1')).rows[0];
  return last ? `${last.at}|${last.id}` : '1970-01-01 00:00:00+00|00000000-0000-0000-0000-000000000000';
}

function codeHash(code: string): string {
  return createHash('sha256').update(`whin-chat-link:${code}`).digest('hex');
}

function message(kind: ChatMessage['kind'], channel: string | null, to: string | null, text: string, actions: ChatMessage['actions'], now: Date, about?: string): RemoteRecord {
  const id = `msg_${kind}_${about ?? createHash('sha256').update(`${to}:${text}:${now.toISOString()}:${Math.random()}`).digest('hex').slice(0, 16)}`;
  return { id, data: { kind, channel, to, text: text.slice(0, 500), actions, at: now.toISOString() }, updatedAt: now.toISOString() };
}

async function mockMessages(client: pg.PoolClient, provider: string): Promise<ChatMessage[]> {
  const { rows } = await client.query<{ external_id: string; data: Record<string, unknown> }>(`SELECT external_id, data FROM integrations.hub_mock_objects WHERE provider = $1 AND object = 'messages' ORDER BY seq DESC LIMIT 20`, [provider]);
  return rows.map((row) => ({
    id: row.external_id,
    kind: row.data.kind as ChatMessage['kind'],
    channel: (row.data.channel as string | null) ?? null,
    to: (row.data.to as string | null) ?? null,
    text: String(row.data.text ?? ''),
    at: String(row.data.at ?? ''),
    actions: Array.isArray(row.data.actions) ? (row.data.actions as ChatMessage['actions']) : [],
  }));
}

async function personOf(client: pg.PoolClient, userId: string): Promise<{ name: string; language: Language } | null> {
  const row = (await client.query<{ name: string; preferred_language: string | null }>('SELECT name, preferred_language FROM identity.users WHERE id = $1', [userId])).rows[0];
  if (!row) return null;
  const language = (LANGUAGES as readonly string[]).includes(row.preferred_language ?? '') ? (row.preferred_language as Language) : 'en';
  return { name: row.name, language };
}

/** The person's place in this company today (role, brands); null when they are no longer a member. */
async function companyOf(client: pg.PoolClient, tenantId: string, userId: string, userName: string): Promise<CompanyContext | null> {
  const membership = (await client.query<{ role: RoleKey }>('SELECT role FROM identity.memberships WHERE user_id = $1', [userId])).rows[0];
  if (!membership) return null;
  const brandIds = BRAND_SCOPED_ROLES.includes(membership.role) ? (await client.query<{ brand_id: string }>('SELECT brand_id FROM identity.membership_brands WHERE user_id = $1 ORDER BY brand_id', [userId])).rows.map((one) => one.brand_id) : null;
  return { tenantId, role: membership.role, userId, userName, permissions: permissionsOf(membership.role), brandIds };
}

/** Slack sends slash commands and button clicks as forms ("payload" holds a click's JSON). */
function readSlackBody(raw: Buffer, contentType: string): unknown {
  if (contentType !== 'application/x-www-form-urlencoded') return JSON.parse(raw.toString('utf8'));
  const form = new URLSearchParams(raw.toString('utf8'));
  const payload = form.get('payload');
  if (payload !== null) return { interaction: JSON.parse(payload) as unknown };
  return { command: form.get('command'), text: form.get('text'), user_id: form.get('user_id') };
}

function fromSlack(body: unknown): Incoming | null {
  const value = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const interaction = value.interaction && typeof value.interaction === 'object' ? (value.interaction as Record<string, unknown>) : null;
  if (interaction) {
    const user = (interaction.user ?? {}) as Record<string, unknown>;
    const first = (Array.isArray(interaction.actions) ? interaction.actions[0] : null) as Record<string, unknown> | null;
    const decision = first?.action_id;
    if (typeof user.id !== 'string' || !CHAT_USER.test(user.id) || (decision !== 'approve' && decision !== 'reject') || typeof first?.value !== 'string') return null;
    return { chatUserId: user.id, text: null, action: { decision, token: first.value } };
  }
  if (typeof value.user_id !== 'string' || !CHAT_USER.test(value.user_id)) return null;
  return { chatUserId: value.user_id, text: typeof value.text === 'string' ? value.text.slice(0, 200) : '', action: null };
}

/** Teams: a bot activity; a card button sends { decision, token } as the activity's value. */
function fromTeams(body: unknown): Incoming | null {
  const value = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const from = (value.from ?? {}) as Record<string, unknown>;
  if (value.type !== 'message' || typeof from.id !== 'string' || !CHAT_USER.test(from.id)) return null;
  const card = value.value && typeof value.value === 'object' ? (value.value as Record<string, unknown>) : null;
  if (card) {
    if ((card.decision !== 'approve' && card.decision !== 'reject') || typeof card.token !== 'string') return null;
    return { chatUserId: from.id, text: null, action: { decision: card.decision, token: card.token } };
  }
  return { chatUserId: from.id, text: typeof value.text === 'string' ? value.text.slice(0, 200) : '', action: null };
}

/** What Slack or Teams would send for a message or a click (mock and tests). */
export function chatBody(provider: ChatProvider, chatUserId: string, text: string, action: { decision: Decision; token: string } | null, now: Date): { raw: string; contentType: string } {
  if (provider === 'teams') {
    const activity = { type: 'message', id: `act-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`, timestamp: now.toISOString(), from: { id: chatUserId }, ...(action ? { value: action } : { text }) };
    return { raw: JSON.stringify(activity), contentType: 'application/json' };
  }
  const form = action
    ? new URLSearchParams({ payload: JSON.stringify({ type: 'block_actions', trigger_id: `${now.getTime()}.${Math.random().toString(36).slice(2, 8)}`, user: { id: chatUserId }, actions: [{ action_id: action.decision, value: action.token }] }) })
    : new URLSearchParams({ command: '/whin', text, user_id: chatUserId, trigger_id: `${now.getTime()}.${Math.random().toString(36).slice(2, 8)}` });
  return { raw: form.toString(), contentType: 'application/x-www-form-urlencoded' };
}
