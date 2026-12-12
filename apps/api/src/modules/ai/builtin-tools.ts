// M02-04: the first, small and safe set of tools (the Audience agent, M01-07, builds on them).
// Each goes through the existing service with the person's company context, so brand scope,
// consent defaults and validation stay exactly as on the screens.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ContactsService } from '../contacts/contacts.service.js';
import { parseCheckRequest } from '../country-packs/send-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { SegmentsService } from '../segments/segments.service.js';
import { AGENT_KEYS, type AgentKey, COMPLIANCE_GUARD } from './agents.js';
import { appLink, LINK_PAGES } from './copilot-links.js';
import { type JsonSchema, ToolRegistry } from './tool-registry.js';
import { ApiError } from '../../errors/api-error.js';
import type { RuleDocument } from '../segments/segment-rules.js';
import { describeRules } from '../segments/segment-rules-describe.js';
import { explainDraft, rulesGuide } from '../segments/segment-rules-guide.js';

const EVERY_AGENT: AgentKey[] = AGENT_KEYS.filter((agent) => agent !== COMPLIANCE_GUARD);
/** M02-02: the copilot only reads; it never gets a write tool. */
const WRITING_AGENTS: AgentKey[] = EVERY_AGENT.filter((agent) => agent !== 'copilot');
const PURPOSES: JsonSchema = { type: 'array', maxItems: 5, items: { enum: ['email', 'whatsapp', 'sms', 'calls', 'profiling'] } };
// M01-07: the real shape of a rule document (the live check showed a loose "object" let the model
// guess). Conditions are checked in full by the segments service; segments.draft explains them.
const RULES: JsonSchema = {
  type: 'object',
  description: 'A segment rule document: {"version":1,"root":{"op":"and","rules":[{"type":"field","field":"city","operator":"equals","value":"Dubai"}]}}',
  properties: {
    version: { enum: [1] },
    root: { type: 'object', properties: { op: { enum: ['and', 'or'] }, rules: { type: 'array', maxItems: 50, items: { type: 'object' } } }, required: ['op', 'rules'], additionalProperties: false },
  },
  required: ['version', 'root'],
  additionalProperties: false,
};

@Injectable()
export class BuiltinTools implements OnModuleInit {
  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
  ) {}

  onModuleInit(): void {
    this.registry.register<{ query: string; limit?: number }>({
      name: 'contacts.search',
      description: 'Find contacts by name, email, phone or company (at most 20).',
      agentScope: EVERY_AGENT,
      permission: 'contacts:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 200 }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['query'], additionalProperties: false },
      handler: async ({ company }, input) => {
        const found = await this.contacts.list(company, { q: input.query });
        return {
          total: found.total,
          items: found.items.slice(0, input.limit ?? 10).map((contact) => ({ id: contact.id, displayName: contact.displayName, email: contact.email, city: contact.city, country: contact.country })),
        };
      },
    });

    this.registry.register<{ rules: unknown; marketableFor?: string[] }>({
      name: 'segments.preview',
      description: 'Count who a segment rule document would include (consent applied) and show a few of them.',
      agentScope: EVERY_AGENT,
      permission: 'segments:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: { rules: RULES, marketableFor: PURPOSES }, required: ['rules'], additionalProperties: false },
      handler: async ({ company }, input) => {
        const preview = await this.segments.preview(company, { rules: input.rules, ...(input.marketableFor ? { marketableFor: input.marketableFor } : {}) });
        return { matched: preview.matched, count: preview.count, excluded: preview.excluded, marketableFor: preview.marketableFor, sample: preview.sample.slice(0, 5).map((item) => ({ displayName: item.displayName, city: item.city })) };
      },
    });

    // M02 live eval: "How many customers can I email?" in one step. Counts through the segment
    // preview (brand scope and consent applied exactly as on the screens); no names come back.
    this.registry.register<{ country?: string; city?: string; tag?: string; marketableFor?: string[] }>({
      name: 'contacts.count',
      description: 'Count active contacts, optionally by country (IN, AE), city or tag, and only those you may contact for a purpose (marketableFor, e.g. ["email"]). Answers {total, marketable (consent applied), excluded}.',
      agentScope: EVERY_AGENT,
      permission: 'segments:view',
      kind: 'read',
      inputSchema: {
        type: 'object',
        properties: { country: { type: 'string', maxLength: 2 }, city: { type: 'string', maxLength: 100 }, tag: { type: 'string', maxLength: 40 }, marketableFor: PURPOSES },
        additionalProperties: false,
      },
      handler: async ({ company }, input) => {
        const rules: Record<string, unknown>[] = [];
        if (input.country) rules.push({ type: 'field', field: 'country', operator: 'in', value: [input.country.toUpperCase()] });
        if (input.city) rules.push({ type: 'field', field: 'city', operator: 'equals', value: input.city });
        if (input.tag) rules.push({ type: 'field', field: 'tags', operator: 'in', value: [input.tag.toLowerCase()] });
        // No filter: every contact (a group cannot be empty).
        if (!rules.length) rules.push({ op: 'or', rules: [{ type: 'field', field: 'city', operator: 'is_empty' }, { type: 'field', field: 'city', operator: 'is_not_empty' }] });
        const preview = await this.segments.preview(company, { rules: { version: 1, root: { op: 'and', rules } }, ...(input.marketableFor?.length ? { marketableFor: input.marketableFor } : {}) });
        // total: every matching contact; marketable: those you may contact for marketableFor.
        return { total: preview.matched, marketable: preview.count, excluded: preview.excluded, marketableFor: preview.marketableFor };
      },
    });

    // M01-07: the Audience agent's draft tool. Its input IS the rule document; the description holds
    // the full format (from the validator's own constants) with this company's fields, lists and
    // segments; a wrong draft is refused with each problem's path, expectation, value and a hint.
    this.registry.register<Record<string, unknown>>({
      name: 'segments.draft',
      description: 'Check a draft segment (a rule document) and count who it would include, with consent applied. Changes nothing.',
      describe: async ({ company }) => rulesGuide(await this.segments.draftContext(company)),
      agentScope: ['audience'],
      permission: 'segments:view',
      kind: 'read',
      // Deliberately loose here: explainDraft checks everything and says exactly what is wrong.
      inputSchema: { type: 'object', description: '{"version":1,"root":{"op":"and"|"or","rules":[conditions or groups]},"marketableFor"?:["email"]} as described below' },
      handler: async ({ company, language }, input) => {
        const context = await this.segments.draftContext(company);
        const problems = explainDraft(input, context);
        if (problems.length) throw new ApiError(400, 'validation_failed', [{ field: 'rules', code: 'field_invalid' }], {}, { problems });
        const rules = { version: 1, root: input.root } as RuleDocument;
        const marketableFor = (input.marketableFor as string[] | undefined) ?? ['email'];
        const preview = await this.segments.preview(company, { rules, marketableFor });
        return { valid: true, count: preview.count, matched: preview.matched, excluded: preview.excluded, marketableFor: preview.marketableFor, description: describeRules(rules, language, context) };
      },
    });

    this.registry.register<{ name: string; description?: string; rules: unknown; marketableFor?: string[] }>({
      name: 'segments.create',
      description: 'Save a new dynamic segment (consent filter always on).',
      agentScope: WRITING_AGENTS,
      permission: 'segments:edit',
      kind: 'write',
      actionType: 'segment',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', maxLength: 120 }, description: { type: 'string', maxLength: 500 }, rules: RULES, marketableFor: PURPOSES },
        required: ['name', 'rules'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldCreateSegment: input.name, marketableFor: input.marketableFor ?? ['email'] }),
      handler: async ({ company }, input) => {
        // Never with the consent filter off: that stays an Owner's own decision (WD-26).
        const segment = await this.segments.create(company, 'segment', { name: input.name, description: input.description ?? null, rules: input.rules, ...(input.marketableFor ? { marketableFor: input.marketableFor } : {}) });
        return { id: segment.id, name: segment.name, memberCount: segment.memberCount, excludedCount: segment.excludedCount };
      },
      // M29-08: undo archives the segment (refused while another segment uses it).
      undoData: (_input, output) => ({ id: (output as { id: string }).id }),
      undo: async ({ company }, data) => {
        const segment = await this.segments.setStatus(company, 'segment', (data as { id: string }).id, { status: 'archived' });
        return { archived: segment.id };
      },
    });

    this.registry.register<{ send: unknown }>({
      name: 'countryPacks.check',
      description: 'Check an intended send (channel, category, recipient country, consent, time) against the country rules.',
      agentScope: EVERY_AGENT,
      permission: 'country-packs:check',
      kind: 'read',
      inputSchema: { type: 'object', properties: { send: { type: 'object', description: 'As POST /v1/country-packs/check takes it.' } }, required: ['send'], additionalProperties: false },
      handler: async ({ language }, input) => {
        const { pack, send } = parseCheckRequest(input, this.packs.all());
        const result = this.packs.check(pack, send, language);
        return { outcome: result.outcome, reasons: result.reasons.map((reason) => ({ code: reason.code, message: reason.message })) };
      },
    });

    // M02-02: the copilot's "navigate" tool. It changes nothing: it only says whether a screen can
    // be opened for this person with these values (the link). Every role holds its permission;
    // the page's own permission is checked in appLink.
    this.registry.register<Record<string, unknown>>({
      name: 'app.navigate',
      description: 'Get the in-app link to a screen (with values prefilled) to offer the person as a button. Changes nothing.',
      agentScope: ['copilot'],
      permission: 'country-packs:view',
      kind: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          page: { enum: [...LINK_PAGES] },
          id: { type: 'string', maxLength: 36 },
          query: { type: 'string', maxLength: 100 },
          tag: { type: 'string', maxLength: 40 },
          rules: RULES,
          name: { type: 'string', maxLength: 120 },
          describe: { type: 'string', maxLength: 500 },
          pack: { type: 'string', maxLength: 2 },
          channel: { type: 'string', maxLength: 20 },
          category: { type: 'string', maxLength: 30 },
          text: { type: 'string', maxLength: 1000 },
        },
        required: ['page'],
        additionalProperties: false,
      },
      handler: async ({ company }, input) => {
        const link = appLink(company, input);
        return link ? { href: link.href } : { href: null, note: 'Not available to this person.' };
      },
    });
  }
}
