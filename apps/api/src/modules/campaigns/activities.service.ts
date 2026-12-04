import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { isDate } from '../planning/plan-rules.js';
import {
  ACTIVITY_FIELDS,
  ACTIVITY_TYPES,
  type ActivityInput,
  type ActivityStatus,
  type ActivityType,
  CAMPAIGN_CHANNEL,
  CLASH_OVER,
  clashesIn,
  dateOf,
  daysBetween,
  emptyWeeksIn,
  generateUtm,
  MESSAGING_TYPES,
  readActivityInput,
  RESULT_FIELDS,
  trackedUrl,
  type Utm,
} from './activity-rules.js';
import { ContentApprovalService } from '../content/content-approval.service.js';
import { CampaignsService } from './campaigns.service.js';
import { buildIcs, type IcsEvent } from './ics.js';
import { calendarEvents } from '../events/event-store.js';

type CampaignRow = {
  id: string;
  name: string;
  status: string;
  brand_id: string | null;
  brand_name: string | null;
  channels: string[];
  starts_on: string | null;
  ends_on: string | null;
  budget: string | null;
  currency: string;
  ics_sequence: number;
  updated_at: Date;
};

type ActivityRow = {
  id: string;
  campaign_id: string;
  type: ActivityType;
  name: string;
  status: ActivityStatus;
  starts_at: string;
  ends_at: string;
  starts_utc: Date;
  ends_utc: Date;
  owner_id: string;
  owner_name: string;
  cost: string | null;
  destination_url: string | null;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_content: string;
  utm_custom: boolean;
  reach: number | null;
  clicks: number | null;
  leads: number | null;
  result_note: string;
  sample: boolean;
  ics_sequence: number;
  updated_at: Date;
};

type Info = { currency: string; timeZone: string; today: string; numberFormat: string; country: string };

const ACTIVITY_COLUMNS = (tz: string) => `a.id, a.campaign_id, a.type, a.name, a.status,
  to_char(a.starts_at AT TIME ZONE ${tz}, 'YYYY-MM-DD"T"HH24:MI') AS starts_at, to_char(a.ends_at AT TIME ZONE ${tz}, 'YYYY-MM-DD"T"HH24:MI') AS ends_at,
  a.starts_at AS starts_utc, a.ends_at AS ends_utc, a.owner_id, a.owner_name, a.cost::text, a.destination_url, a.utm_source, a.utm_medium, a.utm_campaign,
  a.utm_content, a.utm_custom, a.reach, a.clicks, a.leads, a.result_note, a.sample, a.ics_sequence, a.updated_at`;
const CAMPAIGN_COLUMNS = `c.id, c.name, c.status, c.brand_id, b.name AS brand_name, c.channels, c.starts_on::text, c.ends_on::text, c.budget::text, c.currency, c.ics_sequence, c.updated_at`;

/**
 * CW3: while the campaign waits in the Inbox its activities are locked like the campaign (the
 * approver decides on what they see); results typed in by hand (reach, clicks, leads, a note) may
 * still arrive. Cost and status are not results here: they change the budget check.
 */
const WHILE_WAITING = ['reach', 'clicks', 'leads', 'resultNote'] as const;

/** The ICS file's words (the person's language). Never anything about a contact. */
const ICS_WORDS: Record<Language, { calendar: string; campaign: string; status: string; types: Record<ActivityType, string>; statuses: Record<string, string> }> = {
  en: {
    calendar: 'WHIN-MKT marketing calendar',
    campaign: 'Campaign',
    status: 'Status',
    types: { email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS', push: 'Push', social: 'Social post', ad: 'Ad', landing_page: 'Landing page', event: 'Event' },
    statuses: { draft: 'Draft', scheduled: 'Scheduled', running: 'Running', completed: 'Completed', cancelled: 'Cancelled', awaiting_approval: 'Awaiting approval', paused: 'Paused' },
  },
  ar: {
    calendar: 'تقويم التسويق في WHIN-MKT',
    campaign: 'الحملة',
    status: 'الحالة',
    types: { email: 'بريد إلكتروني', whatsapp: 'واتساب', sms: 'رسالة نصية', push: 'إشعار', social: 'منشور اجتماعي', ad: 'إعلان', landing_page: 'صفحة هبوط', event: 'فعالية' },
    statuses: { draft: 'مسودة', scheduled: 'مجدولة', running: 'قيد التشغيل', completed: 'مكتملة', cancelled: 'ملغاة', awaiting_approval: 'بانتظار الاعتماد', paused: 'متوقفة مؤقتًا' },
  },
  hi: {
    calendar: 'WHIN-MKT मार्केटिंग कैलेंडर',
    campaign: 'कैंपेन',
    status: 'स्थिति',
    types: { email: 'ईमेल', whatsapp: 'WhatsApp', sms: 'SMS', push: 'पुश', social: 'सोशल पोस्ट', ad: 'विज्ञापन', landing_page: 'लैंडिंग पेज', event: 'इवेंट' },
    statuses: { draft: 'ड्राफ़्ट', scheduled: 'शेड्यूल्ड', running: 'चल रहा है', completed: 'पूरा', cancelled: 'रद्द', awaiting_approval: 'मंज़ूरी का इंतज़ार', paused: 'रुका हुआ' },
  },
};

export type CalendarQuery = { from: string; to: string; channel?: ActivityType; brand?: string; campaign?: string };

/**
 * M04-02: a campaign's activities — create, change, remove (kept, marked removed), results typed in
 * by hand. The schedule must sit inside the campaign's dates, the costs inside its budget, and a
 * message (email, WhatsApp, SMS, push) on a channel the campaign already has (its audience was
 * counted with the consent filter for it). Every write: campaign log + audit.
 * M04-03: the marketing calendar (activities and campaign spans, the country's holidays and seasons,
 * clashes and empty weeks) and its ICS export.
 */
@Injectable()
export class ActivitiesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    // M05-04: only approved content can be scheduled (company setting).
    @Inject(ContentApprovalService) private readonly contentApproval: ContentApprovalService,
  ) {}

  // ------------------------------------------------------------ activities (M04-02)

  list(company: CompanyContext, campaignId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const campaign = await this.campaign(client, company, campaignId);
      const { rows } = await client.query<ActivityRow>(
        `SELECT ${ACTIVITY_COLUMNS('$2')} FROM campaigns.activities a WHERE a.campaign_id = $1 AND a.removed_at IS NULL ORDER BY a.starts_at, a.created_at`,
        [campaignId, info.timeZone],
      );
      const totals = (await this.campaigns.activityTotals(client, [campaignId])).get(campaignId) ?? { count: 0, cost: null, reach: null, clicks: null, leads: null };
      const editable = can(company, 'campaigns:edit');
      return {
        currency: info.currency,
        timeZone: info.timeZone,
        today: info.today,
        numberFormat: info.numberFormat,
        campaign: { id: campaign.id, name: campaign.name, status: campaign.status, channels: campaign.channels, startsOn: campaign.starts_on, endsOn: campaign.ends_on, budget: campaign.budget === null ? null : normaliseAmount(campaign.budget) },
        // M05 system test (WD-35): scheduled or running with content that is not approved (a warning).
        items: await (async () => {
          const flagged = (await this.contentApproval.approvedOnly(client)) ? (await this.contentApproval.flagged(client, company, campaignId)).filter((row) => row.type === 'activity') : [];
          return rows.map((row) => ({ ...this.view(row), contentNotApproved: flagged.filter((item) => item.targetId === row.id).map((item) => ({ itemId: item.itemId, name: item.name, version: item.version, status: item.status })) }));
        })(),
        totals,
        owners: editable ? await this.owners(client) : [],
        can: {
          edit: editable && !['completed', 'archived', 'awaiting_approval'].includes(campaign.status),
          results: editable && campaign.status !== 'archived',
        },
      };
    });
  }

  /** The generated tags and the tracked link for what is typed so far (nothing is saved). */
  utmPreview(company: CompanyContext, campaignId: string, body: unknown) {
    const input = objectWithOnly(body, ['type', 'name', 'destinationUrl', 'utm', 'activityId']);
    const problems: FieldProblem[] = [];
    const read = readActivityInput({ type: input.type, name: input.name ?? '', ...(Object.hasOwn(input, 'destinationUrl') ? { destinationUrl: input.destinationUrl } : {}), ...(Object.hasOwn(input, 'utm') ? { utm: input.utm } : {}) }, 'INR', problems);
    const realProblems = problems.filter((problem) => problem.field !== 'name');
    if (realProblems.length || !read.type) throw ApiError.invalidFields(realProblems.length ? realProblems : [{ field: 'type', code: 'field_required' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const campaign = await this.campaign(client, company, campaignId);
      const activityId = typeof input.activityId === 'string' && isUuid(input.activityId) ? input.activityId : '00000000';
      const generated = generateUtm({ type: read.type!, campaignName: campaign.name, campaignId: campaign.id, activityName: read.name ?? '', activityId });
      const utm = read.utm ?? generated;
      return { generated, utm, trackedUrl: trackedUrl(read.destinationUrl ?? null, utm) };
    });
  }

  create(company: CompanyContext, campaignId: string, body: unknown) {
    const input = objectWithOnly(body, ACTIVITY_FIELDS);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const problems: FieldProblem[] = [];
      const read = readActivityInput(input, info.currency, problems);
      for (const field of ['type', 'name', 'startsAt', 'endsAt'] as const) {
        if (read[field] === undefined && !problems.some((problem) => problem.field === field)) problems.push({ field, code: 'field_required' });
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      const campaign = await this.campaign(client, company, campaignId, true);
      if (!can(company, 'campaigns:edit') || ['completed', 'archived'].includes(campaign.status)) throw new ApiError(409, 'campaign_not_editable');
      if (campaign.status === 'awaiting_approval') throw new ApiError(409, 'activity_campaign_waiting');
      const owner = await this.ownerFor(client, company, read.ownerId);
      const id = randomUUID();
      const utm = read.utm ?? generateUtm({ type: read.type!, campaignName: campaign.name, campaignId: campaign.id, activityName: read.name!, activityId: id });
      await this.check(client, campaign, { type: read.type!, startsAt: read.startsAt!, endsAt: read.endsAt!, cost: read.cost ?? null, status: read.status ?? 'draft' }, null);
      await client.query(
        `INSERT INTO campaigns.activities (id, campaign_id, type, name, status, starts_at, ends_at, owner_id, owner_name, cost, destination_url, utm_source, utm_medium, utm_campaign, utm_content,
           utm_custom, reach, clicks, leads, result_note, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::timestamp AT TIME ZONE $22, $7::timestamp AT TIME ZONE $22, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $21)`,
        [
          id, campaignId, read.type, read.name, read.status ?? 'draft', read.startsAt, read.endsAt, owner.id, owner.name, read.cost ?? null, read.destinationUrl ?? null,
          utm.source, utm.medium, utm.campaign, utm.content, read.utm != null, read.reach ?? null, read.clicks ?? null, read.leads ?? null, read.resultNote ?? '', company.userId, info.timeZone,
        ],
      );
      const after = { type: read.type, name: read.name, startsAt: read.startsAt, endsAt: read.endsAt, cost: read.cost ?? null, status: read.status ?? 'draft' };
      await this.log(client, campaignId, 'activity_added', null, { activityId: id, ...after }, company);
      await this.audit.record(client, { action: 'create', record: { type: 'campaign_activity', id, label: read.name! }, after: { campaignId, ...after } });
      return this.one(client, id, info);
    });
  }

  update(company: CompanyContext, campaignId: string, activityId: string, body: unknown) {
    const input = objectWithOnly(body, ACTIVITY_FIELDS);
    if (!isUuid(activityId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const problems: FieldProblem[] = [];
      const read = readActivityInput(input, info.currency, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const campaign = await this.campaign(client, company, campaignId, true);
      const row = await this.activity(client, campaignId, activityId, info, true);
      if (campaign.status === 'archived') throw new ApiError(409, 'campaign_not_editable');
      // A Completed campaign takes results only (they often arrive after the last day).
      if (campaign.status === 'completed' && Object.keys(read).some((key) => !(RESULT_FIELDS as readonly string[]).includes(key))) throw new ApiError(409, 'campaign_not_editable');
      const before = this.inputOf(row);
      const next = { ...before, ...read };
      const changed = (Object.keys(read) as (keyof ActivityInput)[]).filter((key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(read[key] ?? null));
      // CW3: only what actually changes counts (the sheet may send unchanged fields along with results).
      if (campaign.status === 'awaiting_approval' && (changed.some((key) => !(WHILE_WAITING as readonly string[]).includes(key)) || read.utm === null)) throw new ApiError(409, 'activity_campaign_waiting');
      // utm: null = back to the generated tags; a type change regenerates tags that were never typed by hand.
      let utm: Utm = next.utm ?? before.utm!;
      let custom = row.utm_custom;
      if (read.utm === null || (read.type && read.type !== row.type && !row.utm_custom)) {
        utm = generateUtm({ type: next.type!, campaignName: campaign.name, campaignId: campaign.id, activityName: next.name!, activityId });
        custom = false;
        if (!changed.includes('utm')) changed.push('utm');
      } else if (read.utm) custom = true;
      if (!changed.length) return this.one(client, activityId, info);
      // CW6: the status counts too (a Cancelled activity's cost leaves the budget; back from Cancelled it returns).
      const scheduleChanged = changed.some((key) => ['type', 'startsAt', 'endsAt', 'cost', 'status'].includes(key));
      if (scheduleChanged) await this.check(client, campaign, { type: next.type!, startsAt: next.startsAt!, endsAt: next.endsAt!, cost: next.cost ?? null, status: next.status! }, activityId);
      // M05-04: scheduling (or running) an activity needs its template version approved.
      if (changed.includes('status') && ['scheduled', 'running'].includes(next.status!)) await this.contentApproval.refuseUnapproved(client, { activityId });
      const owner = read.ownerId && read.ownerId !== row.owner_id ? await this.ownerFor(client, company, read.ownerId) : { id: row.owner_id, name: row.owner_name };
      await client.query(
        `UPDATE campaigns.activities SET type = $2, name = $3, status = $4, starts_at = $5::timestamp AT TIME ZONE $20, ends_at = $6::timestamp AT TIME ZONE $20, owner_id = $7, owner_name = $8,
           cost = $9, destination_url = $10, utm_source = $11, utm_medium = $12, utm_campaign = $13, utm_content = $14, utm_custom = $15, reach = $16, clicks = $17, leads = $18,
           result_note = $19, updated_by = $21, updated_at = now() WHERE id = $1`,
        [
          activityId, next.type, next.name, next.status, next.startsAt, next.endsAt, owner.id, owner.name, next.cost ?? null, next.destinationUrl ?? null,
          utm.source, utm.medium, utm.campaign, utm.content, custom, next.reach ?? null, next.clicks ?? null, next.leads ?? null, next.resultNote ?? '', info.timeZone, company.userId,
        ],
      );
      const after = { ...next, utm, ownerId: owner.id };
      const pick = (source: Record<string, unknown>) => Object.fromEntries(changed.map((key) => [key, source[key] ?? null]));
      await this.log(client, campaignId, 'activity_changed', { activityId, ...pick(before) }, { activityId, name: next.name, ...pick(after) }, company);
      await this.audit.record(client, { action: 'update', record: { type: 'campaign_activity', id: activityId, label: next.name! }, before: pick(before), after: pick(after) });
      return this.one(client, activityId, info);
    });
  }

  remove(company: CompanyContext, campaignId: string, activityId: string) {
    if (!isUuid(activityId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const campaign = await this.campaign(client, company, campaignId, true);
      const row = await this.activity(client, campaignId, activityId, info, true);
      if (['completed', 'archived'].includes(campaign.status)) throw new ApiError(409, 'campaign_not_editable');
      if (campaign.status === 'awaiting_approval') throw new ApiError(409, 'activity_campaign_waiting');
      await client.query(`UPDATE campaigns.activities SET removed_at = now(), updated_by = $2, updated_at = now() WHERE id = $1`, [activityId, company.userId]);
      await this.log(client, campaignId, 'activity_removed', { activityId, name: row.name, type: row.type }, null, company);
      await this.audit.record(client, { action: 'delete', record: { type: 'campaign_activity', id: activityId, label: row.name }, before: { campaignId, type: row.type, name: row.name, startsAt: row.starts_at, endsAt: row.ends_at, cost: row.cost === null ? null : normaliseAmount(row.cost) } });
      return { removed: true };
    });
  }

  /** The schedule inside the campaign's dates, the costs inside its budget, a message on one of its channels. */
  private async check(client: pg.PoolClient, campaign: CampaignRow, next: { type: ActivityType; startsAt: string; endsAt: string; cost: string | null; status: ActivityStatus }, exceptId: string | null) {
    if (next.endsAt < next.startsAt) throw ApiError.invalidFields([{ field: 'endsAt', code: 'field_invalid' }]);
    if (!campaign.starts_on || !campaign.ends_on) throw new ApiError(409, 'activity_campaign_no_dates');
    if (dateOf(next.startsAt) < campaign.starts_on || dateOf(next.endsAt) > campaign.ends_on) {
      throw new ApiError(409, 'activity_outside_campaign', [], {}, { startsOn: campaign.starts_on, endsOn: campaign.ends_on });
    }
    if (MESSAGING_TYPES.includes(next.type) && !campaign.channels.includes(CAMPAIGN_CHANNEL[next.type])) {
      throw new ApiError(409, 'activity_channel_not_on_campaign', [], {}, { channel: CAMPAIGN_CHANNEL[next.type] });
    }
    if (campaign.budget !== null) {
      const { rows } = await client.query<{ used: string }>(
        // CW6: Cancelled activities spend nothing.
        `SELECT coalesce(sum(cost), 0)::text AS used FROM campaigns.activities WHERE campaign_id = $1 AND removed_at IS NULL AND status <> 'cancelled' AND ($2::uuid IS NULL OR id <> $2::uuid)`,
        [campaign.id, exceptId],
      );
      const used = normaliseAmount(rows[0]!.used);
      const total = toUnits(used) + toUnits(next.status === 'cancelled' ? '0' : (next.cost ?? '0'));
      if (total > toUnits(normaliseAmount(campaign.budget))) {
        throw new ApiError(409, 'activity_over_budget', [], {}, { budget: normaliseAmount(campaign.budget), usedByOthers: used });
      }
    }
  }

  // ------------------------------------------------------------ calendar (M04-03)

  readCalendarQuery(raw: Record<string, unknown>): CalendarQuery {
    const from = raw.from;
    const to = raw.to;
    if (!isDate(from) || !isDate(to) || to < from || daysBetween(from, to) > 92) {
      throw ApiError.invalidFields([{ field: !isDate(from) ? 'from' : 'to', code: 'field_invalid' }]);
    }
    const query: CalendarQuery = { from, to };
    if (typeof raw.channel === 'string' && (ACTIVITY_TYPES as readonly string[]).includes(raw.channel)) query.channel = raw.channel as ActivityType;
    if (typeof raw.brand === 'string' && isUuid(raw.brand)) query.brand = raw.brand;
    if (typeof raw.campaign === 'string' && isUuid(raw.campaign)) query.campaign = raw.campaign;
    return query;
  }

  calendar(company: CompanyContext, raw: Record<string, unknown>) {
    const query = this.readCalendarQuery(raw);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const { campaigns, activities } = await this.calendarRows(client, company, query, info);
      const editable = can(company, 'campaigns:edit');
      const items = activities.map((row) => ({
        ...this.view(row),
        campaignName: campaigns.get(row.campaign_id)?.name ?? '',
        brandId: campaigns.get(row.campaign_id)?.brand_id ?? null,
        brandName: campaigns.get(row.campaign_id)?.brand_name ?? null,
        startsOn: dateOf(row.starts_at),
        endsOn: dateOf(row.ends_at),
        can: { move: editable && !['completed', 'archived', 'awaiting_approval'].includes(campaigns.get(row.campaign_id)?.status ?? 'archived') },
      }));
      const spans = [...campaigns.values()]
        .filter((c) => c.starts_on && c.ends_on && c.starts_on <= query.to && c.ends_on >= query.from)
        .filter((c) => !query.channel || c.channels.includes(CAMPAIGN_CHANNEL[query.channel]) || activities.some((a) => a.campaign_id === c.id))
        .map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          brandId: c.brand_id,
          brandName: c.brand_name,
          channels: c.channels,
          startsOn: c.starts_on!,
          endsOn: c.ends_on!,
          can: { move: editable && ['draft', 'scheduled', 'running', 'paused'].includes(c.status) },
        }));
      const ruleRows = items.map((item) => ({ id: item.id, type: item.type, brandId: item.brandId, status: item.status, startsOn: item.startsOn, endsOn: item.endsOn }));
      // M12-02: social posts (scheduled, waiting, published…) with their campaign, on the same calendar.
      const posts = query.channel && query.channel !== 'social' ? [] : await this.socialPosts(client, company, query, info);
      // M14-01: events (draft and published) at their start time in the company's zone, with events:view.
      const events = (query.channel && query.channel !== 'event') || !can(company, 'events:view') ? [] : await calendarEvents(client, company, query, info.timeZone);
      return {
        from: query.from,
        to: query.to,
        today: info.today,
        timeZone: info.timeZone,
        country: info.country,
        currency: info.currency,
        numberFormat: info.numberFormat,
        activities: items,
        campaigns: spans,
        posts,
        events,
        holidays: this.holidays(info.country, query.from, query.to),
        clashes: clashesIn(ruleRows, query.from, query.to),
        emptyWeeks: emptyWeeksIn(ruleRows, query.from, query.to),
        rules: { clashOver: CLASH_OVER },
        can: { edit: editable },
      };
    });
  }

  /** M12-02: the social posts in the range (in the person's brands), at their publishing time in the company's zone. */
  private async socialPosts(client: pg.PoolClient, company: CompanyContext, query: CalendarQuery, info: Info) {
    const params: unknown[] = [info.timeZone, query.from, query.to];
    const p = (value: unknown) => `$${params.push(value)}`;
    const where = [`p.removed_at IS NULL`, `p.status <> 'cancelled'`, `coalesce(p.published_at, p.scheduled_at) IS NOT NULL`, `(coalesce(p.published_at, p.scheduled_at) AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date`];
    if (company.brandIds !== null) where.push(`p.brand_id = ANY(${p(company.brandIds)}::uuid[])`);
    if (query.brand) where.push(`p.brand_id = ${p(query.brand)}::uuid`);
    if (query.campaign) where.push(`p.campaign_id = ${p(query.campaign)}::uuid`);
    const { rows } = await client.query<{ id: string; name: string; status: string; at: string; brand_id: string; brand_name: string; campaign_id: string | null; campaign_name: string | null; networks: string[] | null }>(
      `SELECT p.id, p.name, p.status, to_char(coalesce(p.published_at, p.scheduled_at) AT TIME ZONE $1, 'YYYY-MM-DD"T"HH24:MI') AS at, p.brand_id, b.name AS brand_name, p.campaign_id, c.name AS campaign_name,
              (SELECT array_agg(DISTINCT t.network ORDER BY t.network) FROM social.post_targets t WHERE t.post_id = p.id) AS networks
         FROM social.posts p JOIN tenant.brands b ON b.id = p.brand_id LEFT JOIN campaigns.campaigns c ON c.id = p.campaign_id
        WHERE ${where.join(' AND ')} ORDER BY 4 LIMIT 1000`,
      params,
    );
    return rows.map((row) => ({ id: row.id, name: row.name, status: row.status, at: row.at, on: row.at.slice(0, 10), brandId: row.brand_id, brandName: row.brand_name, campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null, networks: row.networks ?? [] }));
  }

  /** The country's holidays, festivals and seasons overlapping the range (approximate dates kept as such). */
  private holidays(country: string, from: string, to: string) {
    let pack;
    try {
      pack = this.packs.get(country);
    } catch {
      return [];
    }
    const out: { id: string; name: Record<string, string>; kind: string; startsOn: string; endsOn: string; approximate: boolean }[] = [];
    for (const holiday of pack.holidays) {
      for (const date of holiday.dates) {
        const end = date.end ?? date.start;
        if (date.start <= to && end >= from) out.push({ id: `${holiday.id}-${date.year}`, name: { ...holiday.name }, kind: holiday.kind, startsOn: date.start, endsOn: end, approximate: date.approximate });
      }
    }
    return out.sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  }

  async ics(company: CompanyContext, language: Language, raw: Record<string, unknown>): Promise<{ ics: string; from: string; to: string }> {
    const query = this.readCalendarQuery(raw);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const { campaigns, activities } = await this.calendarRows(client, company, query, info);
      const words = ICS_WORDS[language];
      const events: IcsEvent[] = [];
      for (const c of campaigns.values()) {
        if (!c.starts_on || !c.ends_on || c.starts_on > query.to || c.ends_on < query.from) continue;
        if (query.channel && !c.channels.includes(CAMPAIGN_CHANNEL[query.channel]) && !activities.some((a) => a.campaign_id === c.id)) continue;
        events.push({
          uid: `campaign-${c.id}@whin-mkt`,
          kind: 'allDay',
          startsOn: c.starts_on,
          endsOn: c.ends_on,
          summary: `${words.campaign}: ${c.name}`,
          description: `${words.status}: ${words.statuses[c.status] ?? c.status}`,
          categories: [words.campaign],
          status: c.status === 'draft' || c.status === 'awaiting_approval' ? 'TENTATIVE' : 'CONFIRMED',
          sequence: c.ics_sequence,
          lastModified: c.updated_at,
        });
      }
      for (const a of activities) {
        const campaign = campaigns.get(a.campaign_id);
        events.push({
          uid: `activity-${a.id}@whin-mkt`,
          kind: 'timed',
          start: a.starts_utc,
          end: a.ends_utc,
          summary: `${words.types[a.type]}: ${a.name}`,
          description: `${words.campaign}: ${campaign?.name ?? ''}\n${words.status}: ${words.statuses[a.status] ?? a.status}`,
          categories: [words.types[a.type]],
          status: a.status === 'cancelled' ? 'CANCELLED' : a.status === 'draft' ? 'TENTATIVE' : 'CONFIRMED',
          sequence: a.ics_sequence,
          lastModified: a.updated_at,
        });
      }
      return { ics: buildIcs({ calendarName: words.calendar, events }), from: query.from, to: query.to };
    });
  }

  /** Campaigns (not Archived, in the person's brands) and their activities overlapping the range, with the filters. */
  private async calendarRows(client: pg.PoolClient, company: CompanyContext, query: CalendarQuery, info: Info) {
    const where = [this.brandScope(company), `c.status <> 'archived'`];
    const params: unknown[] = [];
    const p = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    if (query.brand) where.push(`c.brand_id = ${p(query.brand)}::uuid`);
    if (query.campaign) where.push(`c.id = ${p(query.campaign)}::uuid`);
    const { rows: campaignRows } = await client.query<CampaignRow>(`SELECT ${CAMPAIGN_COLUMNS} FROM campaigns.campaigns c LEFT JOIN tenant.brands b ON b.id = c.brand_id WHERE ${where.join(' AND ')} LIMIT 1000`, params);
    const campaigns = new Map(campaignRows.map((row) => [row.id, row]));
    if (!campaigns.size) return { campaigns, activities: [] as ActivityRow[] };
    const activityParams: unknown[] = [[...campaigns.keys()], info.timeZone, query.from, query.to];
    const channel = query.channel ? ` AND a.type = $${activityParams.push(query.channel)}` : '';
    const { rows: activities } = await client.query<ActivityRow>(
      `SELECT ${ACTIVITY_COLUMNS('$2')} FROM campaigns.activities a
        WHERE a.campaign_id = ANY($1::uuid[]) AND a.removed_at IS NULL
          AND (a.starts_at AT TIME ZONE $2)::date <= $4::date AND (a.ends_at AT TIME ZONE $2)::date >= $3::date${channel}
        ORDER BY a.starts_at, a.created_at LIMIT 2000`,
      activityParams,
    );
    return { campaigns, activities };
  }

  // ------------------------------------------------------------ helpers

  private view(row: ActivityRow) {
    const utm = { source: row.utm_source, medium: row.utm_medium, campaign: row.utm_campaign, content: row.utm_content };
    return {
      id: row.id,
      campaignId: row.campaign_id,
      type: row.type,
      name: row.name,
      status: row.status,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      owner: { id: row.owner_id, name: row.owner_name },
      cost: row.cost === null ? null : normaliseAmount(row.cost),
      destinationUrl: row.destination_url,
      utm,
      utmCustom: row.utm_custom,
      trackedUrl: trackedUrl(row.destination_url, utm),
      reach: row.reach,
      clicks: row.clicks,
      leads: row.leads,
      resultNote: row.result_note,
      messaging: MESSAGING_TYPES.includes(row.type),
      sample: row.sample,
      updatedAt: row.updated_at,
    };
  }

  private inputOf(row: ActivityRow): ActivityInput {
    return {
      type: row.type,
      name: row.name,
      status: row.status,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      ownerId: row.owner_id,
      cost: row.cost === null ? null : normaliseAmount(row.cost),
      destinationUrl: row.destination_url,
      utm: { source: row.utm_source, medium: row.utm_medium, campaign: row.utm_campaign, content: row.utm_content },
      reach: row.reach,
      clicks: row.clicks,
      leads: row.leads,
      resultNote: row.result_note,
    };
  }

  private async one(client: pg.PoolClient, id: string, info: Info) {
    const { rows } = await client.query<ActivityRow>(`SELECT ${ACTIVITY_COLUMNS('$2')} FROM campaigns.activities a WHERE a.id = $1`, [id, info.timeZone]);
    return this.view(rows[0]!);
  }

  private async activity(client: pg.PoolClient, campaignId: string, id: string, info: Info, lock = false): Promise<ActivityRow> {
    const { rows } = await client.query<ActivityRow>(
      `SELECT ${ACTIVITY_COLUMNS('$3')} FROM campaigns.activities a WHERE a.id = $1 AND a.campaign_id = $2 AND a.removed_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
      [id, campaignId, info.timeZone],
    );
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  /** The campaign, only when the person may see it (an Agency member: their brands only). */
  private async campaign(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<CampaignRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<CampaignRow>(
      `SELECT ${CAMPAIGN_COLUMNS} FROM campaigns.campaigns c LEFT JOIN tenant.brands b ON b.id = c.brand_id WHERE c.id = $1 AND ${this.brandScope(company)}${lock ? ' FOR UPDATE OF c' : ''}`,
      [id],
    );
    if (!rows[0]) throw ApiError.notFound();
    return { ...rows[0], currency: rows[0].currency.trim() };
  }

  /** People who may own an activity: the company's members except Viewers. */
  private async owners(client: pg.PoolClient): Promise<{ id: string; name: string }[]> {
    const { rows } = await client.query<{ id: string; name: string }>(
      `SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
        WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.role <> 'viewer' ORDER BY u.name`,
    );
    return rows;
  }

  private async ownerFor(client: pg.PoolClient, company: CompanyContext, ownerId: string | undefined): Promise<{ id: string; name: string }> {
    if (!ownerId || ownerId === company.userId) return { id: company.userId, name: company.userName };
    const found = (await this.owners(client)).find((person) => person.id === ownerId);
    if (!found) throw ApiError.invalidFields([{ field: 'ownerId', code: 'field_invalid' }]);
    return found;
  }

  private brandScope(company: CompanyContext): string {
    if (company.brandIds === null) return 'TRUE';
    const ids = company.brandIds.filter(isUuid).map((id) => `'${id}'::uuid`);
    return ids.length ? `c.brand_id IN (${ids.join(', ')})` : 'FALSE';
  }

  private async info(client: pg.PoolClient): Promise<Info> {
    const { rows } = await client.query(`SELECT currency, time_zone, number_format, country, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`);
    const row = rows[0]!;
    return { currency: String(row.currency).trim(), timeZone: row.time_zone, today: row.today, numberFormat: row.number_format, country: row.country };
  }

  private async log(client: pg.PoolClient, campaignId: string, event: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null, actor: { userId: string; userName: string }) {
    await client.query(
      `INSERT INTO campaigns.activity (campaign_id, version, event, before, after, actor_id, actor_name) VALUES ($1, (SELECT version FROM campaigns.campaigns WHERE id = $1), $2, $3, $4, $5, $6)`,
      [campaignId, event, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after), actor.userId, actor.userName],
    );
  }
}

