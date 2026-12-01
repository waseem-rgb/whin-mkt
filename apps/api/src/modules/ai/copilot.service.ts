// M02-02: the WHIN AI copilot. A question runs the copilot agent (read tools only, "Suggest only")
// through the wave-A runtime and gateway (budget, residency, redaction, run log). Its final answer
// is turned into cards here, never trusted as is: contact lists and segment previews are looked up
// again with the person's own permissions, links are built by appLink, text is cut to size.
// Conversations belong to one person: every query filters on the company (RLS) and the person.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type ErrorCode, isErrorCode, type Language, messageIn } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { resetAiLimits, countUse } from './ai-scope.js';
import { AgentsService, type RunView } from './agents.service.js';
import { type AppLink, appLink, encodeRules } from './copilot-links.js';

export const COPILOT_PAGES = ['home', 'contacts', 'segments', 'inbox', 'settings', 'other'] as const;

export type CopilotCard =
  | { type: 'text'; text: string }
  | { type: 'metric'; label: string; value: string }
  | { type: 'contacts'; query: string; total: number; items: { id: string; displayName: string; city: string | null }[] }
  | { type: 'segment'; count: number; excluded: number; marketableFor: string[]; sample: { displayName: string; city: string | null }[]; link: AppLink | null }
  | { type: 'suggestion'; title: string; text: string; confidence: number; reasons: string[] };

export type CopilotMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  cards: CopilotCard[];
  actions: AppLink[];
  error: { code: string; message: string } | null;
  createdAt: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

@Injectable()
export class CopilotService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Tests and the evaluation only. */
  async resetRateLimits(): Promise<void> {
    await resetAiLimits(this.database.pool);
  }

  async ask(company: CompanyContext, language: Language, body: unknown): Promise<{ conversation: { id: string; title: string }; messages: CopilotMessage[] }> {
    const input = objectWithOnly(body, ['question', 'conversationId', 'page']);
    const question = str(input.question, 1001);
    if (!question || question.length > 1000) throw ApiError.invalidFields([{ field: 'question', code: 'field_invalid' }]);
    const page = (COPILOT_PAGES as readonly string[]).includes(input.page as string) ? (input.page as string) : 'other';
    if (input.conversationId !== undefined && (typeof input.conversationId !== 'string' || !UUID.test(input.conversationId))) throw ApiError.notFound();
    // CW-10: questions per person per minute, in identity.rate_limits (AI_LIMITS.copilot).
    await countUse(this.database.pool, company, 'copilot', 'copilot_rate_limited');

    const { conversation, history, userMessage } = await this.database.inTenant(company.tenantId, async (client) => {
      let found: { id: string; title: string };
      if (input.conversationId) {
        const { rows } = await client.query<{ id: string; title: string }>('SELECT id, title FROM ai.conversations WHERE id = $1 AND user_id = $2 FOR UPDATE', [input.conversationId, company.userId]);
        if (!rows[0]) throw ApiError.notFound();
        found = rows[0];
      } else {
        const { rows } = await client.query<{ id: string; title: string }>('INSERT INTO ai.conversations (user_id, title) VALUES ($1, $2) RETURNING id, title', [company.userId, question.slice(0, 120)]);
        found = rows[0]!;
      }
      const earlier = await client.query<{ role: string; text: string }>(
        `SELECT role, text FROM ai.conversation_messages WHERE conversation_id = $1 AND error_code IS NULL ORDER BY created_at DESC LIMIT 6`,
        [found.id],
      );
      const saved = await this.addMessage(client, found.id, { role: 'user', text: question });
      return { conversation: found, history: earlier.rows.reverse(), userMessage: saved };
    });

    // The request the agent sees: the page, a short memory of this conversation, the question.
    const memory = history.map((item) => `${item.role === 'user' ? 'Person' : 'You'}: ${item.text.slice(0, 200)}`).join('\n');
    const request = [`Page the person is on: ${page}.`, memory ? `Earlier in this conversation:\n${memory}` : '', `Question: ${question}`].filter(Boolean).join('\n').slice(-2000);

    let answer: { text: string; cards: CopilotCard[]; actions: AppLink[]; errorCode: string | null; runId: string | null };
    try {
      const run = await this.agents.run({ agent: 'copilot', company, input: request, dryRun: false, language });
      if (run.status !== 'done') answer = { text: '', cards: [], actions: [], errorCode: run.outcomeCode ?? 'ai_invalid_output', runId: run.id };
      else {
        const cards = await this.cardsOf(company, run.answer);
        answer = { ...cards, actions: withCountryPackCheck(company, question, run, cards.actions), errorCode: null, runId: run.id };
      }
    } catch (error) {
      // The gateway's friendly refusals (budget, region, off, unavailable…) become the answer.
      if (!(error instanceof ApiError) || !/^(ai_|agent_)/.test(error.code)) throw error;
      answer = { text: '', cards: [], actions: [], errorCode: error.code, runId: null };
    }

    const assistant = await this.database.inTenant(company.tenantId, async (client) => {
      await client.query('UPDATE ai.conversations SET updated_at = now() WHERE id = $1', [conversation.id]);
      return this.addMessage(client, conversation.id, { role: 'assistant', ...answer });
    });
    return { conversation, messages: [userMessage, assistant].map((row) => messageView(row, language)) };
  }

  /** The model's final answer → checked cards and links. */
  private async cardsOf(company: CompanyContext, raw: unknown): Promise<{ text: string; cards: CopilotCard[]; actions: AppLink[] }> {
    const answer = record(raw) ?? {};
    const text = str(answer.summary, 2000);
    const cards: CopilotCard[] = [];
    for (const item of (Array.isArray(answer.cards) ? answer.cards : []).slice(0, 4)) {
      const card = record(item);
      if (!card) continue;
      if (card.type === 'text' && str(card.text, 2000)) cards.push({ type: 'text', text: str(card.text, 2000) });
      else if (card.type === 'metric' && str(card.label, 80) && (typeof card.value === 'number' || str(card.value, 40)))
        cards.push({ type: 'metric', label: str(card.label, 80), value: typeof card.value === 'number' ? String(card.value) : str(card.value, 40) });
      else if (card.type === 'contacts' && can(company, 'contacts:view')) {
        const query = str(card.query, 100);
        const found = await this.contacts.list(company, { q: query }).catch(() => null);
        if (found) cards.push({ type: 'contacts', query, total: found.total, items: found.items.slice(0, 5).map((contact) => ({ id: contact.id, displayName: contact.displayName, city: contact.city })) });
      } else if (card.type === 'segment' && can(company, 'segments:view') && encodeRules(card.rules)) {
        const marketableFor = Array.isArray(card.marketableFor) ? card.marketableFor.filter((value) => typeof value === 'string').slice(0, 5) : undefined;
        const preview = await this.segments.preview(company, { rules: card.rules, ...(marketableFor?.length ? { marketableFor } : {}) }).catch(() => null);
        if (preview)
          cards.push({
            type: 'segment',
            count: preview.count,
            excluded: preview.excluded,
            marketableFor: preview.marketableFor,
            sample: preview.sample.slice(0, 5).map((item) => ({ displayName: item.displayName, city: item.city })),
            link: appLink(company, { page: 'newSegment', rules: card.rules }),
          });
      } else if (card.type === 'suggestion' && str(card.text, 1000)) {
        const confidence = typeof card.confidence === 'number' && Number.isFinite(card.confidence) ? Math.min(1, Math.max(0, card.confidence)) : 0.5;
        const reasons = (Array.isArray(card.reasons) ? card.reasons : []).map((reason) => str(reason, 300)).filter(Boolean).slice(0, 5);
        cards.push({ type: 'suggestion', title: str(card.title, 120), text: str(card.text, 1000), confidence: Math.round(confidence * 100) / 100, reasons });
      }
    }
    const actions: AppLink[] = [];
    for (const item of (Array.isArray(answer.actions) ? answer.actions : []).slice(0, 6)) {
      if (actions.length >= 3) break;
      const link = record(item) && appLink(company, record(item)!);
      if (link && !actions.some((action) => action.href === link.href)) actions.push(link);
    }
    if (!text && cards.length === 0) return { text: '', cards: [{ type: 'text', text: '…' }], actions };
    return { text, cards, actions };
  }

  private async addMessage(client: pg.PoolClient, conversationId: string, message: { role: 'user' | 'assistant'; text: string; cards?: CopilotCard[]; actions?: AppLink[]; errorCode?: string | null; runId?: string | null }): Promise<MessageRow> {
    const { rows } = await client.query<MessageRow>(
      `INSERT INTO ai.conversation_messages (conversation_id, role, text, cards, actions, error_code, run_id) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, role, text, cards, actions, error_code, created_at`,
      [conversationId, message.role, message.text.slice(0, 4000), JSON.stringify(message.cards ?? []), JSON.stringify(message.actions ?? []), message.errorCode ?? null, message.runId ?? null],
    );
    return rows[0]!;
  }

  async list(company: CompanyContext): Promise<{ items: { id: string; title: string; updatedAt: string }[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; title: string; updated_at: Date }>('SELECT id, title, updated_at FROM ai.conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 20', [company.userId]);
      return { items: rows.map((row) => ({ id: row.id, title: row.title, updatedAt: row.updated_at.toISOString() })) };
    });
  }

  async get(company: CompanyContext, language: Language, id: string): Promise<{ conversation: { id: string; title: string }; messages: CopilotMessage[] }> {
    if (!UUID.test(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; title: string }>('SELECT id, title FROM ai.conversations WHERE id = $1 AND user_id = $2', [id, company.userId]);
      if (!rows[0]) throw ApiError.notFound();
      const messages = await client.query<MessageRow>('SELECT id, role, text, cards, actions, error_code, created_at FROM ai.conversation_messages WHERE conversation_id = $1 ORDER BY created_at, role DESC', [id]);
      return { conversation: rows[0], messages: messages.rows.map((row) => messageView(row, language)) };
    });
  }

  async remove(company: CompanyContext, id: string): Promise<void> {
    if (!UUID.test(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ title: string }>('DELETE FROM ai.conversations WHERE id = $1 AND user_id = $2 RETURNING title', [id, company.userId]);
      if (!rows[0]) throw ApiError.notFound();
      // The title is the person's own question: not kept in the log.
      await this.audit.record(client, { action: 'delete', record: { type: 'ai_conversation', id } });
    });
  }
}

const SEND_CHANNEL = /\b(sms|text messages?|whats ?app)\b|رسال[ةه] نصي|رسائل نصي|إس إم إس|واتس ?اب|واتساب|एसएमएस|मैसेज|संदेश|व्हाट्स ?ऐप|व्हाट्सएप/i;
const SEND_TIMING = /\b(send|sending|sent|when|time|times|now|tonight|night|morning|evening|hours?|[ap]\.?m\.?|allowed|rules?|dnd|opt[ -]?out|consent|complian\w*)\b|إرسال|أرسل|ارسل|وقت|الآن|ليل|مساء|صباح|مسموح|قواعد|भेज|समय|अभी|रात|सुबह|शाम|नियम|अनुमति/i;
const PACK_WORDS: [string, RegExp][] = [
  ['AE', /\b(uae|emirates|dubai|abu dhabi|sharjah)\b|الإمارات|الامارات|دبي|أبوظبي|ابوظبي|الشارقة|यूएई|दुबई|अमीरात/i],
  ['IN', /\b(india|indian|mumbai|delhi|bengaluru|bangalore)\b|الهند|भारत|इंडिया|मुंबई|दिल्ली/i],
];

/**
 * M02 live eval: an answer about when or whether a message may be sent offers "Check this message
 * in Country packs", added here (not left to the model) when the agent used countryPacks.check or
 * the question is about SMS / WhatsApp sending. Only for people who may open that screen.
 */
export function withCountryPackCheck(company: CompanyContext, question: string, run: Pick<RunView, 'steps'>, actions: AppLink[]): AppLink[] {
  if (actions.some((action) => action.page === 'countryPackCheck')) return actions;
  const usedCheck = run.steps.some((step) => step.kind === 'tool' && step.tool === 'countryPacks.check');
  if (!usedCheck && !(SEND_CHANNEL.test(question) && SEND_TIMING.test(question))) return actions;
  const pack = PACK_WORDS.find(([, words]) => words.test(question))?.[0];
  const channel = /whats ?app|واتس ?اب|واتساب|व्हाट्स/i.test(question) ? 'whatsapp' : /\bsms\b|text message|نصي|إس إم إس|एसएमएस/i.test(question) ? 'sms' : undefined;
  const link = appLink(company, { page: 'countryPackCheck', ...(pack && { pack }), ...(channel && { channel }) });
  if (!link) return actions;
  return [link, ...actions].slice(0, 3);
}

type MessageRow = { id: string; role: 'user' | 'assistant'; text: string; cards: CopilotCard[]; actions: AppLink[]; error_code: string | null; created_at: Date };

function messageView(row: MessageRow, language: Language): CopilotMessage {
  const code = row.error_code;
  return {
    id: row.id,
    role: row.role,
    text: row.text,
    cards: row.cards,
    actions: row.actions,
    error: code ? { code, message: messageIn((isErrorCode(code) ? code : 'ai_unavailable') as ErrorCode, language) } : null,
    createdAt: row.created_at.toISOString(),
  };
}
