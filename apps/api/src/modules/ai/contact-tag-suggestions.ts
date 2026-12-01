// M02-03: the first real suggestion target, "contact tags" (decision recorded in the hand-test
// guide): the Audience agent suggests a few tags for a contact from its timeline (activity counts
// and short summaries, with personal data redacted by the gateway). Accept adds the tags through
// ContactsService; Undo removes exactly the tags that Accept added (not tags that were already there).
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { AiGateway } from './ai-gateway.js';
import { AgentsService } from './agents.service.js';
import { SuggestionTargets } from './suggestion-targets.js';
import { type SuggestionReason, SuggestionsService, type SuggestionView } from './suggestions.service.js';

export const CONTACT_TAGS = 'contact_tags';
const TAG = /^[a-z0-9][a-z0-9-]{1,29}$/;
const MAX_TAGS = 3;
/** The reasons the app can put into words (EN/AR/HI); others are dropped. */
export const TAG_REASONS = ['purchases', 'engagement', 'little_activity', 'city', 'inactive'] as const;

const SYSTEM =
  'You are the Audience agent of WHIN-MKT. Suggest up to 3 short tags (lower case, words joined by "-") that would help a marketer group this contact, ' +
  'based only on the activity data given. Do not repeat existing tags. Answer with one JSON object: ' +
  '{"tags":["..."],"confidence":<0 to 1: how sure you are>,"reasons":[{"code":"purchases|engagement|little_activity|city|inactive","params":{"count":<n>,"days":<n>,"city":"..."}}]}.';

const SCHEMA = {
  type: 'object',
  properties: {
    tags: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'number' },
    reasons: { type: 'array', items: { type: 'object' } },
  },
  required: ['tags', 'confidence'],
};

export function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags = value.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim().toLowerCase().replace(/[\s_]+/g, '-'));
  return [...new Set(tags.filter((tag) => TAG.test(tag)))].slice(0, MAX_TAGS);
}

function cleanReasons(value: unknown): SuggestionReason[] {
  if (!Array.isArray(value)) return [];
  const out: SuggestionReason[] = [];
  for (const item of value.slice(0, 5)) {
    const reason = item as { code?: unknown; params?: Record<string, unknown> } | null;
    if (!reason || !(TAG_REASONS as readonly string[]).includes(reason.code as string)) continue;
    const params: Record<string, string | number> = {};
    for (const key of ['count', 'days'] as const) {
      const number = reason.params?.[key];
      if (typeof number === 'number' && Number.isInteger(number) && number >= 0 && number < 1_000_000) params[key] = number;
    }
    if (typeof reason.params?.city === 'string') params.city = reason.params.city.slice(0, 60);
    out.push({ code: reason.code as string, params });
  }
  return out;
}

@Injectable()
export class ContactTagSuggestions implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SuggestionTargets) private readonly targets: SuggestionTargets,
    @Inject(SuggestionsService) private readonly suggestions: SuggestionsService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  onModuleInit(): void {
    this.targets.register({
      type: CONTACT_TAGS,
      permission: 'contacts:edit',
      check: (value) => {
        const tags = cleanTags(value);
        if (!tags.length || !Array.isArray(value) || tags.length !== value.length) throw ApiError.invalidFields([{ field: 'value', code: 'field_invalid' }]);
        return tags;
      },
      apply: async (client, company, change) => {
        const { added } = await this.contacts.changeTags(client, company, change.targetId, { add: cleanTags(change.value) }, { suggestedBy: change.agentName });
        return { added };
      },
      revert: async (client, company, change) => {
        const added = cleanTags((change.applied as { added?: unknown } | null)?.added);
        await this.contacts.changeTags(client, company, change.targetId, { remove: added }, { undoneSuggestionOf: change.agentName });
      },
      describe: (value) => {
        const tags = Array.isArray(value) ? value : ((value as { added?: unknown } | null)?.added ?? []);
        return cleanTags(tags).join(', ');
      },
      afterCommit: (company, targetId) => this.contacts.queueCrmPush(company.tenantId, targetId),
      // CW-7: only people who may see the contact (brand scope) see its suggestions.
      visible: async (company, targetId) => {
        await this.contacts.get(company, targetId);
      },
    });
  }

  /** POST /v1/ai/suggestions/contact-tags { contactId }: the open suggestion, or a new one. */
  async suggest(company: CompanyContext, body: unknown): Promise<SuggestionView> {
    // Suggestions fill a change the person could make by hand: they need contacts:edit.
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const { contactId } = objectWithOnly(body, ['contactId']);
    if (typeof contactId !== 'string') throw ApiError.invalidFields([{ field: 'contactId', code: 'field_invalid' }]);
    // MF-2: the Audience agent must be on (409 agent_off), and the person within the chip's limit.
    await this.agents.ensureFeature(company, 'audience', 'suggest.contact_tags');
    const contact = await this.contacts.get(company, contactId);
    if (contact.status !== 'active') throw new ApiError(409, 'contact_archived');
    const open = await this.database.inTenant(company.tenantId, (client) => this.suggestions.open(client, CONTACT_TAGS, contact.id));
    if (open) return (await this.suggestions.list(company, { targetType: CONTACT_TAGS, targetId: contact.id })).items.find((item) => item.id === open.id)!;

    const timeline = await this.contacts.timeline(company, contact.id);
    const count = (type: string) => timeline.items.filter((event) => event.type === type).length;
    const purchases = timeline.items.filter((event) => event.type === 'purchase');
    const signals = {
      events: timeline.items.length,
      purchases: purchases.length,
      opens: count('message_opened'),
      clicks: count('message_clicked'),
      visits: count('page_visit'),
      forms: count('form_submitted'),
      daysSinceLastPurchase: purchases[0] ? Math.floor((Date.now() - Date.parse(purchases[0].occurredAt)) / 86_400_000) : null,
    };
    const facts = { signals, city: contact.city, existingTags: contact.tags, recent: timeline.items.slice(0, 10).map((event) => `${event.type}: ${JSON.stringify(event.summary ?? {}).slice(0, 160)}`) };
    const answer = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'audience',
      purpose: 'suggest.contact_tags',
      system: SYSTEM,
      messages: [{ role: 'user', content: 'Suggest tags for this contact.' }],
      data: [{ label: 'contact_activity', text: JSON.stringify(facts) }],
      knownNames: [contact.displayName],
      json: true,
      schema: SCHEMA,
      validate: (value: unknown) => typeof value === "object" && value !== null && Array.isArray((value as { tags?: unknown }).tags),
      maxTokens: 400,
      meta: { signals },
    });
    const json = answer.json as { tags: unknown; confidence?: unknown; reasons?: unknown };
    const tags = cleanTags(json.tags).filter((tag) => !contact.tags.includes(tag));
    if (!tags.length) throw new ApiError(409, 'suggestion_none');
    const confidence = typeof json.confidence === 'number' && Number.isFinite(json.confidence) ? json.confidence : 0.5;
    return this.database.inTenant(company.tenantId, (client) =>
      this.suggestions.create(client, company, { agent: 'audience', targetType: CONTACT_TAGS, targetId: contact.id, field: 'tags', proposed: tags, confidence, reasons: cleanReasons(json.reasons) }),
    );
  }
}
