// M17-04: the tools only an outside assistant (the MCP server) uses, on top of the agents' shared
// ones (contacts.search, contacts.count, segments.preview, segments.create, countryPacks.check,
// analytics.weeklyFigures). Each goes through the existing service with the person's company
// context, so brand scope, consent and validation stay exactly as on the screens. Nothing here
// sends, spends or publishes: campaigns.draft only makes a Draft (which still needs its own
// approval, consent and the Compliance guard before anything goes out).
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { CampaignsService } from '../campaigns/campaigns.service.js';
import { OBJECTIVES, STATUSES } from '../campaigns/campaign-rules.js';
import { CHANNELS } from '../planning/plan-rules.js';
import { SegmentsService } from '../segments/segments.service.js';
import { ASSISTANT } from '../ai/agents.js';
import { ToolRegistry } from '../ai/tool-registry.js';

@Injectable()
export class McpTools implements OnModuleInit {
  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
  ) {}

  onModuleInit(): void {
    this.registry.register<{ kind?: 'segment' | 'list' }>({
      name: 'segments.list',
      description: 'List the active segments (or static lists) with how many people are in each (consent applied). No names.',
      agentScope: [ASSISTANT],
      permission: 'segments:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: { kind: { enum: ['segment', 'list'] } }, additionalProperties: false },
      handler: async ({ company }, input) => {
        const found = await this.segments.list(company, input.kind ?? 'segment');
        return {
          items: found.items.slice(0, 100).map((item) => ({ id: item.id, name: item.name, description: item.description, marketableFor: item.marketableFor, memberCount: item.memberCount, excludedCount: item.excludedCount })),
        };
      },
    });

    this.registry.register<{ query?: string; status?: string; channel?: string }>({
      name: 'campaigns.list',
      description: 'List campaigns with their status, dates, budget, spend, leads and ROI (at most 50).',
      agentScope: [ASSISTANT],
      permission: 'campaigns:view',
      kind: 'read',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', maxLength: 120 }, status: { enum: [...STATUSES] }, channel: { enum: [...CHANNELS] } },
        additionalProperties: false,
      },
      handler: async ({ company }, input) => {
        const found = await this.campaigns.list(company, { q: input.query, status: input.status, channel: input.channel });
        return {
          currency: found.currency,
          today: found.today,
          total: found.items.length,
          items: found.items.slice(0, 50).map((item) => ({
            id: item.id,
            name: item.name,
            status: item.status,
            brand: item.brandName,
            channels: item.channels,
            startsOn: item.startsOn,
            endsOn: item.endsOn,
            budget: item.budget,
            currency: item.currency,
            spent: item.spent,
            leads: item.leads,
            revenue: item.revenue,
            roi: item.roi,
          })),
        };
      },
    });

    this.registry.register<{ name: string; objective: string; segmentIds?: string[]; channels?: string[]; message?: string; startsOn?: string; endsOn?: string; brandId?: string }>({
      name: 'campaigns.draft',
      description: 'Make a new campaign as a Draft (never submitted, scheduled or sent; a person submits it for approval in the app).',
      agentScope: [ASSISTANT, /* M29-01 */ 'campaign', /* M29-06 */ 'support'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'draft',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 120 },
          objective: { enum: [...OBJECTIVES] },
          segmentIds: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 36 } },
          channels: { type: 'array', maxItems: 9, items: { enum: [...CHANNELS] } },
          message: { type: 'string', maxLength: 2000 },
          startsOn: { type: 'string', maxLength: 10, description: 'YYYY-MM-DD' },
          endsOn: { type: 'string', maxLength: 10, description: 'YYYY-MM-DD' },
          brandId: { type: 'string', maxLength: 36 },
        },
        required: ['name', 'objective'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldCreateDraftCampaign: input.name, objective: input.objective }),
      handler: async ({ company }, input) => {
        // No budget from an assistant: money is set by a person on the campaign page (WD-224).
        const campaign = (await this.campaigns.create(company, input)) as { id: string; name: string; status: string };
        return { id: campaign.id, name: campaign.name, status: campaign.status };
      },
    });
  }
}
