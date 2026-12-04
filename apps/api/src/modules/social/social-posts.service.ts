// M12-02: the post scheduler. A post is written once (text, link, photos and videos from the brand's
// asset library) and goes to one or more connected accounts; each account's version may change the
// text, the title (YouTube) and the media, and is checked against its network's rules
// (social-networks.ts) and the brand rules (banned words, claims, prices: the same deterministic
// checks as templates). A link becomes one short link per network (M11-03 links, UTM source = the
// network, campaign = the post's campaign). Every post is approved in the Inbox before it is
// published (type social.post: content:approve; nobody approves their own); a change to an approved
// post sends it back to Draft. The social publisher (social-publisher.ts) publishes approved posts
// at their time. The best time comes from the brand's own published posts on the network, else the
// country pack's defaults. Posts appear on the marketing calendar with their campaign.
// Reading needs channels:view; writing needs sends:send and the right to post to each account
// (social-accounts.service.ts). Agency: their brands only. Every change is audited.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { ErrorCode } from '../../errors/messages.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import { runContentChecks } from '../ai/content-checks.js';
import { AuditService } from '../audit/audit.service.js';
import { slug } from '../campaigns/activity-rules.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import type { Decider, RequestForType } from '../inbox/inbox-types.js';
import { LinksService } from '../tracking/links.service.js';
import { safeDestination } from '../tracking/tracking-rules.js';
import { ACCOUNT_SELECT, type AccountRow, accountState, SocialAccountsService } from './social-accounts.service.js';
import { bestTimes, checkVariant, type DefaultSlot, type EngagementRow, finalText, isNetwork, type MediaInfo, NETWORK_RULES, NETWORKS, type Network, nextSlotTimes, type VariantProblem, weightedLength } from './social-networks.js';

export const SOCIAL_POST_APPROVAL = 'social.post';
const MAX_TARGETS = 10;
const MAX_ASSETS = 10;
const HISTORY_DAYS = 90;

export type PostStatus = 'draft' | 'awaiting_approval' | 'rejected' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'cancelled';

export type PostRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name: string;
  campaign_id: string | null;
  campaign_name: string | null;
  name: string;
  base_text: string;
  link_url: string | null;
  link_other_domain_ok: boolean;
  asset_ids: string[];
  status: PostStatus;
  scheduled_at: Date | null;
  version: number;
  inbox_request_id: string | null;
  submitted_by: string | null;
  /** Who the post goes out for (the submitter, or whoever last pressed Try again): checked again at publish time. */
  publish_by: string | null;
  /** Everyone who changed it since its last approval: none of them may approve it (M12 system test MF3). */
  edited_by: string[];
  submitted_by_name: string | null;
  submitted_at: Date | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_reason: string | null;
  published_at: Date | null;
  removed_at: Date | null;
  sample: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

export type TargetRow = {
  id: string;
  post_id: string;
  account_id: string;
  network: Network;
  text: string | null;
  title: string | null;
  asset_ids: string[] | null;
  link_id: string | null;
  short_url: string | null;
  status: 'pending' | 'publishing' | 'published' | 'failed' | 'cancelled';
  attempts: number;
  next_attempt_at: Date | null;
  last_error: string | null;
  external_id: string | null;
  external_url: string | null;
  published_at: Date | null;
  reach: number | null;
  engagement: number | null;
};

export const POST_SELECT = `SELECT p.*, b.name AS brand_name, c.name AS campaign_name FROM social.posts p JOIN tenant.brands b ON b.id = p.brand_id LEFT JOIN campaigns.campaigns c ON c.id = p.campaign_id`;

type TargetInput = { accountId: string; text: string | null; title: string | null; assetIds: string[] | null };
type PostInput = { brandId: string; campaignId: string | null; name: string; text: string; linkUrl: string | null; otherDomainOk: boolean; assetIds: string[]; scheduledAt: Date | null; targets: TargetInput[] };
type Check = Omit<VariantProblem, 'code'> & { code: VariantProblem['code'] | 'social_content_blocked'; source: 'network' | 'brand'; term?: string };

const EDITABLE: PostStatus[] = ['draft', 'rejected', 'scheduled'];
/** A version that is live on its network (or going out now): never reset, changed, removed or posted again (WD-151, M12 system test MF1). */
const LIVE = ['published', 'publishing'];
const hasLive = (targets: Pick<TargetRow, 'status'>[]) => targets.some((target) => LIVE.includes(target.status));

@Injectable()
export class SocialPostsService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(SocialAccountsService) private readonly accounts: SocialAccountsService,
    @Inject(LinksService) private readonly links: LinksService,
    @Inject(BrandVoiceService) private readonly voices: BrandVoiceService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(SOCIAL_POST_APPROVAL, {
      permission: 'content:approve',
      resubmitFromRecord: true,
      resubmitFromRecordCode: 'social_resubmit_from_record',
      rejectNeedsComment: true,
      describe: {
        name: { en: 'Social post approval', ar: 'اعتماد منشور اجتماعي', hi: 'सोशल पोस्ट की मंज़ूरी' },
        fields: {
          name: { en: 'Post', ar: 'المنشور', hi: 'पोस्ट' },
          brand: { en: 'Brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
          campaign: { en: 'Campaign', ar: 'الحملة', hi: 'अभियान' },
          accounts: { en: 'Accounts', ar: 'الحسابات', hi: 'खाते' },
          when: { en: 'Publish at', ar: 'وقت النشر', hi: 'प्रकाशित होने का समय' },
          text: { en: 'Text', ar: 'النص', hi: 'टेक्स्ट' },
          warnings: { en: 'Check warnings', ar: 'تنبيهات الفحص', hi: 'जाँच की चेतावनियाँ' },
        },
        reasons: {
          social_always: {
            en: 'Every social post is approved before it is published.',
            ar: 'يُعتمد كل منشور اجتماعي قبل نشره.',
            hi: 'हर सोशल पोस्ट प्रकाशित होने से पहले मंज़ूर होती है।',
          },
          social_change: {
            en: 'A change to a post that was approved (version {version}).',
            ar: 'تعديل على منشور سبق اعتماده (النسخة {version}).',
            hi: 'पहले मंज़ूर हुई पोस्ट में बदलाव (संस्करण {version})।',
          },
        },
      },
      onApproved: (client, request, decider) => this.decided(client, request, decider, 'scheduled'),
      onRejected: (client, request, decider) => this.decided(client, request, decider, 'rejected'),
      onSentBack: (client, request, decider) => this.decided(client, request, decider, 'draft'),
      onWithdrawn: (client, request, decider) => this.decided(client, request, decider, 'draft'),
    });
  }

  // ------------------------------------------------------------ reading

  private async company(client: pg.PoolClient) {
    return (await client.query<{ country: string; time_zone: string }>('SELECT country, time_zone FROM tenant.companies')).rows[0]!;
  }

  async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<PostRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<PostRow>(`${POST_SELECT} WHERE p.id = $1 AND p.removed_at IS NULL${lock ? ' FOR UPDATE OF p' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  async targets(client: pg.PoolClient, postIds: string[]): Promise<TargetRow[]> {
    if (!postIds.length) return [];
    return (await client.query<TargetRow>('SELECT * FROM social.post_targets WHERE post_id = ANY($1::uuid[]) ORDER BY network, id', [postIds])).rows;
  }

  private async accountRows(client: pg.PoolClient, ids: string[]): Promise<Map<string, AccountRow>> {
    if (!ids.length) return new Map();
    const { rows } = await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = ANY($1::uuid[])`, [ids]);
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async media(client: pg.PoolClient, ids: string[]): Promise<Map<string, MediaInfo>> {
    if (!ids.length) return new Map();
    const { rows } = await client.query<{ id: string; name: string; kind: MediaInfo['kind']; content_type: string }>('SELECT id, name, kind, content_type FROM content.assets WHERE id = ANY($1::uuid[])', [ids]);
    return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name, kind: row.kind, contentType: row.content_type }]));
  }

  private placeholder(): string {
    return `${this.config.webOrigin}/l/xxxxxxx`;
  }

  /** A target's text and media as they will go out (the post's own unless the version has its own). */
  private resolved(post: Pick<PostRow, 'base_text' | 'link_url' | 'asset_ids'>, target: Pick<TargetRow, 'text' | 'asset_ids' | 'short_url'>, preview: boolean) {
    const text = target.text ?? post.base_text;
    const url = post.link_url ? (target.short_url ?? (preview ? this.placeholder() : null)) : null;
    return { text: finalText(text, url), assetIds: target.asset_ids ?? post.asset_ids };
  }

  /** The network rules and brand rules for every version of a post. */
  private async checksOf(company: CompanyContext, post: PostRow, targets: TargetRow[], accounts: Map<string, AccountRow>, media: Map<string, MediaInfo>, country: string): Promise<Map<string, Check[]>> {
    const { voice } = await this.voices.effective(company, post.brand_id);
    const out = new Map<string, Check[]>();
    for (const target of targets) {
      const { text, assetIds } = this.resolved(post, target, true);
      const checks: Check[] = checkVariant(target.network, { text, title: target.title, media: assetIds.map((id) => media.get(id)).filter((item): item is MediaInfo => Boolean(item)), hasLink: Boolean(post.link_url) }).map((problem) => ({ ...problem, source: 'network' as const }));
      const language = accounts.get(target.account_id)?.language ?? 'en';
      const brandText = [target.title ?? '', text].join('\n').trim();
      if (brandText) {
        const options = this.voices.checkOptions(voice, { language, country, channel: 'social', category: 'promotional' });
        for (const violation of runContentChecks(brandText, options)) checks.push({ code: 'social_content_blocked', severity: violation.severity, source: 'brand', term: violation.term, params: { check: violation.code } });
      }
      out.set(target.id, checks);
    }
    return out;
  }

  private postCan(company: CompanyContext, row: PostRow, targets: TargetRow[], accounts: Map<string, AccountRow>, posters: Map<string, { id: string }[]>) {
    const mayPostAll = can(company, 'sends:send') && mayUseBrand(company, row.brand_id) && targets.every((target) => {
      const account = accounts.get(target.account_id);
      return account ? this.accounts.mayPost(company, account, posters) : false;
    });
    return {
      edit: mayPostAll && EDITABLE.includes(row.status) && !hasLive(targets),
      submit: mayPostAll && (row.status === 'draft' || row.status === 'rejected'),
      cancel: mayPostAll && (row.status === 'scheduled' || row.status === 'awaiting_approval'),
      remove: mayPostAll && ['draft', 'rejected', 'cancelled', 'failed'].includes(row.status) && !hasLive(targets),
      retry: mayPostAll && row.status === 'failed' && targets.some((target) => target.status === 'failed'),
    };
  }

  private view(company: CompanyContext, row: PostRow, targets: TargetRow[], accounts: Map<string, AccountRow>, posters: Map<string, { id: string }[]>, media: Map<string, MediaInfo>, checks: Map<string, Check[]> | null) {
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name },
      campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
      name: row.name,
      text: row.base_text,
      linkUrl: row.link_url,
      otherDomainOk: row.link_other_domain_ok,
      assetIds: row.asset_ids,
      media: row.asset_ids.map((id) => media.get(id)).filter(Boolean),
      status: row.status,
      scheduledAt: row.scheduled_at?.toISOString() ?? null,
      publishedAt: row.published_at?.toISOString() ?? null,
      version: row.version,
      approval: {
        inboxRequestId: row.inbox_request_id,
        submittedBy: row.submitted_by_name,
        submittedAt: row.submitted_at?.toISOString() ?? null,
        decidedBy: row.decided_by_name,
        decidedAt: row.decided_at?.toISOString() ?? null,
        reason: row.decision_reason,
      },
      targets: targets
        .filter((target) => target.post_id === row.id)
        .map((target) => {
          const account = accounts.get(target.account_id);
          const resolved = this.resolved(row, target, true);
          return {
            id: target.id,
            account: account ? { id: account.id, network: account.network, handle: account.handle, displayName: account.display_name, language: account.language, state: accountState(account) } : null,
            network: target.network,
            text: target.text,
            title: target.title,
            assetIds: target.asset_ids,
            finalText: resolved.text,
            length: weightedLength(resolved.text, target.network),
            maxLength: NETWORK_RULES[target.network].maxText,
            media: resolved.assetIds.map((id) => media.get(id)).filter(Boolean),
            shortUrl: target.short_url,
            status: target.status,
            attempts: target.attempts,
            nextAttemptAt: target.next_attempt_at?.toISOString() ?? null,
            lastError: target.last_error,
            externalUrl: target.external_url,
            publishedAt: target.published_at?.toISOString() ?? null,
            reach: target.reach,
            engagement: target.engagement,
            checks: checks?.get(target.id) ?? null,
          };
        }),
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      sample: row.sample,
      can: this.postCan(company, row, targets.filter((target) => target.post_id === row.id), accounts, posters),
    };
  }

  /** GET /v1/social/posts?status=&network=&campaignId=&brandId=&from=&to= */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const where = ['p.removed_at IS NULL'];
      const params: unknown[] = [];
      const p = (value: unknown) => `$${params.push(value)}`;
      if (typeof query.status === 'string' && query.status) where.push(`p.status = ${p(query.status)}`);
      if (isUuid(query.campaignId)) where.push(`p.campaign_id = ${p(query.campaignId)}::uuid`);
      if (isUuid(query.brandId)) where.push(`p.brand_id = ${p(query.brandId)}::uuid`);
      if (isNetwork(query.network)) where.push(`EXISTS (SELECT 1 FROM social.post_targets t WHERE t.post_id = p.id AND t.network = ${p(query.network)})`);
      const { rows } = await client.query<PostRow>(`${POST_SELECT} WHERE ${where.join(' AND ')} ORDER BY coalesce(p.scheduled_at, p.created_at) DESC LIMIT 300`, params);
      const visible = rows.filter((row) => mayUseBrand(company, row.brand_id));
      const targets = await this.targets(client, visible.map((row) => row.id));
      const accounts = await this.accountRows(client, [...new Set(targets.map((target) => target.account_id))]);
      const posters = await this.accounts.postersOf(client, [...accounts.keys()]);
      const media = await this.media(client, [...new Set(visible.flatMap((row) => row.asset_ids).concat(targets.flatMap((target) => target.asset_ids ?? [])))]);
      const counts = (await client.query<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM social.posts WHERE removed_at IS NULL ${company.brandIds === null ? '' : 'AND brand_id = ANY($1::uuid[])'} GROUP BY status`, company.brandIds === null ? [] : [company.brandIds])).rows;
      return {
        items: visible.map((row) => this.view(company, row, targets, accounts, posters, media, null)),
        counts: Object.fromEntries(counts.map((row) => [row.status, row.n])),
        canCreate: can(company, 'sends:send'),
      };
    });
  }

  /** GET /v1/social/posts/:id: with every version's checks. */
  async get(company: CompanyContext, id: string) {
    const loaded = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const targets = await this.targets(client, [row.id]);
      const accounts = await this.accountRows(client, targets.map((target) => target.account_id));
      const posters = await this.accounts.postersOf(client, [...accounts.keys()]);
      const media = await this.media(client, [...new Set([...row.asset_ids, ...targets.flatMap((target) => target.asset_ids ?? [])])]);
      return { row, targets, accounts, posters, media, info: await this.company(client) };
    });
    const checks = await this.checksOf(company, loaded.row, loaded.targets, loaded.accounts, loaded.media, loaded.info.country);
    return this.view(company, loaded.row, loaded.targets, loaded.accounts, loaded.posters, loaded.media, checks);
  }

  /** GET /v1/social/options?brandId=: what the composer offers (accounts the person may post to, campaigns, media). */
  async options(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows: brands } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`);
      const visible = brands.filter((brand) => mayUseBrand(company, brand.id));
      const brandId = isUuid(query.brandId) && visible.some((brand) => brand.id === query.brandId) ? query.brandId : (visible[0]?.id ?? null);
      if (!brandId) return { brands: [], brandId: null, accounts: [], campaigns: [], assets: [], networks: NETWORKS, rules: NETWORK_RULES };
      const { rows: accountRows } = await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.brand_id = $1 AND a.status <> 'disconnected' ORDER BY a.network, a.display_name`, [brandId]);
      const posters = await this.accounts.postersOf(client, accountRows.map((row) => row.id));
      const { rows: campaigns } = await client.query<{ id: string; name: string; status: string; starts_on: string | null; ends_on: string | null }>(
        `SELECT id, name, status, starts_on::text, ends_on::text FROM campaigns.campaigns WHERE status <> 'archived' AND (brand_id = $1 OR (brand_id IS NULL AND $2::boolean)) ORDER BY starts_on DESC NULLS LAST, name LIMIT 200`,
        [brandId, company.brandIds === null],
      );
      const { rows: assets } = await client.query<{ id: string; name: string; kind: string; content_type: string; width: number | null; height: number | null }>(
        `SELECT id, name, kind, content_type, width, height FROM content.assets WHERE status = 'active' AND kind IN ('image', 'video') AND (brand_id = $1 OR (brand_id IS NULL AND $2::boolean)) ORDER BY created_at DESC LIMIT 200`,
        [brandId, company.brandIds === null],
      );
      return {
        brands: visible,
        brandId,
        accounts: accountRows.map((row) => ({ id: row.id, network: row.network, handle: row.handle, displayName: row.display_name, language: row.language, state: accountState(row), canPost: this.accounts.mayPost(company, row, posters) })),
        campaigns: campaigns.map((row) => ({ id: row.id, name: row.name, status: row.status, startsOn: row.starts_on, endsOn: row.ends_on })),
        assets: assets.map((row) => ({ id: row.id, name: row.name, kind: row.kind, contentType: row.content_type, width: row.width, height: row.height })),
        networks: NETWORKS,
        rules: NETWORK_RULES,
      };
    });
  }

  // ------------------------------------------------------------ best time

  /** GET /v1/social/best-time?brandId=&networks=x,instagram&after=: per network, the slots and the next times. */
  async bestTime(company: CompanyContext, query: Record<string, unknown>, now = new Date()) {
    if (!isUuid(query.brandId) || !mayUseBrand(company, query.brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const networks = (typeof query.networks === 'string' ? query.networks.split(',') : [...NETWORKS]).filter(isNetwork);
    const after = typeof query.after === 'string' && !Number.isNaN(Date.parse(query.after)) && Date.parse(query.after) > now.getTime() ? new Date(query.after) : now;
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.company(client);
      const pack = this.packs.get(info.country);
      const out = [];
      for (const network of [...new Set(networks)]) {
        const { rows } = await client.query<EngagementRow>(
          `SELECT extract(isodow FROM (t.published_at AT TIME ZONE $3))::int AS weekday, extract(hour FROM (t.published_at AT TIME ZONE $3))::int AS hour, t.engagement, t.reach
             FROM social.post_targets t JOIN social.accounts a ON a.id = t.account_id
            WHERE a.brand_id = $1 AND t.network = $2 AND t.status = 'published' AND t.reach > 0 AND t.engagement IS NOT NULL AND t.published_at > $4`,
          [query.brandId, network, info.time_zone, new Date(now.getTime() - HISTORY_DAYS * 86_400_000)],
        );
        const defaults: DefaultSlot[] = pack.social?.bestTimes[network] ?? [];
        const answer = bestTimes(rows, defaults);
        out.push({ network, ...answer, next: nextSlotTimes(answer.slots, after, info.time_zone, 3) });
      }
      return { timeZone: info.time_zone, country: info.country, historyDays: HISTORY_DAYS, items: out };
    });
  }

  // ------------------------------------------------------------ writing

  private readInput(body: unknown, problems: FieldProblem[]): Omit<PostInput, 'brandId'> & { brandId: unknown } {
    const input = objectWithOnly(body, ['brandId', 'campaignId', 'name', 'text', 'linkUrl', 'otherDomainOk', 'assetIds', 'scheduledAt', 'targets']);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const text = typeof input.text === 'string' ? input.text : input.text === undefined || input.text === null ? '' : (problems.push({ field: 'text', code: 'field_invalid' }), '');
    if (text.length > 63_206) problems.push({ field: 'text', code: 'field_too_long' });
    let linkUrl: string | null = null;
    if (typeof input.linkUrl === 'string' && input.linkUrl.trim()) {
      linkUrl = safeDestination(input.linkUrl);
      if (!linkUrl) problems.push({ field: 'linkUrl', code: 'link_url_unsafe' });
    } else if (input.linkUrl !== undefined && input.linkUrl !== null && input.linkUrl !== '') problems.push({ field: 'linkUrl', code: 'field_invalid' });
    const ids = (value: unknown, field: string): string[] | null => {
      if (value === undefined || value === null) return null;
      if (!Array.isArray(value) || value.length > MAX_ASSETS || !value.every(isUuid)) {
        problems.push({ field, code: 'invalid_choice' });
        return [];
      }
      return [...new Set(value as string[])];
    };
    const assetIds = ids(input.assetIds, 'assetIds') ?? [];
    let scheduledAt: Date | null = null;
    if (typeof input.scheduledAt === 'string' && input.scheduledAt) {
      scheduledAt = new Date(input.scheduledAt);
      if (Number.isNaN(scheduledAt.getTime())) {
        problems.push({ field: 'scheduledAt', code: 'field_invalid' });
        scheduledAt = null;
      }
    } else if (input.scheduledAt !== undefined && input.scheduledAt !== null && input.scheduledAt !== '') problems.push({ field: 'scheduledAt', code: 'field_invalid' });
    const campaignId = input.campaignId === undefined || input.campaignId === null || input.campaignId === '' ? null : isUuid(input.campaignId) ? input.campaignId : (problems.push({ field: 'campaignId', code: 'invalid_choice' }), null);
    const targets: TargetInput[] = [];
    if (!Array.isArray(input.targets) || input.targets.length === 0) problems.push({ field: 'targets', code: 'social_accounts_required' });
    else if (input.targets.length > MAX_TARGETS) problems.push({ field: 'targets', code: 'field_invalid' });
    else
      input.targets.forEach((raw, index) => {
        const target = objectWithOnly(raw, ['accountId', 'text', 'title', 'assetIds']);
        if (!isUuid(target.accountId)) return problems.push({ field: `targets.${index}.accountId`, code: 'invalid_choice' });
        const own = target.text === undefined || target.text === null ? null : typeof target.text === 'string' ? target.text : (problems.push({ field: `targets.${index}.text`, code: 'field_invalid' }), null);
        if (own !== null && own.length > 63_206) problems.push({ field: `targets.${index}.text`, code: 'field_too_long' });
        const title = typeof target.title === 'string' && target.title.trim() ? target.title.trim() : null;
        if (title && title.length > 200) problems.push({ field: `targets.${index}.title`, code: 'field_too_long' });
        if (targets.some((item) => item.accountId === target.accountId)) return problems.push({ field: `targets.${index}.accountId`, code: 'invalid_choice' });
        targets.push({ accountId: target.accountId, text: own, title, assetIds: ids(target.assetIds, `targets.${index}.assetIds`) });
      });
    return { brandId: input.brandId, campaignId, name, text, linkUrl, otherDomainOk: input.otherDomainOk === true, assetIds, scheduledAt, targets };
  }

  /** Checks the brand, campaign, accounts (the person may post to each) and media against the database. */
  private async validate(client: pg.PoolClient, company: CompanyContext, input: PostInput, problems: FieldProblem[]): Promise<Map<string, AccountRow>> {
    if (input.campaignId) {
      const campaign = (await client.query<{ brand_id: string | null }>(`SELECT brand_id FROM campaigns.campaigns WHERE id = $1 AND status <> 'archived'`, [input.campaignId])).rows[0];
      const wrong = !campaign || (campaign.brand_id ? campaign.brand_id !== input.brandId : company.brandIds !== null);
      if (wrong) problems.push({ field: 'campaignId', code: 'invalid_choice' });
    }
    const accounts = await this.accountRows(client, input.targets.map((target) => target.accountId));
    const posters = await this.accounts.postersOf(client, [...accounts.keys()]);
    input.targets.forEach((target, index) => {
      const account = accounts.get(target.accountId);
      if (!account || !mayUseBrand(company, account.brand_id) || account.status === 'disconnected') problems.push({ field: `targets.${index}.accountId`, code: 'invalid_choice' });
      else if (account.brand_id !== input.brandId) problems.push({ field: `targets.${index}.accountId`, code: 'social_accounts_other_brand' });
      else if (!this.accounts.mayPost(company, account, posters)) problems.push({ field: `targets.${index}.accountId`, code: 'social_account_no_access' });
    });
    const all = [...new Set([...input.assetIds, ...input.targets.flatMap((target) => target.assetIds ?? [])])];
    if (all.length) {
      const { rows } = await client.query<{ id: string; brand_id: string | null; status: string; kind: string }>('SELECT id, brand_id, status, kind FROM content.assets WHERE id = ANY($1::uuid[])', [all]);
      const found = new Map(rows.map((row) => [row.id, row]));
      const bad = (id: string) => {
        const asset = found.get(id);
        return !asset || asset.status !== 'active' || asset.kind === 'document' || (asset.brand_id ? asset.brand_id !== input.brandId : company.brandIds !== null);
      };
      if (input.assetIds.some(bad)) problems.push({ field: 'assetIds', code: 'invalid_choice' });
      input.targets.forEach((target, index) => {
        if ((target.assetIds ?? []).some(bad)) problems.push({ field: `targets.${index}.assetIds`, code: 'invalid_choice' });
      });
    }
    return accounts;
  }

  private async brand(client: pg.PoolClient, company: CompanyContext, brandId: unknown): Promise<{ id: string; name: string }> {
    const row = isUuid(brandId) ? (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rows[0] : undefined;
    if (!row || !mayUseBrand(company, row.id)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    return row;
  }

  private async syncUsages(client: pg.PoolClient, company: CompanyContext, postId: string, assetIds: string[]): Promise<void> {
    await client.query(`DELETE FROM content.asset_usages WHERE used_by_type = 'social_post' AND used_by_id = $1 AND NOT (asset_id = ANY($2::uuid[]))`, [postId, assetIds]);
    for (const assetId of assetIds) await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'social_post', $2, 'media', $3) ON CONFLICT DO NOTHING`, [assetId, postId, company.userId]);
  }

  private async writeTargets(client: pg.PoolClient, postId: string, input: PostInput, accounts: Map<string, AccountRow>): Promise<void> {
    const keep = input.targets.map((target) => target.accountId);
    await client.query(`DELETE FROM social.post_targets WHERE post_id = $1 AND NOT (account_id = ANY($2::uuid[])) AND status NOT IN ('published', 'publishing')`, [postId, keep]);
    for (const target of input.targets) {
      await client.query(
        `INSERT INTO social.post_targets (post_id, account_id, network, text, title, asset_ids) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (post_id, account_id) DO UPDATE SET text = EXCLUDED.text, title = EXCLUDED.title, asset_ids = EXCLUDED.asset_ids, status = 'pending', attempts = 0, next_attempt_at = NULL, last_error = NULL
         WHERE social.post_targets.status NOT IN ('published', 'publishing')`,
        [postId, target.accountId, accounts.get(target.accountId)!.network, target.text, target.title, target.assetIds],
      );
    }
  }

  private auditValues(input: PostInput, brandName: string, accounts: Map<string, AccountRow>) {
    return {
      brand: brandName,
      name: input.name,
      campaignId: input.campaignId,
      text: input.text.slice(0, 500),
      linkUrl: input.linkUrl,
      media: input.assetIds.length,
      scheduledAt: input.scheduledAt?.toISOString() ?? null,
      accounts: input.targets.map((target) => `${accounts.get(target.accountId)?.display_name ?? ''} (${accounts.get(target.accountId)?.network ?? ''})`).join(', '),
    };
  }

  /** POST /v1/social/posts: a Draft. */
  async create(company: CompanyContext, body: unknown) {
    const problems: FieldProblem[] = [];
    const raw = this.readInput(body, problems);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, raw.brandId);
      const input: PostInput = { ...raw, brandId: brand.id };
      const accounts = await this.validate(client, company, input, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO social.posts (brand_id, campaign_id, name, base_text, link_url, link_other_domain_ok, asset_ids, scheduled_at, created_by, created_by_name, updated_by, edited_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $9, ARRAY[$9]::uuid[]) RETURNING id`,
        [brand.id, input.campaignId, input.name, input.text, input.linkUrl, input.otherDomainOk, input.assetIds, input.scheduledAt, company.userId, company.userName.slice(0, 200)],
      );
      const postId = rows[0]!.id;
      await this.writeTargets(client, postId, input, accounts);
      await this.syncUsages(client, company, postId, [...new Set([...input.assetIds, ...input.targets.flatMap((target) => target.assetIds ?? [])])]);
      await this.audit.record(client, { action: 'create', record: { type: 'social_post', id: postId, label: input.name }, after: { status: 'draft', ...this.auditValues(input, brand.name, accounts) } });
      return postId;
    });
    return this.get(company, id);
  }

  /** PUT /v1/social/posts/:id: the whole post again. A scheduled (approved) post goes back to Draft. */
  async update(company: CompanyContext, id: string, body: unknown) {
    const problems: FieldProblem[] = [];
    const raw = this.readInput(body, problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'awaiting_approval') throw new ApiError(409, 'social_post_waiting');
      if (!EDITABLE.includes(row.status)) throw new ApiError(409, 'social_post_not_editable');
      if (raw.brandId !== undefined && raw.brandId !== row.brand_id) problems.push({ field: 'brandId', code: 'invalid_choice' });
      const input: PostInput = { ...raw, brandId: row.brand_id };
      // The person must be allowed to post to the accounts it had, too (they are replaced).
      const before = await this.targets(client, [row.id]);
      // A post that is already live on a network is not changed (the live version cannot be, and the
      // others went through the same approval): cancel it and write a new one (M12 system test MF1).
      if (hasLive(before)) throw new ApiError(409, 'social_post_partly_published');
      const oldAccounts = await this.accountRows(client, before.map((target) => target.account_id));
      const oldPosters = await this.accounts.postersOf(client, [...oldAccounts.keys()]);
      if (!can(company, 'sends:send') || [...oldAccounts.values()].some((account) => !this.accounts.mayPost(company, account, oldPosters))) throw new ApiError(403, 'social_account_no_access');
      const accounts = await this.validate(client, company, input, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const status: PostStatus = row.status === 'scheduled' ? 'draft' : row.status;
      await client.query(
        `UPDATE social.posts SET campaign_id = $2, name = $3, base_text = $4, link_url = $5, link_other_domain_ok = $6, asset_ids = $7, scheduled_at = $8, status = $9,
           version = version + 1, updated_by = $10, edited_by = CASE WHEN $10 = ANY(edited_by) THEN edited_by ELSE array_append(edited_by, $10::uuid) END, updated_at = now() WHERE id = $1`,
        [row.id, input.campaignId, input.name, input.text, input.linkUrl, input.otherDomainOk, input.assetIds, input.scheduledAt, status, company.userId],
      );
      await this.writeTargets(client, row.id, input, accounts);
      await this.syncUsages(client, company, row.id, [...new Set([...input.assetIds, ...input.targets.flatMap((target) => target.assetIds ?? [])])]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'social_post', id: row.id, label: input.name },
        before: { status: row.status, name: row.name, text: row.base_text.slice(0, 500), linkUrl: row.link_url, scheduledAt: row.scheduled_at?.toISOString() ?? null },
        after: { status, ...this.auditValues(input, row.brand_name, accounts) },
      });
    });
    return this.get(company, id);
  }

  /** The per-network short links: made (or made again when the link changed) before approval. */
  private async makeLinks(client: pg.PoolClient, company: CompanyContext, row: PostRow, targets: TargetRow[]): Promise<void> {
    if (!row.link_url) {
      await client.query('UPDATE social.post_targets SET link_id = NULL, short_url = NULL WHERE post_id = $1', [row.id]);
      return;
    }
    const sources = await this.links.allowedSources(client);
    const existing = new Map((await client.query<{ id: string; destination: string }>('SELECT id, destination FROM tracking.links WHERE id = ANY($1::uuid[])', [targets.map((target) => target.link_id).filter(Boolean)])).rows.map((link) => [link.id, link.destination]));
    const campaignSlug = row.campaign_name ? slug(row.campaign_name) : '';
    const content = slug(row.name) || `post-${row.id.slice(0, 8)}`;
    for (const [index, target] of targets.entries()) {
      if (target.link_id && existing.get(target.link_id) === row.link_url) continue;
      const source = sources.includes(NETWORK_RULES[target.network].utmSource) ? NETWORK_RULES[target.network].utmSource : 'social';
      const made = await this.links.createWithin(
        client,
        company,
        { id: row.brand_id, name: row.brand_name },
        { name: `${row.name} · ${target.network}`, destination: row.link_url, utm: { source, medium: 'social', campaign: campaignSlug || content, content }, campaignId: row.campaign_id, otherDomainOk: row.link_other_domain_ok },
        `targets.${index}.link.`,
      );
      await client.query('UPDATE social.post_targets SET link_id = $2, short_url = $3 WHERE id = $1', [target.id, made.id, made.shortUrl]);
    }
  }

  /** POST /v1/social/posts/:id/submit { publishNow? }: checked, short links made, sent to the Inbox. */
  async submit(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    const input = objectWithOnly(body ?? {}, ['publishNow']);
    const loaded = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const targets = await this.targets(client, [row.id]);
      const accounts = await this.accountRows(client, targets.map((target) => target.account_id));
      const media = await this.media(client, [...new Set([...row.asset_ids, ...targets.flatMap((target) => target.asset_ids ?? [])])]);
      return { row, targets, accounts, media, info: await this.company(client) };
    });
    const checks = await this.checksOf(company, loaded.row, loaded.targets, loaded.accounts, loaded.media, loaded.info.country);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'draft' && row.status !== 'rejected') throw new ApiError(409, 'social_post_not_draft');
      if (row.updated_at.getTime() !== loaded.row.updated_at.getTime()) throw ApiError.conflict();
      const targets = await this.targets(client, [row.id]);
      const accounts = await this.accountRows(client, targets.map((target) => target.account_id));
      const posters = await this.accounts.postersOf(client, [...accounts.keys()]);
      const problems: FieldProblem[] = [];
      const publishNow = input.publishNow === true;
      if (!publishNow) {
        if (!row.scheduled_at) problems.push({ field: 'scheduledAt', code: 'social_time_required' });
        else if (row.scheduled_at.getTime() <= now.getTime()) problems.push({ field: 'scheduledAt', code: 'social_time_past' });
      }
      targets.forEach((target, index) => {
        const account = accounts.get(target.account_id);
        if (!account || account.status === 'disconnected') problems.push({ field: `targets.${index}.accountId`, code: 'social_account_disconnected' });
        else if (!this.accounts.mayPost(company, account, posters)) problems.push({ field: `targets.${index}.accountId`, code: 'social_account_no_access' });
        for (const check of checks.get(target.id) ?? []) {
          const field = `targets.${index}.${check.source === 'brand' ? 'brand' : 'text'}`;
          if (check.severity === 'block' && !problems.some((problem) => problem.field === field && problem.code === check.code)) problems.push({ field, code: check.code as ErrorCode });
        }
      });
      if (problems.length) throw new ApiError(400, problems.some((problem) => problem.field.endsWith('.text') || problem.field.endsWith('.brand')) ? 'social_post_checks_failed' : 'validation_failed', problems);
      await this.makeLinks(client, company, row, targets);
      const when = publishNow ? now : row.scheduled_at!;
      if (row.inbox_request_id) {
        const sentBack = (await client.query<{ status: string }>('SELECT status FROM inbox.requests WHERE id = $1', [row.inbox_request_id])).rows[0];
        if (sentBack?.status === 'sent_back') await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'user', id: company.userId, name: company.userName });
      }
      const warnings = [...checks.values()].flat().filter((check) => check.severity === 'warn').length;
      const requestId = await this.inbox.raise(client, {
        type: SOCIAL_POST_APPROVAL,
        title: row.name,
        record: { type: 'social_post', id: row.id, label: row.name },
        requestedBy: { type: 'user', id: company.userId, name: company.userName },
        after: {
          name: row.name,
          brand: row.brand_name,
          campaign: row.campaign_name ?? '',
          accounts: targets.map((target) => `${accounts.get(target.account_id)?.display_name ?? ''} (${target.network})`).join(', '),
          when: publishNow ? 'As soon as approved' : when.toISOString(),
          text: row.base_text.slice(0, 1000),
          warnings: String(warnings),
        },
        reasons: [row.version > 1 && row.decided_at ? { code: 'social_change', params: { version: row.version } } : { code: 'social_always' }],
        risk: 'normal',
      });
      await client.query(
        `UPDATE social.posts SET status = 'awaiting_approval', scheduled_at = $2, inbox_request_id = $3, submitted_by = $4, publish_by = $4, submitted_by_name = $5, submitted_at = now(),
           decided_by = NULL, decided_by_name = NULL, decided_at = NULL, decision_reason = NULL, updated_at = now() WHERE id = $1`,
        [row.id, when, requestId, company.userId, company.userName.slice(0, 200)],
      );
      await this.audit.record(client, { action: 'submit', record: { type: 'social_post', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'awaiting_approval', scheduledAt: when.toISOString(), inboxRequestId: requestId } });
    });
    return this.get(company, id);
  }

  /** The Inbox decision, inside its transaction. Approved: Scheduled (published at its time, or at once if that has passed). */
  private async decided(client: pg.PoolClient, request: RequestForType, decider: Decider, status: 'scheduled' | 'rejected' | 'draft'): Promise<void> {
    const { rows } = await client.query<PostRow>(`${POST_SELECT} WHERE p.id = $1 FOR UPDATE OF p`, [request.record.id]);
    const row = rows[0];
    if (!row || row.inbox_request_id !== request.id || row.status !== 'awaiting_approval') return;
    // The second pair of eyes: nobody who changed it since its last approval approves it (M12 system test MF3).
    if (status === 'scheduled' && row.edited_by.includes(decider.userId)) throw new ApiError(403, 'own_request');
    const person = status === 'draft' && !decider.comment ? null : decider;
    await client.query(
      `UPDATE social.posts SET status = $2, decided_by = $3, decided_by_name = $4, decided_at = CASE WHEN $3::uuid IS NULL THEN NULL ELSE now() END, decision_reason = $5,
         edited_by = CASE WHEN $2 = 'scheduled' THEN '{}'::uuid[] ELSE edited_by END, updated_at = now() WHERE id = $1`,
      [row.id, status, status === 'draft' ? null : decider.userId, status === 'draft' ? null : decider.name.slice(0, 200), person?.comment ?? null],
    );
    // Versions already live are never put back to waiting (never posted twice, WD-151).
    if (status === 'scheduled') await client.query(`UPDATE social.post_targets SET status = 'pending', attempts = 0, next_attempt_at = NULL, last_error = NULL WHERE post_id = $1 AND status NOT IN ('published', 'publishing')`, [row.id]);
    await this.audit.record(client, {
      action: status === 'scheduled' ? 'approve' : status === 'rejected' ? 'reject' : 'send_back',
      record: { type: 'social_post', id: row.id, label: row.name },
      before: { status: row.status },
      after: { status, scheduledAt: row.scheduled_at?.toISOString() ?? null, ...(decider.comment ? { comment: decider.comment.slice(0, 500) } : {}) },
    });
  }

  /** POST /v1/social/posts/:id/cancel: a scheduled post is not published; one waiting is taken out of the Inbox. */
  async cancel(company: CompanyContext, id: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'scheduled' && row.status !== 'awaiting_approval') throw new ApiError(409, 'social_post_not_cancellable');
      await this.mustPostAll(client, company, row);
      if (row.status === 'awaiting_approval' && row.inbox_request_id) await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'user', id: company.userId, name: company.userName }, 'Cancelled');
      await client.query(`UPDATE social.posts SET status = 'cancelled', updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
      await client.query(`UPDATE social.post_targets SET status = 'cancelled' WHERE post_id = $1 AND status = 'pending'`, [row.id]);
      await this.audit.record(client, { action: 'cancel', record: { type: 'social_post', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'cancelled' } });
    });
    return this.get(company, id);
  }

  /** POST /v1/social/posts/:id/retry: the networks it failed on are tried again (the approved content, unchanged). */
  async retry(company: CompanyContext, id: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'failed') throw new ApiError(409, 'social_post_not_failed');
      await this.mustPostAll(client, company, row);
      const { rows } = await client.query<{ failure_request_id: string | null }>(`UPDATE social.post_targets SET status = 'pending', attempts = 0, next_attempt_at = NULL, last_error = NULL WHERE post_id = $1 AND status = 'failed' RETURNING failure_request_id`, [row.id]);
      for (const target of rows) if (target.failure_request_id) await this.inbox.withdrawByModule(client, target.failure_request_id, { type: 'user', id: company.userId, name: company.userName }, 'Tried again');
      // Published from now on for the person who pressed Try again (checked again at publish time).
      await client.query(`UPDATE social.posts SET status = 'scheduled', publish_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'social_post', id: row.id, label: row.name }, before: { status: 'failed' }, after: { status: 'scheduled', retry: rows.length } });
    });
    return this.get(company, id);
  }

  /** DELETE /v1/social/posts/:id: a draft, rejected, cancelled or failed post is removed (kept for the audit). */
  async remove(company: CompanyContext, id: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (!['draft', 'rejected', 'cancelled', 'failed'].includes(row.status)) throw new ApiError(409, 'social_post_not_editable');
      // A post with a version live on a network stays in the list and calendar (M12 system test CW4).
      if (hasLive(await this.targets(client, [row.id]))) throw new ApiError(409, 'social_post_partly_published');
      await this.mustPostAll(client, company, row);
      await client.query('UPDATE social.posts SET removed_at = now(), updated_by = $2, updated_at = now() WHERE id = $1', [row.id, company.userId]);
      await client.query(`DELETE FROM content.asset_usages WHERE used_by_type = 'social_post' AND used_by_id = $1`, [row.id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'social_post', id: row.id, label: row.name }, before: { status: row.status, name: row.name, text: row.base_text.slice(0, 500) } });
    });
    return { id, removed: true };
  }

  private async mustPostAll(client: pg.PoolClient, company: CompanyContext, row: PostRow): Promise<void> {
    const targets = await this.targets(client, [row.id]);
    const accounts = await this.accountRows(client, targets.map((target) => target.account_id));
    const posters = await this.accounts.postersOf(client, [...accounts.keys()]);
    if (!can(company, 'sends:send') || [...accounts.values()].some((account) => !this.accounts.mayPost(company, account, posters))) throw new ApiError(403, 'social_account_no_access');
  }
}
