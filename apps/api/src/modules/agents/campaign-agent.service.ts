// M29-01 the Campaign agent (WD-424): a brief (goal in words, objective, channels, dates, optional
// budget, brand and segment) becomes a complete set of DRAFTS — the audience (the chosen segment or
// a new one), a message draft per message channel, a journey draft from the country's starter that
// fits the objective, practice ad drafts when ads are chosen, and the campaign draft with its dates
// (the schedule) linking them. Everything goes through registered tools, so each step obeys the
// policy (ask → Inbox) and is logged with its reason; nothing is submitted, scheduled, sent or spent.
// The texts are built from the brief (the planner picks and orders, it never writes the inputs).
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { OBJECTIVES } from '../campaigns/campaign-rules.js';
import { TemplatesService } from '../content/templates.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { isAmount } from '../identity/decimal-amount.js';
import { type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { JourneysService } from '../journeys/journeys.service.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { AuditService } from '../audit/audit.service.js';
import { type Candidate, AgentLoopService } from './loop.service.js';

export const BRIEF_CHANNELS = ['email', 'sms', 'whatsapp', 'push', 'ads'] as const;
export type BriefChannel = (typeof BRIEF_CHANNELS)[number];
/** The form's channel choices (a select), each a set of channels. */
export const CHANNEL_SETS = ['email', 'sms', 'email-sms', 'email-ads', 'email-sms-ads'] as const;
const MESSAGE_CHANNELS = ['email', 'sms', 'whatsapp', 'push'] as const;
/** The journey starter that fits each objective (all exist in India and the UAE). */
export const STARTER_FOR: Record<(typeof OBJECTIVES)[number], string> = { awareness: 'welcome', leads: 'lead_nurture', sales: 'abandoned_enquiry', retention: 'win_back', event: 'review_request', other: 'welcome' };
export const AD_PLATFORMS = ['meta', 'google'] as const;

export type Brief = {
  name: string;
  goal: string;
  objective: (typeof OBJECTIVES)[number];
  channels: BriefChannel[];
  startsOn: string | null;
  endsOn: string | null;
  budget: string | null;
  brandId: string | null;
  segmentId: string | null;
  language: Language;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string) => DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** Reads and checks a brief (pure; ApiError 400 with every problem). */
export function readBrief(body: unknown): Brief {
  const input = objectWithOnly(body ?? {}, ['name', 'goal', 'objective', 'channels', 'startsOn', 'endsOn', 'budget', 'brandId', 'segmentId', 'language']);
  const problems: FieldProblem[] = [];
  const text = (field: string, max: number) => {
    const value = typeof input[field] === 'string' ? (input[field] as string).trim() : '';
    if (!value || value.length > max) problems.push({ field, code: 'field_invalid' });
    return value;
  };
  const name = text('name', 120);
  const goal = text('goal', 1000);
  const objective = (OBJECTIVES as readonly unknown[]).includes(input.objective) ? (input.objective as Brief['objective']) : (problems.push({ field: 'objective', code: 'field_invalid' }), 'other');
  // An array of channels, or one of the form's sets ("email-sms-ads").
  const rawChannels = typeof input.channels === 'string' ? input.channels.split('-') : input.channels ?? ['email'];
  const channels = Array.isArray(rawChannels) && rawChannels.length && rawChannels.every((item) => (BRIEF_CHANNELS as readonly unknown[]).includes(item)) ? ([...new Set(rawChannels)] as BriefChannel[]) : (problems.push({ field: 'channels', code: 'field_invalid' }), []);
  const date = (field: 'startsOn' | 'endsOn') => {
    const value = input[field];
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !validDate(value)) return (problems.push({ field, code: 'field_invalid' }), null);
    return value;
  };
  const startsOn = date('startsOn');
  const endsOn = date('endsOn');
  if (startsOn && endsOn && endsOn < startsOn) problems.push({ field: 'endsOn', code: 'field_invalid' });
  const budgetIn = input.budget === undefined || input.budget === null || input.budget === '' ? null : String(input.budget);
  if (budgetIn !== null && !isAmount(budgetIn)) problems.push({ field: 'budget', code: 'field_invalid' });
  const id = (field: 'brandId' | 'segmentId') => {
    const value = input[field];
    if (value === undefined || value === null || value === '') return null;
    if (!isUuid(value)) return (problems.push({ field, code: 'field_invalid' }), null);
    return value as string;
  };
  const brandId = id('brandId');
  const segmentId = id('segmentId');
  const language = (['en', 'ar', 'hi'] as const).includes(input.language as Language) ? (input.language as Language) : 'en';
  if (problems.length) throw ApiError.invalidFields(problems);
  return { name, goal, objective, channels, startsOn, endsOn, budget: budgetIn, brandId, segmentId, language };
}

/** The message draft for one channel, built from the brief (pure). */
export function messageBody(channel: (typeof MESSAGE_CHANNELS)[number], brief: Brief): Record<string, unknown> {
  const goal = brief.goal.slice(0, 300);
  switch (channel) {
    case 'email':
      return { subject: brief.name.slice(0, 100), preheader: '', body: `Hello {{first_name|there}},\n\n${goal}\n\n{{company}}` };
    case 'sms':
      return { body: `${brief.name.slice(0, 60)}: ${goal.slice(0, 80)} Reply STOP to opt out.` };
    case 'whatsapp':
      return { body: `Hello {{first_name|there}}, ${goal.slice(0, 400)}`, footer: 'Reply Stop offers to opt out', buttons: [{ type: 'quick_reply', text: 'Stop offers' }] };
    case 'push':
      return { title: brief.name.slice(0, 50), body: goal.slice(0, 150) };
  }
}

/** Days between two dates, both counted (at least 1). */
export function daysOf(startsOn: string | null, endsOn: string | null): number {
  if (!startsOn || !endsOn) return 30;
  return Math.max(1, Math.round((Date.parse(endsOn) - Date.parse(startsOn)) / 86_400_000) + 1);
}

/** The brief's candidate actions (pure, given the brand, the country and whether the segment exists). */
export function campaignCandidates(brief: Brief, facts: { brandId: string; country: string; segmentExists: boolean }): Candidate[] {
  const out: Candidate[] = [];
  const messageChannels = brief.channels.filter((channel): channel is (typeof MESSAGE_CHANNELS)[number] => (MESSAGE_CHANNELS as readonly string[]).includes(channel));
  const marketableFor = messageChannels.filter((channel) => channel !== 'push');
  const audienceRef = brief.segmentId && facts.segmentExists ? brief.segmentId : { $ref: 'audience.id' };
  if (!(brief.segmentId && facts.segmentExists)) {
    out.push({
      key: 'audience',
      tool: 'segments.create',
      input: {
        name: `${brief.name} · audience`.slice(0, 120),
        description: `Made by the Campaign agent for: ${brief.goal}`.slice(0, 500),
        rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'in', value: [facts.country] }] } },
        ...(marketableFor.length ? { marketableFor } : {}),
      },
      title: 'Audience: a new segment of the company’s marketable people in its country',
      reason: brief.segmentId ? 'The chosen segment was not found, so a new one is proposed.' : 'No segment was chosen; a segment of marketable people in the country, consent filter on.',
    });
  }
  for (const channel of messageChannels) {
    out.push({
      key: `content-${channel}`,
      tool: 'content.draftMessage',
      input: { brandId: facts.brandId, channel, language: brief.language, name: `${brief.name} · ${channel}`.slice(0, 120), body: messageBody(channel, brief) },
      title: `A ${channel} message draft`,
      reason: `The brief asks for ${channel}; a first draft from the goal, in the brand's name, to be finished by a person.`,
    });
  }
  out.push({
    key: 'journey',
    tool: 'journeys.draftFromStarter',
    input: { starter: STARTER_FOR[brief.objective], brandId: facts.brandId, language: brief.language },
    title: `A journey draft (${STARTER_FOR[brief.objective].replace(/_/g, ' ')})`,
    reason: `The ${brief.objective} objective fits the ${STARTER_FOR[brief.objective].replace(/_/g, ' ')} journey; it stays a draft until a person activates it.`,
  });
  if (brief.channels.includes('ads')) {
    const days = daysOf(brief.startsOn, brief.endsOn);
    const daily = brief.budget ? (Math.floor((Number(brief.budget) * 100) / days / AD_PLATFORMS.length) / 100).toFixed(2) : null;
    for (const platform of AD_PLATFORMS) {
      out.push({
        key: `ad-${platform}`,
        tool: 'ads.draftPracticeAd',
        input: { platform, brandId: facts.brandId, name: `${brief.name} · ${platform}`.slice(0, 120), headline: brief.name.slice(0, 40), text: brief.goal.slice(0, 200), ...(daily ? { dailyBudget: daily } : {}), ...(brief.startsOn ? { startsOn: brief.startsOn } : {}), ...(brief.endsOn ? { endsOn: brief.endsOn } : {}) },
        title: `A practice ${platform} ad draft`,
        reason: daily ? `Ads were chosen; the budget split over ${days} days and two platforms is ${daily} a day each (practice only, nothing is spent).` : 'Ads were chosen; a practice ad draft with no budget (nothing is spent).',
      });
    }
  }
  out.push({
    key: 'campaign',
    tool: 'campaigns.draft',
    input: {
      name: brief.name,
      objective: brief.objective,
      segmentIds: [audienceRef],
      channels: brief.channels,
      message: brief.goal.slice(0, 2000),
      ...(brief.startsOn ? { startsOn: brief.startsOn } : {}),
      ...(brief.endsOn ? { endsOn: brief.endsOn } : {}),
      brandId: facts.brandId,
    },
    title: 'The campaign draft with its dates (the schedule)',
    reason: brief.startsOn ? `Ties the drafts together, planned from ${brief.startsOn}${brief.endsOn ? ` to ${brief.endsOn}` : ''}; a person submits it for approval.` : 'Ties the drafts together; a person sets the dates and submits it.',
  });
  return out;
}

@Injectable()
export class CampaignAgentService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(AgentLoopService) private readonly loop: AgentLoopService,
    @Inject(TemplatesService) private readonly templates: TemplatesService,
    @Inject(JourneysService) private readonly journeys: JourneysService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.registry.register<{ brandId: string; channel: string; language: string; name: string; body: Record<string, unknown> }>({
      name: 'content.draftMessage',
      description: 'Save a message template as a Draft (never submitted or approved; a person finishes and submits it).',
      agentScope: ['campaign', /* M29-06 */ 'support'],
      permission: 'content:edit',
      kind: 'write',
      actionType: 'draft',
      inputSchema: {
        type: 'object',
        properties: {
          brandId: { type: 'string', maxLength: 36 },
          channel: { enum: [...MESSAGE_CHANNELS] },
          language: { enum: ['en', 'ar', 'hi'] },
          name: { type: 'string', maxLength: 120 },
          body: { type: 'object' },
        },
        required: ['brandId', 'channel', 'language', 'name', 'body'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldCreateDraftTemplate: input.name, channel: input.channel }),
      handler: async ({ company }, input) => {
        const item = (await this.templates.create(company, { brandId: input.brandId, name: input.name, channel: input.channel, language: input.language, category: 'promotional', body: input.body })) as { id: string; name: string };
        return { id: item.id, name: item.name, link: `/content/templates/${item.id}` };
      },
    });

    this.registry.register<{ starter: string; brandId: string; language?: string }>({
      name: 'journeys.draftFromStarter',
      description: 'Make a Draft journey from one of the country pack’s starters (never activated; a person fills the placeholders and activates it).',
      agentScope: ['campaign'],
      permission: 'journeys:edit',
      kind: 'write',
      actionType: 'draft',
      inputSchema: {
        type: 'object',
        properties: { starter: { type: 'string', maxLength: 40 }, brandId: { type: 'string', maxLength: 36 }, language: { enum: ['en', 'ar', 'hi'] } },
        required: ['starter', 'brandId'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldCreateDraftJourney: input.starter }),
      handler: async ({ company, language }, input) => {
        const journey = (await this.journeys.createFromStarter(company, input.starter, { brandId: input.brandId, language: input.language ?? language }, language)) as { id: string; name: string };
        return { id: journey.id, name: journey.name, link: `/journeys/${journey.id}` };
      },
    });

    this.registry.register<{ platform: string; brandId: string; name: string; headline: string; text: string; dailyBudget?: string; startsOn?: string; endsOn?: string }>({
      name: 'ads.draftPracticeAd',
      description: 'Keep a practice ad draft (platform, headline, text, a daily budget) for a person to review. Practice only: nothing goes to an ad platform and nothing is spent.',
      agentScope: ['campaign'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'draft',
      inputSchema: {
        type: 'object',
        properties: {
          platform: { enum: [...AD_PLATFORMS] },
          brandId: { type: 'string', maxLength: 36 },
          name: { type: 'string', maxLength: 120 },
          headline: { type: 'string', maxLength: 40 },
          text: { type: 'string', maxLength: 200 },
          dailyBudget: { type: 'string', maxLength: 16 },
          startsOn: { type: 'string', maxLength: 10 },
          endsOn: { type: 'string', maxLength: 10 },
        },
        required: ['platform', 'brandId', 'name', 'headline', 'text'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldCreatePracticeAdDraft: input.name, platform: input.platform, dailyBudget: input.dailyBudget ?? null }),
      handler: async ({ company, agent, runId }, input) => {
        if (!mayUseBrand(company, input.brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
        if (input.dailyBudget !== undefined && !isAmount(input.dailyBudget)) throw ApiError.invalidFields([{ field: 'dailyBudget', code: 'field_invalid' }]);
        for (const field of ['startsOn', 'endsOn'] as const) if (input[field] !== undefined && !validDate(input[field]!)) throw ApiError.invalidFields([{ field, code: 'field_invalid' }]);
        return this.database.inTenant(company.tenantId, async (client) => {
          const { rows } = await client.query<{ id: string }>(
            `INSERT INTO agents.ad_drafts (brand_id, platform, name, headline, text, daily_budget, starts_on, ends_on, agent, run_id, created_by, created_by_name)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
            [input.brandId, input.platform, input.name, input.headline, input.text, input.dailyBudget ?? null, input.startsOn ?? null, input.endsOn ?? null, agent, runId, company.userId, company.userName.slice(0, 200)],
          );
          await this.audit.record(client, { action: 'create', record: { type: 'ad_draft', id: rows[0]!.id, label: input.name }, after: { platform: input.platform, practice: true, dailyBudget: input.dailyBudget ?? null } });
          return { id: rows[0]!.id, name: input.name, practice: true };
        });
      },
      undoData: (_input, output) => ({ id: (output as { id: string }).id }),
      undo: async (context, data) => {
        const id = (data as { id: string }).id;
        const { rowCount } = await context.client!.query(`DELETE FROM agents.ad_drafts WHERE id = $1`, [id]);
        if (rowCount) await this.audit.record(context.client!, { action: 'delete', record: { type: 'ad_draft', id, label: 'practice ad draft' }, after: { undo: true } });
        return { removed: Boolean(rowCount) };
      },
    });

    this.loop.register({
      agent: 'campaign',
      max: 9,
      fields: [
        { key: 'name', kind: 'text', required: true },
        { key: 'goal', kind: 'text', required: true },
        { key: 'objective', kind: 'select', options: [...OBJECTIVES], default: 'sales' },
        { key: 'channels', kind: 'select', options: [...CHANNEL_SETS], default: 'email' },
        { key: 'startsOn', kind: 'date' },
        { key: 'endsOn', kind: 'date' },
        { key: 'budget', kind: 'number' },
      ],
      params: (body) => {
        const brief = readBrief(body);
        return { ...brief };
      },
      goal: (params) => `${String(params.name)}: ${String(params.goal)}`,
      candidates: async (company, params, language) => {
        const brief = { ...(params as unknown as Brief), language: (params.language as Language) ?? language };
        const facts = await this.facts(company, brief);
        return campaignCandidates(brief, facts);
      },
      instructions:
        'Make a complete draft campaign: the audience first, then a message draft per channel, the journey draft, practice ad drafts when ads were chosen, and the campaign draft last (it links the audience). Keep all of them unless one clearly does not fit the brief.',
    });
  }

  /** The brand (the brief's, else the first the person may use), the country and the chosen segment. */
  private async facts(company: CompanyContext, brief: Brief): Promise<{ brandId: string; country: string; segmentExists: boolean }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands ORDER BY created_at, name`)).rows.map((row) => row.id).filter((id) => mayUseBrand(company, id));
      const brandId = brief.brandId ?? brands[0];
      if (!brandId || !brands.includes(brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies`)).rows[0]?.country ?? 'IN';
      const segmentExists = brief.segmentId ? Boolean((await client.query(`SELECT 1 FROM segments.segments WHERE id = $1 AND status = 'active'`, [brief.segmentId])).rowCount) : false;
      return { brandId, country, segmentExists };
    });
  }
}
