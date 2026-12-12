// M09-02, M09-03, M09-04: journeys as people see them. journeys:view reads (contacts' names only
// with contacts:view); journeys:edit makes and changes drafts and enrols contacts by hand;
// journeys:activate starts, pauses, resumes and stops journeys and changes live ones (a change to a
// live journey is a new version: running enrolments stay on theirs). Agency: their brands only;
// another company's journey is "not found". Every change is in the audit log.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type Language, LANGUAGES, messageIn } from '../../errors/messages.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { asAgent, AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { lastFour } from '../integrations/secret-box.js';
import { verifyWebhookSignature } from '../integrations/webhook-signature.js';
import { WhatsAppTemplatesService } from '../messaging/whatsapp-templates.service.js';
import { JourneyActions, type PlanContext } from './journey-actions.js';
import { type Condition, type Definition, emptyDefinition, evaluate, isUuid, nextNode, nodeOf, OFFER_KEYS, orderedNodes, parseDefinition, predictionFields, problemNodeId, SEND_TYPES } from './journey-definition.js';
import { buildStarter, type StarterContext, starterOf, startersFor, starterView } from './journey-starters.js';
import { JourneyEngine, type JourneyRow } from './journey-engine.js';
import { loadFacts } from './journey-facts.js';
import { mocksAllowed } from '../../mocks.js';
import { companyActive } from '../platform/site-settings.js';
import { personalNamesIn } from '../personal/personal-send.service.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const STEP_STATUSES = ['pending', 'running', 'done', 'blocked', 'skipped', 'failed'] as const;
type Row = JourneyRow & {
  description: string;
  campaign_id: string | null;
  brand_name: string;
  campaign_name: string | null;
  api_secret_sealed: string | null;
  api_secret_last4: string | null;
  created_by_name: string;
  updated_by_name: string;
  created_at: Date;
  updated_at: Date;
  activated_at: Date | null;
  paused_at: Date | null;
  stopped_at: Date | null;
  active: number;
  completed: number;
  goal_met: number;
  total: number;
  origin: 'blank' | 'starter' | 'ai';
  origin_detail: OriginDetail;
};

/** Where a draft came from (M09-05, M09-06): notes per step, what is left to fill, the AI chip. */
export type OriginDetail = {
  starter?: string;
  language?: string;
  runId?: string;
  agent?: string;
  /** The sentence, masked as the run log keeps it. */
  prompt?: string;
  explanation?: string;
  confidence?: string;
  reasons?: string[];
  warnings?: string[];
  /** A plain-words note per step id (why it is there, suggested words). */
  steps?: Record<string, string>;
  /** Message steps: marketing (consent needed) or service. */
  categories?: Record<string, 'marketing' | 'service'>;
  /** What the person still fills in, in words. */
  fill?: string[];
};
export type DraftOrigin = { origin: 'starter' | 'ai'; detail: OriginDetail; agentName?: string };

const SELECT = `SELECT j.*, b.name AS brand_name, cm.name AS campaign_name,
    (SELECT count(*) FILTER (WHERE e.status = 'active') FROM journeys.enrolments e WHERE e.journey_id = j.id)::int AS active,
    (SELECT count(*) FILTER (WHERE e.status = 'completed') FROM journeys.enrolments e WHERE e.journey_id = j.id)::int AS completed,
    (SELECT count(*) FILTER (WHERE e.status = 'goal_met') FROM journeys.enrolments e WHERE e.journey_id = j.id)::int AS goal_met,
    (SELECT count(*) FROM journeys.enrolments e WHERE e.journey_id = j.id)::int AS total
  FROM journeys.journeys j JOIN tenant.brands b ON b.id = j.brand_id LEFT JOIN campaigns.campaigns cm ON cm.id = j.campaign_id`;

/** "Contact ·1a2b" for readers who may not see contacts' names (no contacts:view). */
const masked = (id: string) => `·${id.slice(-4)}`;

@Injectable()
export class JourneysService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JourneyEngine) private readonly engine: JourneyEngine,
    @Inject(JourneyActions) private readonly actions: JourneyActions,
    @Inject(WhatsAppTemplatesService) private readonly templates: WhatsAppTemplatesService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(ToolRegistry) registry: ToolRegistry,
  ) {
    // The Journey agent may read the journeys (names, status, trigger, counts); it changes nothing yet.
    registry.register<Record<string, never>>({
      name: 'journeys.list',
      description: "Lists the company's journeys the person may see: name, brand, status (draft, live, paused, stopped), trigger, number of steps and how many contacts are in each one, done or reached the goal.",
      agentScope: ['journey'],
      permission: 'journeys:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async (context) => {
        const { items } = await this.list(context.company);
        return { journeys: items.map((item) => ({ id: item.id, name: item.name, brand: item.brand.name, status: item.status, trigger: item.trigger.kind, steps: item.steps, counts: item.counts })) };
      },
    });
  }

  // ------------------------------------------------------------ reading

  private brandFilter(company: CompanyContext): { sql: string; params: unknown[] } {
    return company.brandIds === null ? { sql: '', params: [] } : { sql: 'j.brand_id = ANY($1::uuid[])', params: [company.brandIds] };
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: unknown, lock = false): Promise<Row> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<Row>(`${SELECT} WHERE j.id = $1`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    if (lock) await client.query('SELECT 1 FROM journeys.journeys WHERE id = $1 FOR UPDATE', [id]);
    return row;
  }

  private summary(row: Row, definition: Definition | null) {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      brand: { id: row.brand_id, name: row.brand_name },
      campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
      status: row.status,
      liveVersion: row.live_version,
      latestVersion: row.latest_version,
      trigger: definition ? definition.trigger : { kind: row.trigger_kind ?? 'manual' },
      steps: definition?.nodes.length ?? 0,
      counts: { active: row.active, completed: row.completed, goalMet: row.goal_met, total: row.total },
      origin: row.origin,
      updatedAt: row.updated_at.toISOString(),
      activatedAt: row.activated_at?.toISOString() ?? null,
    };
  }

  /** GET /v1/journeys */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const filter = this.brandFilter(company);
      const { rows } = await client.query<Row>(`${SELECT} ${filter.sql ? `WHERE ${filter.sql}` : ''} ORDER BY (j.status = 'stopped'), j.updated_at DESC LIMIT 500`, filter.params);
      const items = [];
      for (const row of rows) items.push(this.summary(row, await this.versionDefinition(client, row.id, row.latest_version)));
      return { items, canEdit: can(company, 'journeys:edit'), canActivate: can(company, 'journeys:activate') };
    });
  }

  private async versionDefinition(client: pg.PoolClient, journeyId: string, version: number): Promise<Definition> {
    const { rows } = await client.query<{ definition: unknown }>('SELECT definition FROM journeys.versions WHERE journey_id = $1 AND version = $2', [journeyId, version]);
    return parseDefinition(rows[0]?.definition ?? {}, false).definition;
  }

  /** GET /v1/journeys/:id?version=: the journey, a version's steps in order with counts per step, versions and the trigger log. */
  async get(company: CompanyContext, id: string, query: Record<string, unknown> = {}) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const asked = typeof query.version === 'string' && /^\d{1,6}$/.test(query.version) ? Number(query.version) : row.latest_version;
      const version = asked >= 1 && asked <= row.latest_version ? asked : row.latest_version;
      const definition = await this.versionDefinition(client, row.id, version);
      const versions = await client.query<{ version: number; published_at: Date | null; created_by_name: string; created_at: Date; enrolments: number }>(
        `SELECT v.version, v.published_at, v.created_by_name, v.created_at, (SELECT count(*) FROM journeys.enrolments e WHERE e.journey_id = v.journey_id AND e.version = v.version)::int AS enrolments
           FROM journeys.versions v WHERE v.journey_id = $1 ORDER BY v.version DESC`,
        [row.id],
      );
      const stats = await client.query<{ node_id: string; status: string; count: number }>('SELECT node_id, status, count(*)::int AS count FROM journeys.steps WHERE journey_id = $1 AND version = $2 GROUP BY node_id, status', [row.id, version]);
      const outcomes = await client.query<{ node_id: string; outcome: string; count: number }>(
        `SELECT node_id, outcome, count(*)::int AS count FROM journeys.steps WHERE journey_id = $1 AND version = $2 AND status IN ('done', 'blocked', 'skipped', 'failed') AND outcome IS NOT NULL GROUP BY node_id, outcome`,
        [row.id, version],
      );
      const perNode = (nodeId: string) => {
        const counts = Object.fromEntries(STEP_STATUSES.map((status) => [status, stats.rows.find((item) => item.node_id === nodeId && item.status === status)?.count ?? 0])) as Record<(typeof STEP_STATUSES)[number], number>;
        return {
          reached: Object.values(counts).reduce((sum, value) => sum + value, 0),
          waiting: counts.pending + counts.running,
          done: counts.done,
          blocked: counts.blocked,
          skipped: counts.skipped,
          failed: counts.failed,
          outcomes: outcomes.rows.filter((item) => item.node_id === nodeId).map((item) => ({ outcome: item.outcome, count: item.count })).sort((a, b) => b.count - a.count).slice(0, 6),
        };
      };
      const triggerLog = await client.query<{ id: string; outcome: string; at: Date; contact_id: string | null; display_name: string | null; type: string; version: number | null }>(
        `SELECT t.id, t.outcome, t.at, t.contact_id, c.display_name, ev.type, t.version FROM journeys.trigger_log t JOIN journeys.events ev ON ev.id = t.event_id
           LEFT JOIN contacts.contacts c ON c.id = t.contact_id WHERE t.journey_id = $1 ORDER BY t.at DESC LIMIT 20`,
        [row.id],
      );
      const names = can(company, 'contacts:view');
      return {
        ...this.summary(row, definition),
        version,
        published: versions.rows.find((item) => item.version === version)?.published_at !== null,
        definition,
        steps: orderedNodes(definition).map((item) => ({ ...item, stats: perNode(item.node.id) })),
        versions: versions.rows.map((item) => ({ version: item.version, publishedAt: item.published_at?.toISOString() ?? null, createdBy: item.created_by_name, createdAt: item.created_at.toISOString(), enrolments: item.enrolments })),
        triggerLog: triggerLog.rows.map((item) => ({ id: item.id, outcome: item.outcome, at: item.at.toISOString(), event: item.type, version: item.version, contact: item.contact_id ? { id: item.contact_id, name: names ? (item.display_name ?? '') : masked(item.contact_id) } : null })),
        api: { enabled: Boolean(row.api_secret_sealed), last4: row.api_secret_last4, url: `${this.config.apiPublicUrl}/v1/public/journeys/${row.id}/enrol` },
        originDetail: row.origin === 'blank' ? null : row.origin_detail,
        createdBy: row.created_by_name,
        canEdit: can(company, 'journeys:edit') && (row.status === 'draft' || can(company, 'journeys:activate')) && row.status !== 'stopped',
        canActivate: can(company, 'journeys:activate'),
        canEnrol: can(company, 'journeys:edit') && can(company, 'contacts:view') && row.status === 'live',
      };
    });
  }

  /** GET /v1/journeys/options: what the step editor may pick (the brands the person sees). */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows.filter((brand) => mayUseBrand(company, brand.id));
      const ids = brands.map((brand) => brand.id);
      // M26 review fix: whether an email template uses personal variables (journeys send their fallbacks).
      const items = await client.query<{ id: string; brand_id: string; name: string; channel: string; category: string; body: unknown }>(
        `SELECT i.id, i.brand_id, i.name, i.channel, i.category, CASE WHEN i.channel = 'email' THEN (SELECT v.body FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved' ORDER BY v.version DESC LIMIT 1) END AS body FROM content.items i WHERE i.brand_id = ANY($1::uuid[]) AND i.channel IN ('email', 'sms') AND i.archived_at IS NULL
            AND EXISTS (SELECT 1 FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved') ORDER BY i.name`,
        [ids],
      );
      const whatsapp = await client.query<{ brand_id: string; meta_name: string; language: string; category: string; label: string }>(
        `SELECT s.brand_id, s.meta_name, s.language, coalesce(s.meta_category, s.category) AS category, i.name AS label FROM messaging.whatsapp_template_submissions s JOIN content.items i ON i.id = s.item_id
          WHERE s.brand_id = ANY($1::uuid[]) AND s.status = 'approved' ORDER BY i.name, s.language`,
        [ids],
      );
      const forms = await client.query<{ id: string; brand_id: string; name: string }>(`SELECT id, brand_id, name FROM forms.forms WHERE brand_id = ANY($1::uuid[]) AND status <> 'archived' ORDER BY name`, [ids]);
      const pages = await client.query<{ id: string; brand_id: string; name: string }>(`SELECT id, brand_id, name FROM pages.pages WHERE brand_id = ANY($1::uuid[]) AND status <> 'archived' ORDER BY name`, [ids]);
      // M14-04: events for the event triggers (newest first).
      const events = await client.query<{ id: string; brand_id: string; name: string }>(`SELECT id, brand_id, name FROM events.events WHERE brand_id = ANY($1::uuid[]) AND status <> 'cancelled' ORDER BY starts_at DESC LIMIT 200`, [ids]);
      const segments = await client.query<{ id: string; brand_id: string | null; name: string; kind: string }>(
        `SELECT id, brand_id, name, kind FROM segments.segments WHERE status = 'active' AND (brand_id IS NULL OR brand_id = ANY($1::uuid[])) ORDER BY name`,
        [ids],
      );
      const members = await client.query<{ id: string; name: string }>(`SELECT u.id, u.name FROM identity.users u JOIN identity.memberships m ON m.user_id = u.id ORDER BY u.name`);
      const fields = await client.query<{ key: string; label_en: string; type: string }>(`SELECT key, label_en, type FROM contacts.custom_fields WHERE status = 'active' ORDER BY position, key`);
      const campaigns = await client.query<{ id: string; name: string; brand_id: string | null }>(`SELECT id, name, brand_id FROM campaigns.campaigns WHERE status NOT IN ('archived', 'cancelled', 'completed') ORDER BY name LIMIT 200`).catch(() => ({ rows: [] as { id: string; name: string; brand_id: string | null }[] }));
      return {
        brands,
        templates: items.rows.map((item) => ({ id: item.id, brandId: item.brand_id, name: item.name, channel: item.channel, category: item.category, personal: personalNamesIn(item.body).length > 0 })),
        whatsapp: whatsapp.rows.map((item) => ({ brandId: item.brand_id, name: item.meta_name, language: item.language, category: item.category, label: item.label })),
        forms: forms.rows.map((item) => ({ id: item.id, brandId: item.brand_id, name: item.name })),
        pages: pages.rows.map((item) => ({ id: item.id, brandId: item.brand_id, name: item.name })),
        events: events.rows.map((item) => ({ id: item.id, brandId: item.brand_id, name: item.name })),
        segments: segments.rows.filter((item) => item.kind === 'segment').map((item) => ({ id: item.id, brandId: item.brand_id, name: item.name })),
        lists: segments.rows.filter((item) => item.kind === 'list').map((item) => ({ id: item.id, brandId: item.brand_id, name: item.name })),
        members: company.brandIds === null ? members.rows : [],
        dateFields: fields.rows.filter((field) => field.type === 'date').map((field) => ({ key: field.key, label: field.label_en })),
        customFields: fields.rows.map((field) => ({ key: field.key, label: field.label_en, type: field.type })),
        campaigns: campaigns.rows.filter((item) => !item.brand_id || ids.includes(item.brand_id)).map((item) => ({ id: item.id, name: item.name, brandId: item.brand_id })),
        // M24-07 fix round 1: prediction conditions need scores:view (the editor offers them greyed out otherwise).
        predictions: can(company, 'scores:view'),
      };
    });
  }

  // ------------------------------------------------------------ checks against the database

  /** Everything a version names must exist, be the brand's and usable (problems by path). */
  private async references(client: pg.PoolClient, brandId: string, definition: Definition, country: string, live = false): Promise<FieldProblem[]> {
    const problems: FieldProblem[] = [];
    const bad = (field: string, code: FieldProblem['code'] = 'invalid_choice') => problems.push({ field: `definition.${field}`, code });
    const trigger = definition.trigger;
    if (trigger.formId && !(await client.query('SELECT 1 FROM forms.forms WHERE id = $1 AND brand_id = $2', [trigger.formId, brandId])).rowCount) bad('trigger.formId');
    if (trigger.pageId && !(await client.query('SELECT 1 FROM pages.pages WHERE id = $1 AND brand_id = $2', [trigger.pageId, brandId])).rowCount) bad('trigger.pageId');
    if (trigger.eventId && !(await client.query('SELECT 1 FROM events.events WHERE id = $1 AND brand_id = $2', [trigger.eventId, brandId])).rowCount) bad('trigger.eventId');
    if (trigger.segmentId && !(await client.query(`SELECT 1 FROM segments.segments WHERE id = $1 AND kind = 'segment' AND status = 'active' AND (brand_id IS NULL OR brand_id = $2)`, [trigger.segmentId, brandId])).rowCount) bad('trigger.segmentId');
    if (trigger.kind === 'date' && trigger.field && !(await client.query(`SELECT 1 FROM contacts.custom_fields WHERE key = $1 AND type = 'date' AND status = 'active'`, [trigger.field])).rowCount) bad('trigger.field');
    const settings = (await client.query<{ webhook_hosts: string[]; webhook_secret_last4: string | null }>('SELECT webhook_hosts, webhook_secret_last4 FROM journeys.settings')).rows[0];
    for (const [index, node] of definition.nodes.entries()) {
      const at = `nodes.${index}.config`;
      const c = node.config;
      switch (node.type) {
        case 'send_email':
        case 'send_sms': {
          if (!c.templateId) break;
          const item = await client.query<{ dlt_template_id: string | null }>(
            `SELECT i.dlt_template_id FROM content.items i WHERE i.id = $1 AND i.brand_id = $2 AND i.channel = $3 AND i.archived_at IS NULL AND EXISTS (SELECT 1 FROM content.item_versions v WHERE v.item_id = i.id AND v.status = 'approved')`,
            [c.templateId, brandId, node.type === 'send_email' ? 'email' : 'sms'],
          );
          if (!item.rows[0]) bad(`${at}.templateId`, 'journey_template_not_approved');
          else if (node.type === 'send_sms' && country === 'IN' && !item.rows[0].dlt_template_id) bad(`${at}.templateId`, 'lead_auto_reply_dlt_missing');
          break;
        }
        case 'send_whatsapp': {
          if (!c.template || !c.language) break;
          const stored = await this.templates.forSend(client, brandId, c.template as string, c.language as string);
          if (!stored || stored.status !== 'approved') bad(`${at}.template`, 'journey_template_not_approved');
          else {
            // The offer values the template's body needs must be filled in on the step before it goes live (a draft may leave them to fill).
            if (!live) break;
            const offer = (c.offer ?? {}) as Record<string, string>;
            for (const part of stored.mapping.body ?? []) if ((OFFER_KEYS as readonly string[]).includes(part.variable) && !offer[part.variable]) bad(`${at}.offer.${part.variable}`, 'field_required');
          }
          break;
        }
        case 'list':
          if (c.listId && !(await client.query(`SELECT 1 FROM segments.segments WHERE id = $1 AND kind = 'list' AND status = 'active' AND (brand_id IS NULL OR brand_id = $2)`, [c.listId, brandId])).rowCount) bad(`${at}.listId`);
          break;
        case 'assign_owner':
        case 'notify':
          if (c.userId && !(await client.query('SELECT 1 FROM identity.memberships WHERE user_id = $1', [c.userId])).rowCount) bad(`${at}.userId`);
          break;
        case 'create_task':
          if (c.ownerId && !(await client.query('SELECT 1 FROM identity.memberships WHERE user_id = $1', [c.ownerId])).rowCount) bad(`${at}.ownerId`);
          break;
        case 'update_field':
          if (typeof c.field === 'string' && c.field.startsWith('custom.') && !(await client.query(`SELECT 1 FROM contacts.custom_fields WHERE key = $1 AND status = 'active'`, [c.field.slice(7)])).rowCount) bad(`${at}.field`);
          break;
        case 'webhook': {
          if (typeof c.url !== 'string') break;
          const url = new URL(c.url);
          const host = url.port ? `${url.hostname}:${url.port}` : url.hostname;
          if (!settings?.webhook_hosts.includes(host.toLowerCase())) bad(`${at}.url`, 'journey_webhook_not_allowed');
          // M09 wave 2: going live, a webhook step needs the company's signing secret (else every call would be refused when it runs).
          else if (live && !settings.webhook_secret_last4) bad(`${at}.url`, 'journey_webhook_secret_missing');
          break;
        }
        default:
          break;
      }
    }
    return problems;
  }

  /** M09-05: the reference checks of a save, for the Journey agent's draft tool (problems by path). */
  async referenceProblems(company: CompanyContext, brandId: string, definition: Definition, live = false): Promise<FieldProblem[]> {
    return this.database.inTenant(company.tenantId, async (client) => this.references(client, brandId, definition, await this.countryOf(client), live));
  }

  private async countryOf(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
  }

  // ------------------------------------------------------------ changes

  /** M24-07 fix round 1: a prediction condition needs scores:view to save (as a score rule in a segment, WD-222). */
  private mayUsePredictions(company: CompanyContext, definition: Definition): void {
    if (can(company, 'scores:view')) return;
    const fields = predictionFields(definition);
    if (fields.length) throw new ApiError(403, 'journey_prediction_forbidden', fields.map((field) => ({ field, code: 'journey_prediction_forbidden' as const })));
  }

  /** POST /v1/journeys { brandId, name, description?, campaignId?, definition? }: a draft (version 1). */
  async create(company: CompanyContext, body: unknown, from: DraftOrigin | null = null) {
    const input = objectWithOnly(body, ['brandId', 'name', 'description', 'campaignId', 'definition']);
    const problems: FieldProblem[] = [];
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_invalid' : 'field_required' });
    const description = typeof input.description === 'string' ? input.description.trim().slice(0, 500) : '';
    const parsed = input.definition === undefined ? { definition: emptyDefinition(), problems: [] } : parseDefinition(input.definition, false);
    problems.push(...parsed.problems);
    this.mayUsePredictions(company, parsed.definition);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      if (input.brandId && isUuid(input.brandId) && !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rowCount) problems.push({ field: 'brandId', code: 'invalid_choice' });
      if (input.campaignId !== undefined && input.campaignId !== null && (!isUuid(input.campaignId) || !(await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [input.campaignId])).rowCount)) problems.push({ field: 'campaignId', code: 'invalid_choice' });
      if (!problems.length) problems.push(...(await this.references(client, input.brandId as string, parsed.definition, await this.countryOf(client))));
      if (problems.length) throw ApiError.invalidFields(problems);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO journeys.journeys (brand_id, campaign_id, name, description, created_by, created_by_name, updated_by_name, origin, origin_detail) VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8) RETURNING id`,
        [input.brandId, input.campaignId ?? null, name, description, company.userId, company.userName, from?.origin ?? 'blank', JSON.stringify(from?.detail ?? {})],
      );
      const journeyId = rows[0]!.id;
      await client.query('INSERT INTO journeys.versions (journey_id, version, definition, created_by_name) VALUES ($1, 1, $2, $3)', [journeyId, JSON.stringify(parsed.definition), company.userName]);
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'journey', id: journeyId, label: name },
        after: {
          brandId: input.brandId as string,
          status: 'draft',
          trigger: parsed.definition.trigger.kind,
          steps: parsed.definition.nodes.length,
          ...(from?.origin === 'starter' ? { fromStarter: from.detail.starter ?? null } : {}),
          ...(from?.origin === 'ai' ? { aiDraft: true, runId: from.detail.runId ?? null, confidence: from.detail.confidence ?? null } : {}),
        },
        ...(from?.agentName ? { actor: asAgent(from.agentName, { id: company.userId, name: company.userName }) } : {}),
      });
      return journeyId;
    });
    return this.get(company, id);
  }

  /**
   * PUT /v1/journeys/:id { name?, description?, campaignId?, definition? }. A draft changes in place;
   * a live or paused journey gets a new published version (journeys:activate; it is checked as for
   * going live) that new contacts enter, while running enrolments stay on their own version (WD-94).
   */
  async update(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['name', 'description', 'campaignId', 'definition']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'stopped') throw new ApiError(409, 'journey_stopped');
      const live = row.status !== 'draft';
      if (live && !can(company, 'journeys:activate')) throw ApiError.forbidden();
      const problems: FieldProblem[] = [];
      const name = input.name === undefined ? row.name : typeof input.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_invalid' : 'field_required' });
      const description = input.description === undefined ? row.description : typeof input.description === 'string' ? input.description.trim().slice(0, 500) : row.description;
      const campaignId = input.campaignId === undefined ? row.campaign_id : input.campaignId;
      if (campaignId !== null && (!isUuid(campaignId) || !(await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [campaignId])).rowCount)) problems.push({ field: 'campaignId', code: 'invalid_choice' });
      let definition: Definition | null = null;
      if (input.definition !== undefined) {
        const parsed = parseDefinition(input.definition, live);
        problems.push(...parsed.problems);
        definition = parsed.definition;
        this.mayUsePredictions(company, definition);
        if (!parsed.problems.length) problems.push(...(await this.references(client, row.brand_id, definition, await this.countryOf(client), live)));
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      let version = row.latest_version;
      if (definition && live) {
        version = row.latest_version + 1;
        await client.query('INSERT INTO journeys.versions (journey_id, version, definition, created_by_name, published_at) VALUES ($1, $2, $3, $4, now())', [row.id, version, JSON.stringify(definition), company.userName]);
      } else if (definition) {
        await client.query('UPDATE journeys.versions SET definition = $3, created_by_name = $4 WHERE journey_id = $1 AND version = $2', [row.id, version, JSON.stringify(definition), company.userName]);
      }
      await client.query(
        `UPDATE journeys.journeys SET name = $2, description = $3, campaign_id = $4, latest_version = $5, live_version = CASE WHEN status = 'draft' THEN live_version ELSE $5 END,
                trigger_kind = CASE WHEN status = 'draft' THEN trigger_kind ELSE coalesce($6, trigger_kind) END, updated_by_name = $7, updated_at = now() WHERE id = $1`,
        [row.id, name, description, campaignId, version, definition && live ? definition.trigger.kind : null, company.userName],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'journey', id: row.id, label: name },
        before: { name: row.name, description: row.description, campaignId: row.campaign_id, version: row.latest_version },
        after: { name, description, campaignId: campaignId as string | null, version, ...(definition ? { trigger: definition.trigger.kind, steps: definition.nodes.length, newVersion: live } : {}) },
      });
    });
    return this.get(company, id);
  }

  /** POST /v1/journeys/:id/activate: a complete draft goes live (its version is published). */
  async activate(company: CompanyContext, id: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'draft') throw new ApiError(409, 'journey_not_draft');
      const stored = (await client.query<{ definition: unknown }>('SELECT definition FROM journeys.versions WHERE journey_id = $1 AND version = $2', [row.id, row.latest_version])).rows[0];
      const parsed = parseDefinition(stored?.definition ?? {}, true);
      const problems = parsed.problems.length ? parsed.problems : await this.references(client, row.brand_id, parsed.definition, await this.countryOf(client), true);
      if (problems.length) throw new ApiError(400, 'journey_not_ready', problems);
      await client.query('UPDATE journeys.versions SET published_at = now() WHERE journey_id = $1 AND version = $2', [row.id, row.latest_version]);
      await client.query(`UPDATE journeys.journeys SET status = 'live', live_version = $2, trigger_kind = $3, activated_at = now(), paused_at = NULL, updated_by_name = $4, updated_at = now() WHERE id = $1`, [
        row.id,
        row.latest_version,
        parsed.definition.trigger.kind,
        company.userName,
      ]);
      await this.audit.record(client, { action: 'activate', record: { type: 'journey', id: row.id, label: row.name }, before: { status: 'draft' }, after: { status: 'live', version: row.latest_version, trigger: parsed.definition.trigger.kind } });
    });
    return this.get(company, id);
  }

  /**
   * POST /v1/journeys/:id/check { definition? } (M09-01): is the journey (or the canvas's unsaved
   * definition) ready to go live? Every problem with its step, in the person's language, so the
   * canvas marks the steps before Make live. Changes nothing.
   */
  async check(company: CompanyContext, id: string, body: unknown, language: Language) {
    const input = objectWithOnly(body ?? {}, ['definition']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const raw = input.definition !== undefined ? input.definition : (await client.query<{ definition: unknown }>('SELECT definition FROM journeys.versions WHERE journey_id = $1 AND version = $2', [row.id, row.latest_version])).rows[0]?.definition;
      const parsed = parseDefinition(raw ?? {}, true);
      const problems = [...parsed.problems];
      // The database checks only make sense on a definition whose shape reads.
      if (!parsed.problems.some((problem) => !/^definition\.nodes\.\d+\.config|^definition\.trigger\./.test(problem.field))) {
        const references = await this.references(client, row.brand_id, parsed.definition, await this.countryOf(client), true);
        for (const problem of references) if (!problems.some((item) => item.field === problem.field)) problems.push(problem);
      }
      return {
        ready: problems.length === 0,
        problems: problems.map((problem) => ({ field: problem.field, code: problem.code, message: messageIn(problem.code, language), nodeId: problemNodeId(parsed.definition, problem.field) })),
      };
    });
  }

  /** POST /v1/journeys/:id/pause | resume | stop. Pausing keeps everyone where they are; stopping ends every enrolment. */
  async setStatus(company: CompanyContext, id: string, change: 'pause' | 'resume' | 'stop', now = new Date()) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      const allowed = { pause: ['live'], resume: ['paused'], stop: ['live', 'paused'] }[change];
      if (!allowed.includes(row.status)) throw new ApiError(409, 'journey_status_invalid');
      const status = change === 'pause' ? 'paused' : change === 'resume' ? 'live' : 'stopped';
      await client.query(
        `UPDATE journeys.journeys SET status = $2, paused_at = CASE WHEN $2 = 'paused' THEN $3::timestamptz ELSE NULL END, stopped_at = CASE WHEN $2 = 'stopped' THEN $3::timestamptz ELSE stopped_at END, updated_by_name = $4, updated_at = $3 WHERE id = $1`,
        [row.id, status, now, company.userName],
      );
      let ended = 0;
      if (change === 'stop') {
        const active = await client.query<{ id: string }>(`SELECT id FROM journeys.enrolments WHERE journey_id = $1 AND status = 'active' FOR UPDATE`, [row.id]);
        for (const enrolment of active.rows) if (await this.engine.finishEnrolment(client, enrolment.id, 'stopped', 'journey_stopped', now)) ended++;
      }
      await this.audit.record(client, { action: change, record: { type: 'journey', id: row.id, label: row.name }, before: { status: row.status }, after: { status, ...(change === 'stop' ? { enrolmentsStopped: ended } : { enrolmentsKept: row.active }) } });
    });
    return this.get(company, id);
  }

  // ------------------------------------------------------------ enrolments

  /** GET /v1/journeys/:id/enrolments?status= */
  async enrolments(company: CompanyContext, id: string, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const status = typeof query.status === 'string' && ['active', 'completed', 'goal_met', 'exited', 'stopped'].includes(query.status) ? query.status : null;
      const { rows } = await client.query<{ id: string; contact_id: string; display_name: string; status: string; version: number; current_node: string | null; source: string; entered_at: Date; finished_at: Date | null; exit_reason: string | null; due_at: Date | null }>(
        `SELECT e.id, e.contact_id, c.display_name, e.status, e.version, e.current_node, e.source, e.entered_at, e.finished_at, e.exit_reason,
                (SELECT min(s.due_at) FROM journeys.steps s WHERE s.enrolment_id = e.id AND s.status = 'pending') AS due_at
           FROM journeys.enrolments e JOIN contacts.contacts c ON c.id = e.contact_id
          WHERE e.journey_id = $1 AND ($2::text IS NULL OR e.status = $2) ORDER BY e.entered_at DESC LIMIT 200`,
        [row.id, status],
      );
      const names = can(company, 'contacts:view');
      return {
        items: rows.map((item) => ({
          id: item.id,
          contact: { id: item.contact_id, name: names ? item.display_name : masked(item.contact_id) },
          status: item.status,
          version: item.version,
          currentNode: item.current_node,
          nextDueAt: item.due_at?.toISOString() ?? null,
          source: item.source,
          enteredAt: item.entered_at.toISOString(),
          finishedAt: item.finished_at?.toISOString() ?? null,
          exitReason: item.exit_reason,
        })),
      };
    });
  }

  /** GET /v1/journeys/:id/enrolments/:enrolmentId: the run log of one contact's way through the journey. */
  async enrolment(company: CompanyContext, id: string, enrolmentId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      if (!isUuid(enrolmentId)) throw ApiError.notFound();
      const found = (await client.query<{ id: string; contact_id: string; display_name: string; status: string; version: number; entered_at: Date; finished_at: Date | null; exit_reason: string | null; source: string }>(
        'SELECT e.*, c.display_name FROM journeys.enrolments e JOIN contacts.contacts c ON c.id = e.contact_id WHERE e.id = $1 AND e.journey_id = $2',
        [enrolmentId, row.id],
      )).rows[0];
      if (!found) throw ApiError.notFound();
      const steps = await client.query<{ id: string; node_id: string; node_type: string; status: string; outcome: string | null; attempts: number; due_at: Date; finished_at: Date | null; detail: Record<string, unknown>; created_at: Date }>(
        'SELECT id, node_id, node_type, status, outcome, attempts, due_at, finished_at, detail, created_at FROM journeys.steps WHERE enrolment_id = $1 ORDER BY created_at, id',
        [enrolmentId],
      );
      const messages = await client.query<{ step_id: string; channel: string; status: string; template: string | null; reasons: { code: string }[] }>('SELECT step_id, channel, status, template, reasons FROM journeys.messages WHERE enrolment_id = $1', [enrolmentId]);
      const names = can(company, 'contacts:view');
      return {
        id: found.id,
        contact: { id: found.contact_id, name: names ? found.display_name : masked(found.contact_id) },
        status: found.status,
        version: found.version,
        source: found.source,
        enteredAt: found.entered_at.toISOString(),
        finishedAt: found.finished_at?.toISOString() ?? null,
        exitReason: found.exit_reason,
        steps: steps.rows.map((step) => {
          const message = messages.rows.find((item) => item.step_id === step.id);
          return {
            id: step.id,
            nodeId: step.node_id,
            type: step.node_type,
            status: step.status,
            outcome: step.outcome,
            attempts: step.attempts,
            dueAt: step.due_at.toISOString(),
            finishedAt: step.finished_at?.toISOString() ?? null,
            // Only codes and times: never addresses (the email is masked in the detail already).
            detail: Object.fromEntries(Object.entries(step.detail).filter(([key]) => ['until', 'moved', 'nextAllowedAt', 'reasons', 'retry', 'template', 'status', 'added', 'removed', 'field', 'owner', 'platform', 'cap', 'days'].includes(key))),
            message: message ? { channel: message.channel, status: message.status, template: message.template, reasons: message.reasons.map((reason) => reason.code) } : null,
          };
        }),
        canSkipWait: mocksAllowed(this.config) && can(company, 'journeys:activate') && found.status === 'active',
      };
    });
  }

  /** POST /v1/journeys/:id/enrolments { contactId }: enrol a contact by hand (a live journey; its re-entry rule applies). */
  async enrolByHand(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    if (!can(company, 'contacts:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['contactId']);
    if (!isUuid(input.contactId)) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'live') throw new ApiError(409, 'journey_not_live');
      const contact = (await client.query<{ brand_ids: string[] }>('SELECT brand_ids FROM contacts.contacts WHERE id = $1', [input.contactId])).rows[0];
      if (!contact || (company.brandIds !== null && !contact.brand_ids.some((brand) => company.brandIds!.includes(brand)))) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
      const event = await client.query<{ id: string }>(
        `INSERT INTO journeys.events (source, source_id, type, contact_id, data, occurred_at, processed_at) VALUES ('manual', $1, 'manual', $2, $3, $4, $4) RETURNING id`,
        [`${row.id}:${input.contactId}:${now.toISOString()}:${company.userId}`, input.contactId, JSON.stringify({ by: company.userName }), now],
      );
      const result = await this.engine.enrol(client, row, input.contactId as string, { source: 'manual', eventId: event.rows[0]!.id, by: company.userName, now });
      if (result.outcome !== 'enrolled') throw new ApiError(409, `journey_enrol_${result.outcome}` as 'journey_enrol_already_in');
      return { enrolmentId: result.enrolmentId, outcome: result.outcome };
    });
  }

  /** POST /v1/journeys/:id/enrolments/:enrolmentId/skip-wait (not in production): the waiting step is due now (hand tests). */
  async skipWait(company: CompanyContext, id: string, enrolmentId: string, now = new Date()) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      if (!isUuid(enrolmentId)) throw ApiError.notFound();
      const { rowCount } = await client.query(
        `UPDATE journeys.steps s SET due_at = $3, updated_at = $3 FROM journeys.enrolments e WHERE s.enrolment_id = e.id AND e.id = $1 AND e.journey_id = $2 AND e.status = 'active' AND s.status = 'pending'`,
        [enrolmentId, row.id, now],
      );
      if (!rowCount) throw new ApiError(409, 'journey_nothing_waiting');
      await this.audit.record(client, { action: 'update', record: { type: 'journey_enrolment', id: enrolmentId, label: row.name }, after: { skippedWait: true } });
    });
    return { ok: true };
  }

  /**
   * POST /v1/journeys/:id/test { contactId }: "Test with a contact" — what would happen to this
   * contact, step by step, without sending or changing anything: whether they could enter, which
   * way each branch goes and what each message would meet. The waits and sends are worked out by
   * the engine's own code (JourneyActions.waitEnd and previewSend: the same from-address and
   * unsubscribe link, stored WhatsApp template, SMS DLT ids and text, promotional window and
   * frequency cap as the real send; MF-2). Branches read what the contact did since they really
   * entered this journey; for a contact who never entered, a branch on what they do says
   * "depends on what they do" and the test follows the way taken if they do nothing.
   */
  async test(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'journeys:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['contactId']);
    if (!isUuid(input.contactId)) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const contact = (await client.query<{ id: string; display_name: string; brand_ids: string[]; status: string; erased_at: Date | null }>('SELECT id, display_name, brand_ids, status, erased_at FROM contacts.contacts WHERE id = $1', [input.contactId])).rows[0];
      if (!contact || (company.brandIds !== null && !contact.brand_ids.some((brand) => company.brandIds!.includes(brand)))) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
      const definition = await this.versionDefinition(client, row.id, row.latest_version);
      const past = (await client.query<{ active: number; total: number; last: Date | null; entered: Date | null }>(
        `SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*)::int AS total, max(entered_at) AS last,
                coalesce(max(entered_at) FILTER (WHERE status = 'active'), max(entered_at)) AS entered
           FROM journeys.enrolments WHERE journey_id = $1 AND contact_id = $2`,
        [row.id, contact.id],
      )).rows[0]!;
      let entry = 'would_enter';
      if (contact.status !== 'active' || contact.erased_at) entry = 'contact_not_active';
      else if (!contact.brand_ids.includes(row.brand_id)) entry = 'not_brand_contact';
      else if (past.active) entry = 'already_in';
      else if (definition.entry.reEntry === 'never' && past.total) entry = 'not_again';
      else if (definition.entry.reEntry === 'after_days' && past.last && past.last.getTime() > now.getTime() - (definition.entry.days ?? 1) * 86_400_000) entry = 'too_soon';
      // What they did since they really entered (the active enrolment, else the last one); never entered: nothing yet.
      const facts = await loadFacts(client, contact.id, past.entered ?? now, row.brand_id);
      if (!past.entered) facts.events.clear();
      const place = (await client.query<{ time_zone: string; country: string }>(`SELECT time_zone, country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!;
      return { row, contact, definition, entry, facts, place, entered: past.entered };
    });
    const { row, contact, definition, facts, entered } = prepared;
    const plan: PlanContext = { tenantId: company.tenantId, journey: { id: row.id, name: row.name, brand_id: row.brand_id, brand_name: row.brand_name, created_by: row.created_by }, definition, company: { timeZone: prepared.place.time_zone, country: prepared.place.country } };
    type Step = { nodeId: string; type: string; result: string; at: string; reasons: { code: string; outcome: string; message: string }[]; movedToWindow?: boolean; ifNothing?: 'yes' | 'no' };
    const path: Step[] = [];
    let at = now;
    let marketingSent = 0;
    let current = definition.start;
    const seen = new Set<string>();
    while (current && !seen.has(current) && path.length < 60) {
      seen.add(current);
      const node = nodeOf(definition, current)!;
      const step: Step = { nodeId: node.id, type: node.type, result: 'would_run', at: at.toISOString(), reasons: [] };
      let branch: 'yes' | 'no' | undefined;
      if (node.type === 'wait') {
        const end = await this.actions.waitEnd(plan, node, contact.id, at);
        at = end.until;
        Object.assign(step, { result: 'would_wait', at: at.toISOString(), movedToWindow: end.moved });
      } else if (node.type === 'branch') {
        const condition = node.config.condition as Condition;
        branch = evaluate(condition, facts) ? 'yes' : 'no';
        if (!entered && condition.kind === 'event') Object.assign(step, { result: 'branch_depends', ifNothing: branch });
        else step.result = `branch_${branch}`;
      } else if ((SEND_TYPES as readonly string[]).includes(node.type)) {
        const preview = await this.actions.previewSend(plan, node, contact.id, at, language, marketingSent);
        at = preview.at;
        if (preview.marketing && preview.result.startsWith('would_send')) marketingSent++;
        Object.assign(step, { result: preview.result, at: at.toISOString(), reasons: preview.reasons, movedToWindow: preview.movedToWindow });
      } else if (node.type === 'exit') step.result = 'would_exit';
      path.push(step);
      if (node.type === 'exit') break;
      current = nextNode(definition, node.id, branch);
    }
    const goal = definition.goal ? (!entered && definition.goal.condition.kind === 'event' ? false : evaluate(definition.goal.condition, facts)) : false;
    return { contact: { id: contact.id, name: contact.display_name }, version: row.latest_version, entry: prepared.entry, factsSince: entered?.toISOString() ?? null, goalMetNow: goal, path };
  }

  // ------------------------------------------------------------ starters (M09-06)

  /** The company's facts a starter needs: its country pack, date fields, the WHIN-Finance link, today. */
  private async starterContext(company: CompanyContext, language: Language): Promise<StarterContext & { country: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const facts = (await client.query<{ country: string; today: string }>(`SELECT country, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!;
      const dateFields = (await client.query<{ key: string }>(`SELECT key FROM contacts.custom_fields WHERE type = 'date' AND status = 'active' ORDER BY position, key`)).rows.map((row) => row.key);
      const financeLinked = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'finance'`)).rows[0]?.status === 'connected';
      return { country: facts.country, pack: this.packs.get(facts.country), dateFields, financeLinked, language, today: facts.today };
    });
  }

  /** GET /v1/journeys/starters?language=: the starters of the company's country pack, in the person's language. */
  async starters(company: CompanyContext, language: Language) {
    const ctx = await this.starterContext(company, language);
    return { country: ctx.country, financeLinked: ctx.financeLinked, canCreate: can(company, 'journeys:edit'), items: startersFor(ctx.country).map((spec) => starterView(spec, ctx)) };
  }

  /**
   * POST /v1/journeys/starters/:key { brandId, language? }: a draft from the starter (placeholders
   * left to fill; never live). The post-purchase starter needs the WHIN-Finance link.
   */
  async createFromStarter(company: CompanyContext, key: string, body: unknown, uiLanguage: Language) {
    const input = objectWithOnly(body, ['brandId', 'language']);
    const language = (LANGUAGES as readonly unknown[]).includes(input.language) ? (input.language as Language) : uiLanguage;
    const ctx = await this.starterContext(company, language);
    const spec = starterOf(key);
    if (!spec || !spec.countries.includes(ctx.country)) throw ApiError.notFound();
    if (spec.needsFinance && !ctx.financeLinked) throw new ApiError(409, 'journey_starter_needs_finance');
    const built = buildStarter(spec, ctx);
    const view = starterView(spec, ctx);
    return this.create(
      company,
      { brandId: input.brandId, name: view.name, description: view.summary.slice(0, 500), definition: built.definition },
      { origin: 'starter', detail: { starter: spec.key, language, steps: built.notes, categories: built.categories, fill: built.fill } },
    );
  }

  // ------------------------------------------------------------ settings

  /** GET /v1/journeys/settings */
  async settings(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ cap_messages: number; cap_days: number; webhook_hosts: string[]; webhook_secret_last4: string | null; updated_by_name: string; updated_at: Date }>('SELECT * FROM journeys.settings')).rows[0];
      return {
        capMessages: row?.cap_messages ?? 3,
        capDays: row?.cap_days ?? 7,
        webhookHosts: row?.webhook_hosts ?? [],
        webhookSecretLast4: row?.webhook_secret_last4 ?? null,
        updatedBy: row?.updated_by_name ?? null,
        updatedAt: row?.updated_at.toISOString() ?? null,
        canEdit: can(company, 'company:edit'),
      };
    });
  }

  /** PUT /v1/journeys/settings { capMessages, capDays, webhookHosts } (company:edit). */
  async saveSettings(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['capMessages', 'capDays', 'webhookHosts']);
    const problems: FieldProblem[] = [];
    const capMessages = input.capMessages;
    const capDays = input.capDays;
    if (typeof capMessages !== 'number' || !Number.isInteger(capMessages) || capMessages < 1 || capMessages > 50) problems.push({ field: 'capMessages', code: 'field_invalid' });
    if (typeof capDays !== 'number' || !Number.isInteger(capDays) || capDays < 1 || capDays > 90) problems.push({ field: 'capDays', code: 'field_invalid' });
    const hosts = Array.isArray(input.webhookHosts) ? input.webhookHosts : [];
    if (!Array.isArray(input.webhookHosts) || hosts.length > 20) problems.push({ field: 'webhookHosts', code: 'field_invalid' });
    const clean: string[] = [];
    for (const [index, host] of hosts.entries()) {
      const value = typeof host === 'string' ? host.trim().toLowerCase() : '';
      // CW-5: names only, never an IP address (127.0.0.1, 169.254.169.254…): a real top-level domain is never all digits.
      const hostname = value.replace(/:\d{1,5}$/, '');
      const ipLiteral = isIP(hostname) !== 0 || /^\d+$/.test(hostname.split('.').at(-1) ?? '') || /(^|\.)0x[0-9a-f]*(\.|$)/.test(hostname);
      if (ipLiteral || !/^(?=.{1,253}(:\d{1,5})?$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+(:\d{1,5})?$/.test(value)) problems.push({ field: `webhookHosts.${index}`, code: 'field_invalid' });
      else if (!clean.includes(value)) clean.push(value);
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<{ cap_messages: number; cap_days: number; webhook_hosts: string[] }>('SELECT cap_messages, cap_days, webhook_hosts FROM journeys.settings FOR UPDATE')).rows[0];
      await client.query(
        `INSERT INTO journeys.settings (tenant_id, cap_messages, cap_days, webhook_hosts, updated_by, updated_by_name, updated_at) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, now())
         ON CONFLICT (tenant_id) DO UPDATE SET cap_messages = EXCLUDED.cap_messages, cap_days = EXCLUDED.cap_days, webhook_hosts = EXCLUDED.webhook_hosts, updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [capMessages, capDays, clean, company.userId, company.userName],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'journey_settings', id: null, label: 'Journey settings' },
        before: before ? { capMessages: before.cap_messages, capDays: before.cap_days, webhookHosts: before.webhook_hosts.join(', ') || null } : null,
        after: { capMessages: capMessages as number, capDays: capDays as number, webhookHosts: clean.join(', ') || null },
      });
    });
    return this.settings(company);
  }

  /** POST /v1/journeys/settings/webhook-secret: a new signing secret for "Call a webhook", shown once. */
  async rotateWebhookSecret(company: CompanyContext) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const secret = this.actions.newSecret();
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(
        `INSERT INTO journeys.settings (tenant_id, webhook_secret_sealed, webhook_secret_last4, updated_by, updated_by_name) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4)
         ON CONFLICT (tenant_id) DO UPDATE SET webhook_secret_sealed = EXCLUDED.webhook_secret_sealed, webhook_secret_last4 = EXCLUDED.webhook_secret_last4, updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [this.actions.box.seal(secret, `${company.tenantId}/journey-webhook`), lastFour(secret), company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'rotate', record: { type: 'journey_settings', id: null, label: 'Journey webhook secret' }, after: { last4: lastFour(secret) } });
    });
    return { secret, last4: lastFour(secret) };
  }

  // ------------------------------------------------------------ API enrolment (WD-100)

  private apiContext(tenantId: string, journeyId: string): string {
    return `${tenantId}/journey-api/${journeyId}`;
  }

  /** POST /v1/journeys/:id/api-secret: a new signing secret for API enrolment, shown once (journeys:activate). */
  async rotateApiSecret(company: CompanyContext, id: string) {
    const secret = this.actions.newSecret();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      await client.query('UPDATE journeys.journeys SET api_secret_sealed = $2, api_secret_last4 = $3, updated_at = now() WHERE id = $1', [row.id, this.actions.box.seal(secret, this.apiContext(company.tenantId, row.id)), lastFour(secret)]);
      await this.audit.record(client, { action: 'rotate', record: { type: 'journey', id: row.id, label: row.name }, after: { apiSecretLast4: lastFour(secret) } });
    });
    return { secret, last4: lastFour(secret) };
  }

  /**
   * POST /v1/public/journeys/:id/enrol (no session): another system enrols one of the brand's
   * contacts (by contactId or email) into a live journey. Signed like our own webhooks
   * (Whinora-Signature over "t.body", 5 minutes), with an Idempotency-Key: the same key twice enrols
   * once, and the same signature twice (a replayed request, whatever its key) is a repeat (WD-107).
   */
  async receiveApi(journeyId: string, raw: Buffer, headers: { signature?: string; idempotencyKey?: string }, now = new Date()) {
    if (!isUuid(journeyId)) throw new ApiError(401, 'webhook_signature_invalid');
    const journey = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.journey_api_id', $1, true)`, [journeyId]);
      return (await client.query<JourneyRow & { api_secret_sealed: string | null }>('SELECT * FROM journeys.journeys WHERE id = $1', [journeyId])).rows[0] ?? null;
    });
    if (!journey?.api_secret_sealed) throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, journey.tenant_id))) throw ApiError.notFound();
    let secret: string;
    try {
      secret = this.actions.box.open(journey.api_secret_sealed, this.apiContext(journey.tenant_id, journey.id));
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const body = raw.toString('utf8');
    const check = verifyWebhookSignature(headers.signature, body, [secret], now);
    if (!check.ok) throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    await checkLimits(this.database.pool, [{ key: `journey-api:${journey.id}`, max: 600, seconds: 60 }]);
    if (journey.status !== 'live') throw new ApiError(409, 'journey_not_live');
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw new ApiError(400, 'webhook_body_invalid');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ApiError(400, 'webhook_body_invalid');
    const key = typeof headers.idempotencyKey === 'string' && /^[\w.:-]{1,100}$/.test(headers.idempotencyKey) ? headers.idempotencyKey : null;
    if (!key) throw ApiError.invalidFields([{ field: 'Idempotency-Key', code: 'field_required' }]);
    return this.database.inTenant(journey.tenant_id, async (client) => {
      // CW-4: the key is not signed, so a captured request could be replayed with fresh keys inside
      // the 5 minutes. A signature (time and body) already used is a repeat, whatever the key.
      const signatureId = createHash('sha256').update(headers.signature ?? '').digest('hex');
      const signatureSeen = await client.query(
        `INSERT INTO journeys.events (source, source_id, type, contact_id, data, occurred_at, processed_at) VALUES ('api_signature', $1, 'api', NULL, '{}', $2, $2) ON CONFLICT DO NOTHING RETURNING id`,
        [`${journey.id}:${signatureId}`, now],
      );
      if (!signatureSeen.rows[0]) return { status: 'repeat' as const };
      const contactId = isUuid(payload.contactId)
        ? payload.contactId
        : typeof payload.email === 'string'
          ? ((await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE email = $1 AND status = 'active' AND erased_at IS NULL LIMIT 1`, [payload.email.trim().toLowerCase()])).rows[0]?.id ?? null)
          : null;
      const event = await client.query<{ id: string }>(
        `INSERT INTO journeys.events (source, source_id, type, contact_id, data, occurred_at, processed_at) VALUES ('api', $1, 'api', $2, '{}', $3, $3) ON CONFLICT DO NOTHING RETURNING id`,
        [`${journey.id}:${key}`, contactId, now],
      );
      if (!event.rows[0]) return { status: 'repeat' as const };
      if (!contactId) {
        await client.query('INSERT INTO journeys.trigger_log (journey_id, event_id, outcome, version, at) VALUES ($1, $2, $3, $4, $5)', [journey.id, event.rows[0].id, 'no_contact', journey.live_version, now]);
        return { status: 'no_contact' as const };
      }
      const result = await this.engine.enrol(client, journey, contactId, { source: 'api', eventId: event.rows[0].id, by: 'API', now });
      return { status: result.outcome, enrolmentId: result.enrolmentId };
    });
  }

  /** A hash only, for tests that check the secret is never stored in clear. */
  static fingerprint(secret: string): string {
    return createHmac('sha256', 'journey').update(secret).digest('hex').slice(0, 12);
  }

  static same(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
  }

  // ------------------------------------------------------------ mocks (not in production)

  /**
   * POST /v1/journeys/simulate { kind: 'purchase' | 'crm_stage', contactId, amount?, currency?, stage? }:
   * the WHIN-Finance or WHIN-CRM mock sends a signed event about this contact through the real
   * integrations webhook path (mock links only), so those triggers can be tried on this computer.
   */
  async simulate(company: CompanyContext, body: unknown) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    if (!can(company, 'contacts:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['kind', 'contactId', 'amount', 'currency', 'stage']);
    if (input.kind !== 'purchase' && input.kind !== 'crm_stage') throw ApiError.invalidFields([{ field: 'kind', code: 'invalid_choice' }]);
    if (!isUuid(input.contactId)) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    const contact = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string; email: string | null; brand_ids: string[] }>('SELECT id, email, brand_ids FROM contacts.contacts WHERE id = $1', [input.contactId])).rows[0]);
    if (!contact || (company.brandIds !== null && !contact.brand_ids.some((brand) => company.brandIds!.includes(brand)))) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    if (input.kind === 'purchase') {
      const amount = typeof input.amount === 'string' && /^\d{1,12}(\.\d{1,4})?$/.test(input.amount) ? input.amount : '1499.00';
      const currency = typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency) ? input.currency : 'INR';
      return this.integrations.sendMockEvent(company.tenantId, 'finance', { type: 'invoice.posted', data: { object: 'invoice', id: `inv-sim-${Date.now()}`, status: 'posted', total: amount, currency, marketingContactId: contact.id } });
    }
    const stage = typeof input.stage === 'string' && /^[a-z_ ]{1,40}$/i.test(input.stage) ? input.stage : 'qualified';
    return this.integrations.sendMockEvent(company.tenantId, 'crm', { type: 'deal.stage_changed', data: { object: 'deal', id: `deal-sim-${Date.now()}`, stage, marketingContactId: contact.id } });
  }
}
