// M12-04: basic listening. A brand listens for up to 10 keywords (its name, a campaign, a product).
// A listening source finds public mentions of them — here the mock listening source on this computer
// (fixtures, no network; WD-147) — about every 15 minutes; each mention is kept once per brand with
// its sentiment (the local classifier, WD-154) and a flag when its words look like instructions to an
// AI. The feed shows them with filters. Two alerts:
//  - a spike (WD-157): in the last 24 hours a keyword has at least 10 mentions and twice its usual
//    day (the average of the 7 days before), or at least 5 negative mentions and twice its usual
//    negative day → one Inbox notice per keyword, kind and company day (social.listening-spike);
//  - the weekly summary (WD-158): every Monday from 09:00 company time, per brand with keywords, the
//    week before (Monday–Sunday): mentions, sentiment, change against the week before, top keywords,
//    networks, spikes → kept, and an Inbox notice (social.listening-summary).
// channels:view reads; campaigns:edit adds and removes keywords (Agency: their brands only); the
// mock "Simulate a spike" is integrations:manage on this computer only. Every change is audited.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AGENTS } from '../ai/agents.js';
import { looksLikeInstructions } from '../ai/injection.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import { classifySentiment, cleanKeyword, isSpike, languageOf, MAX_KEYWORDS_PER_BRAND, SENTIMENTS, SPIKE, summaryWeek } from './social-inbox-rules.js';
import { type MockMention, mockMentions, mockSpike } from './social-mock-feed.js';
import { mockKey } from './social-mock-ids.js';
import { mocksAllowed } from '../../mocks.js';

export const LISTENING_SPIKE = 'social.listening-spike';
export const LISTENING_SUMMARY = 'social.listening-summary';
const DAY = 86_400_000;
const BACKFILL_DAYS = 7;
const NOBODY = '00000000-0000-0000-0000-000000000000';

type KeywordRow = { id: string; brand_id: string; brand_name: string; brand_language: string; keyword: string; keyword_norm: string; active: boolean; last_polled_at: Date | null; created_by_name: string; created_at: Date; sample: boolean };
const KEYWORD_SELECT = `SELECT k.*, b.name AS brand_name, b.default_language AS brand_language FROM social.listening_keywords k JOIN tenant.brands b ON b.id = k.brand_id`;

type Lang = 'en' | 'ar' | 'hi';

@Injectable()
export class SocialListeningService implements OnModuleInit {
  private readonly key: Buffer;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.key = mockKey(config.integrationsKey);
  }

  onModuleInit(): void {
    this.inbox.registerType(LISTENING_SPIKE, {
      permission: 'sends:send',
      notice: true,
      describe: {
        name: { en: 'Social listening alert', ar: 'تنبيه الرصد الاجتماعي', hi: 'सोशल लिसनिंग अलर्ट' },
        fields: {
          brand: { en: 'Brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
          keyword: { en: 'Keyword', ar: 'الكلمة المفتاحية', hi: 'कीवर्ड' },
          count: { en: 'Last 24 hours', ar: 'آخر 24 ساعة', hi: 'पिछले 24 घंटे' },
          usual: { en: 'Usual day', ar: 'اليوم المعتاد', hi: 'सामान्य दिन' },
        },
        reasons: {
          social_spike_mentions: {
            en: '"{keyword}" ({brand}) was mentioned {count} times in the last 24 hours, against about {usual} on a usual day. Open Social › Listening to see what people say.',
            ar: 'ذُكرت "{keyword}" ({brand}) {count} مرة في آخر 24 ساعة، مقابل نحو {usual} في اليوم المعتاد. افتح وسائل التواصل › الرصد لترى ما يقوله الناس.',
            hi: '"{keyword}" ({brand}) का पिछले 24 घंटों में {count} बार ज़िक्र हुआ, जबकि सामान्य दिन में लगभग {usual} बार होता है। लोग क्या कह रहे हैं, यह देखने के लिए सोशल › लिसनिंग खोलें।',
          },
          social_spike_negative: {
            en: '"{keyword}" ({brand}) had {count} negative mentions in the last 24 hours, against about {usual} on a usual day. Check the mentions and answer where needed.',
            ar: 'تلقّت "{keyword}" ({brand}) {count} إشارة سلبية في آخر 24 ساعة، مقابل نحو {usual} في اليوم المعتاد. راجع الإشارات وأجب حيث يلزم.',
            hi: '"{keyword}" ({brand}) के पिछले 24 घंटों में {count} नकारात्मक ज़िक्र हुए, जबकि सामान्य दिन में लगभग {usual} होते हैं। ज़िक्र देखें और ज़रूरत हो तो जवाब दें।',
          },
        },
      },
    });
    this.inbox.registerType(LISTENING_SUMMARY, {
      permission: 'sends:send',
      notice: true,
      describe: {
        name: { en: 'Social listening: weekly summary', ar: 'الرصد الاجتماعي: الملخص الأسبوعي', hi: 'सोशल लिसनिंग: साप्ताहिक सारांश' },
        fields: {
          brand: { en: 'Brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
          week: { en: 'Week', ar: 'الأسبوع', hi: 'सप्ताह' },
          mentions: { en: 'Mentions', ar: 'الإشارات', hi: 'ज़िक्र' },
          positive: { en: 'Positive', ar: 'إيجابية', hi: 'सकारात्मक' },
          negative: { en: 'Negative', ar: 'سلبية', hi: 'नकारात्मक' },
          change: { en: 'Against the week before', ar: 'مقارنة بالأسبوع السابق', hi: 'पिछले सप्ताह की तुलना में' },
          top: { en: 'Top keyword', ar: 'أكثر كلمة مفتاحية', hi: 'सबसे ज़्यादा कीवर्ड' },
        },
        reasons: {
          social_weekly_summary: {
            en: '{brand}, week of {week}: {mentions} mentions ({positive} positive, {negative} negative), {change} against the week before. Most mentioned: "{top}". See Social › Listening.',
            ar: '{brand}، أسبوع {week}: {mentions} إشارة ({positive} إيجابية، {negative} سلبية)، {change} مقارنة بالأسبوع السابق. الأكثر ذكرًا: "{top}". راجع وسائل التواصل › الرصد.',
            hi: '{brand}, {week} का सप्ताह: {mentions} ज़िक्र ({positive} सकारात्मक, {negative} नकारात्मक), पिछले सप्ताह की तुलना में {change}। सबसे ज़्यादा: "{top}"। सोशल › लिसनिंग देखें।',
          },
        },
      },
    });
  }

  private languagesOf(brandLanguage: string, country: string): Lang[] {
    if (brandLanguage === 'ar') return ['ar', 'ar', 'en'];
    if (brandLanguage === 'hi') return ['hi', 'hi', 'en'];
    return country === 'AE' ? ['en', 'en', 'ar'] : ['en', 'en', 'hi'];
  }

  private async keywordRow(client: pg.PoolClient, company: CompanyContext, id: string): Promise<KeywordRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<KeywordRow>(`${KEYWORD_SELECT} WHERE k.id = $1 AND k.removed_at IS NULL`, [id])).rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  // ------------------------------------------------------------ reading

  /** GET /v1/social/listening — the keywords per brand with their figures, recent alerts and the last summaries. */
  async overview(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows.filter((brand) => mayUseBrand(company, brand.id));
      const keywords = (await client.query<KeywordRow & { week: number; negative: number; day: number }>(
        `${KEYWORD_SELECT.replace('SELECT k.*,', `SELECT k.*,
           (SELECT count(*)::int FROM social.mentions m WHERE m.keyword_id = k.id AND m.published_at > $1::timestamptz - interval '7 days') AS week,
           (SELECT count(*)::int FROM social.mentions m WHERE m.keyword_id = k.id AND m.sentiment = 'negative' AND m.published_at > $1::timestamptz - interval '7 days') AS negative,
           (SELECT count(*)::int FROM social.mentions m WHERE m.keyword_id = k.id AND m.published_at > $1::timestamptz - interval '24 hours') AS day,`)}
          WHERE k.removed_at IS NULL ORDER BY b.name, k.created_at`,
        [now],
      )).rows.filter((row) => mayUseBrand(company, row.brand_id));
      const alerts = (await client.query<{ id: string; brand_id: string; brand_name: string; keyword: string; kind: string; day: string; count: number; baseline: string; created_at: Date }>(
        `SELECT a.id, a.brand_id, b.name AS brand_name, k.keyword, a.kind, a.day::text, a.count, a.baseline::text, a.created_at FROM social.listening_alerts a
           JOIN tenant.brands b ON b.id = a.brand_id JOIN social.listening_keywords k ON k.id = a.keyword_id ORDER BY a.created_at DESC LIMIT 20`,
      )).rows.filter((row) => mayUseBrand(company, row.brand_id));
      const summaries = (await client.query<{ id: string; brand_id: string; brand_name: string; week_start: string; week_end: string; figures: Record<string, unknown>; created_at: Date }>(
        `SELECT DISTINCT ON (s.brand_id) s.id, s.brand_id, b.name AS brand_name, s.week_start::text, s.week_end::text, s.figures, s.created_at FROM social.listening_summaries s
           JOIN tenant.brands b ON b.id = s.brand_id ORDER BY s.brand_id, s.week_start DESC`,
      )).rows.filter((row) => mayUseBrand(company, row.brand_id));
      return {
        brands,
        keywords: keywords.map((row) => ({ id: row.id, brand: { id: row.brand_id, name: row.brand_name }, keyword: row.keyword, active: row.active, lastPolledAt: row.last_polled_at?.toISOString() ?? null, createdBy: row.created_by_name, createdAt: row.created_at.toISOString(), week: row.week, negative: row.negative, day: row.day })),
        alerts: alerts.map((row) => ({ id: row.id, brand: { id: row.brand_id, name: row.brand_name }, keyword: row.keyword, kind: row.kind, day: row.day, count: row.count, baseline: row.baseline, createdAt: row.created_at.toISOString() })),
        summaries: summaries.map((row) => ({ id: row.id, brand: { id: row.brand_id, name: row.brand_name }, weekStart: row.week_start, weekEnd: row.week_end, figures: row.figures, createdAt: row.created_at.toISOString() })),
        rule: { minMentions: SPIKE.minMentions, minNegative: SPIKE.minNegative, factor: SPIKE.factor, baselineDays: SPIKE.baselineDays },
        maxKeywords: MAX_KEYWORDS_PER_BRAND,
        // The listening source is a test mock: no keywords in production until a real one exists (MF4).
        canEdit: can(company, 'campaigns:edit') && mocksAllowed(this.config),
        canSimulate: mocksAllowed(this.config) && can(company, 'integrations:manage'),
      };
    });
  }

  /** GET /v1/social/listening/mentions — the feed (newest first, 100): brandId, keywordId, sentiment, network. */
  async mentions(company: CompanyContext, query: Record<string, unknown>) {
    const where: string[] = ['($1::uuid[] IS NULL OR m.brand_id = ANY($1::uuid[]))'];
    const params: unknown[] = [company.brandIds];
    const add = (sql: (n: number) => string, value: unknown) => {
      params.push(value);
      where.push(sql(params.length));
    };
    if (isUuid(query.brandId)) add((n) => `m.brand_id = $${n}`, query.brandId);
    if (isUuid(query.keywordId)) add((n) => `m.keyword_id = $${n}`, query.keywordId);
    if ((SENTIMENTS as readonly unknown[]).includes(query.sentiment)) add((n) => `m.sentiment = $${n}`, query.sentiment);
    if (typeof query.network === 'string' && ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok', 'web'].includes(query.network)) add((n) => `m.network = $${n}`, query.network);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; brand_id: string; brand_name: string; keyword_id: string; keyword: string; network: string; author_handle: string; author_name: string; text: string; url: string | null; language: string; sentiment: string; sentiment_score: number; instruction_like: boolean; published_at: Date }>(
        `SELECT m.id, m.brand_id, b.name AS brand_name, m.keyword_id, k.keyword, m.network, m.author_handle, m.author_name, m.text, m.url, m.language, m.sentiment, m.sentiment_score, m.instruction_like, m.published_at
           FROM social.mentions m JOIN tenant.brands b ON b.id = m.brand_id JOIN social.listening_keywords k ON k.id = m.keyword_id
          WHERE ${where.join(' AND ')} ORDER BY m.published_at DESC LIMIT 100`,
        params,
      );
      const counts = (await client.query<{ sentiment: string; n: number }>(
        `SELECT m.sentiment, count(*)::int AS n FROM social.mentions m WHERE ${where.join(' AND ')} AND m.published_at > now() - interval '7 days' GROUP BY m.sentiment`,
        params,
      )).rows;
      return {
        items: rows.map((row) => ({ id: row.id, brand: { id: row.brand_id, name: row.brand_name }, keyword: { id: row.keyword_id, text: row.keyword }, network: row.network, author: { handle: row.author_handle, name: row.author_name }, text: row.text, url: row.url, language: row.language, sentiment: row.sentiment, sentimentScore: row.sentiment_score, instructionLike: row.instruction_like, publishedAt: row.published_at.toISOString() })),
        week: Object.fromEntries(SENTIMENTS.map((sentiment) => [sentiment, counts.find((row) => row.sentiment === sentiment)?.n ?? 0])),
      };
    });
  }

  // ------------------------------------------------------------ keywords

  /** POST /v1/social/listening/keywords { brandId, keyword } — at most 10 per brand; the last 7 days are read at once. */
  async addKeyword(company: CompanyContext, body: unknown, now = new Date()) {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    // Only the test listening source exists (made-up .mock.example mentions): never in production (WD-160).
    if (!mocksAllowed(this.config)) throw new ApiError(409, 'social_live_not_built');
    const input = objectWithOnly(body, ['brandId', 'keyword']);
    if (!isUuid(input.brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_required' }]);
    const clean = cleanKeyword(input.keyword);
    if (!clean) throw new ApiError(400, 'social_keyword_invalid', [{ field: 'keyword', code: 'social_keyword_invalid' }]);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active' FOR UPDATE`, [input.brandId])).rows[0];
      if (!brand || !mayUseBrand(company, brand.id)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const existing = (await client.query<{ keyword_norm: string }>('SELECT keyword_norm FROM social.listening_keywords WHERE brand_id = $1 AND removed_at IS NULL', [brand.id])).rows;
      if (existing.some((row) => row.keyword_norm === clean.norm)) throw new ApiError(409, 'social_keyword_exists');
      if (existing.length >= MAX_KEYWORDS_PER_BRAND) throw new ApiError(409, 'social_keyword_limit');
      const { rows } = await client.query<{ id: string }>(
        'INSERT INTO social.listening_keywords (brand_id, keyword, keyword_norm, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [brand.id, clean.keyword, clean.norm, company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'social_keyword', id: rows[0]!.id, label: `${clean.keyword} · ${brand.name}` }, after: { keyword: clean.keyword, brand: brand.name } });
      return rows[0]!.id;
    });
    await this.poll(company.tenantId, { now, only: [id] });
    return this.overview(company, now);
  }

  /** DELETE /v1/social/listening/keywords/:id — stops listening; the mentions found stay in the feed. */
  async removeKeyword(company: CompanyContext, id: string) {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.keywordRow(client, company, id);
      await client.query('UPDATE social.listening_keywords SET removed_at = now(), active = false WHERE id = $1', [row.id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'social_keyword', id: row.id, label: `${row.keyword} · ${row.brand_name}` }, before: { keyword: row.keyword } });
    });
    return this.overview(company);
  }

  // ------------------------------------------------------------ the listening source

  private async store(client: pg.PoolClient, keyword: KeywordRow, mention: MockMention): Promise<boolean> {
    const sentiment = classifySentiment(mention.text);
    const { rowCount } = await client.query(
      `INSERT INTO social.mentions (brand_id, keyword_id, network, source_id, author_handle, author_name, text, url, language, sentiment, sentiment_score, instruction_like, published_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (tenant_id, brand_id, source_id) DO NOTHING`,
      [keyword.brand_id, keyword.id, mention.network, mention.sourceId, mention.authorHandle, mention.authorName, mention.text.slice(0, 1000), mention.url, languageOf(mention.text), sentiment.sentiment, sentiment.score, looksLikeInstructions(mention.text), mention.publishedAt],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * One company's listening: each active keyword asks the source for what is new since it last
   * asked (the first time: the last 7 days); then the spike check and the weekly summary.
   */
  async poll(tenantId: string, options: { now?: Date; only?: string[] } = {}): Promise<{ found: number; alerts: number; summaries: number }> {
    const now = options.now ?? new Date();
    // The mock source invents mentions: it is never asked in production, so nothing is stored,
    // no spike is raised and no summary is sent from made-up data (M12 system test MF4).
    if (!mocksAllowed(this.config)) return { found: 0, alerts: 0, summaries: 0 };
    const found = await this.database.inTenant(tenantId, async (client) => {
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]?.country ?? 'IN';
      const keywords = (await client.query<KeywordRow>(`${KEYWORD_SELECT} WHERE k.removed_at IS NULL AND k.active AND ($1::uuid[] IS NULL OR k.id = ANY($1)) FOR UPDATE OF k SKIP LOCKED`, [options.only ?? null])).rows;
      let stored = 0;
      for (const keyword of keywords) {
        const from = keyword.last_polled_at ?? new Date(now.getTime() - BACKFILL_DAYS * DAY);
        if (from.getTime() >= now.getTime()) continue;
        for (const mention of mockMentions(this.key, keyword.keyword, this.languagesOf(keyword.brand_language, country), from, now)) if (await this.store(client, keyword, mention)) stored += 1;
        await client.query('UPDATE social.listening_keywords SET last_polled_at = $2 WHERE id = $1', [keyword.id, now]);
      }
      return stored;
    });
    const alerts = await this.checkSpikes(tenantId, now);
    const summaries = await this.weekly(tenantId, now);
    return { found, alerts, summaries };
  }

  /** POST /v1/social/listening/keywords/:id/simulate-spike — this computer only: a burst of mostly negative mentions, then the spike check. */
  async simulateSpike(company: CompanyContext, id: string, now = new Date()) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    if (!can(company, 'integrations:manage')) throw ApiError.forbidden();
    const stored = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.keywordRow(client, company, id);
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      let count = 0;
      for (const mention of mockSpike(row.keyword, this.languagesOf(row.brand_language, country), now)) if (await this.store(client, row, mention)) count += 1;
      await this.audit.record(client, { action: 'test', record: { type: 'social_keyword', id: row.id, label: `${row.keyword} · ${row.brand_name}` }, after: { simulatedMentions: count } });
      return count;
    });
    const alerts = await this.checkSpikes(company.tenantId, now, [id]);
    return { stored, alerts, overview: await this.overview(company, now) };
  }

  private async localDay(client: pg.PoolClient, at: Date): Promise<{ date: string; hour: number }> {
    const row = (await client.query<{ day: string; hour: number }>(`SELECT ($1::timestamptz AT TIME ZONE time_zone)::date::text AS day, extract(hour FROM $1::timestamptz AT TIME ZONE time_zone)::int AS hour FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`, [at])).rows[0];
    return { date: row?.day ?? at.toISOString().slice(0, 10), hour: row?.hour ?? at.getUTCHours() };
  }

  private async firstOwner(client: pg.PoolClient): Promise<{ id: string; name: string }> {
    const row = (await client.query<{ id: string; name: string }>(`SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.role = 'owner' ORDER BY m.created_at LIMIT 1`)).rows[0];
    return row ?? { id: NOBODY, name: AGENTS.social.name };
  }

  /** The spike rule for every active keyword (WD-157); one alert per keyword, kind and company day. Returns how many were raised. */
  async checkSpikes(tenantId: string, now = new Date(), only: string[] | null = null): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const rows = (await client.query<{ id: string; brand_id: string; brand_name: string; keyword: string; last24: number; prev: number; neg24: number; negprev: number }>(
        `SELECT k.id, k.brand_id, b.name AS brand_name, k.keyword,
                count(*) FILTER (WHERE m.published_at > $1::timestamptz - interval '24 hours' AND m.published_at <= $1)::int AS last24,
                count(*) FILTER (WHERE m.published_at > $1::timestamptz - interval '8 days' AND m.published_at <= $1::timestamptz - interval '24 hours')::int AS prev,
                count(*) FILTER (WHERE m.sentiment = 'negative' AND m.published_at > $1::timestamptz - interval '24 hours' AND m.published_at <= $1)::int AS neg24,
                count(*) FILTER (WHERE m.sentiment = 'negative' AND m.published_at > $1::timestamptz - interval '8 days' AND m.published_at <= $1::timestamptz - interval '24 hours')::int AS negprev
           FROM social.listening_keywords k JOIN tenant.brands b ON b.id = k.brand_id LEFT JOIN social.mentions m ON m.keyword_id = k.id
          WHERE k.removed_at IS NULL AND k.active AND ($2::uuid[] IS NULL OR k.id = ANY($2))
          GROUP BY k.id, b.name`,
        [now, only],
      )).rows;
      if (!rows.length) return 0;
      const { date } = await this.localDay(client, now);
      let raised = 0;
      for (const row of rows) {
        for (const kind of ['mentions', 'negative'] as const) {
          const check = isSpike(kind === 'mentions' ? { last24h: row.last24, previous7d: row.prev } : { last24h: row.neg24, previous7d: row.negprev }, kind);
          if (!check.spike) continue;
          const count = kind === 'mentions' ? row.last24 : row.neg24;
          const inserted = await client.query<{ id: string }>(
            'INSERT INTO social.listening_alerts (brand_id, keyword_id, kind, day, count, baseline) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (keyword_id, kind, day) DO NOTHING RETURNING id',
            [row.brand_id, row.id, kind, date, count, check.baseline],
          );
          if (!inserted.rows[0]) continue;
          const usual = String(Math.round(check.baseline * 10) / 10);
          const owner = await this.firstOwner(client);
          const requestId = await this.inbox.raise(client, {
            type: LISTENING_SPIKE,
            title: `${row.keyword} (${row.brand_name}): ${kind === 'negative' ? 'negative mentions' : 'mentions'} spike`.slice(0, 200),
            record: { type: 'social_keyword', id: row.id, label: `${row.keyword} · ${row.brand_name}` },
            requestedBy: { type: 'agent', agentName: AGENTS.social.name, onBehalfOf: owner },
            after: { brand: row.brand_name, keyword: row.keyword, count: String(count), usual },
            reasons: [{ code: kind === 'negative' ? 'social_spike_negative' : 'social_spike_mentions', params: { keyword: row.keyword.slice(0, 60), brand: row.brand_name.slice(0, 120), count, usual } }],
            risk: kind === 'negative' ? 'normal' : 'low',
          });
          await client.query('UPDATE social.listening_alerts SET inbox_request_id = $2 WHERE id = $1', [inserted.rows[0].id, requestId]);
          await this.audit.record(client, { action: 'create', record: { type: 'social_listening', id: inserted.rows[0].id, label: `${row.keyword} · ${row.brand_name}` }, after: { alert: kind, count, usual, day: date }, actor: SYSTEM });
          raised += 1;
        }
      }
      return raised;
    });
  }

  /**
   * The weekly summary (WD-158): from Monday 09:00 company time, once per brand that listens, for
   * the Monday–Sunday week before. Returns how many were made.
   */
  async weekly(tenantId: string, now = new Date()): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const { date, hour } = await this.localDay(client, now);
      const week = summaryWeek(date, hour);
      if (!week.due) return 0;
      const brands = (await client.query<{ id: string; name: string }>(
        `SELECT DISTINCT b.id, b.name FROM social.listening_keywords k JOIN tenant.brands b ON b.id = k.brand_id
          WHERE k.created_at::date <= $2::date + 1 AND (k.removed_at IS NULL OR k.removed_at::date >= $1::date)
            AND NOT EXISTS (SELECT 1 FROM social.listening_summaries s WHERE s.brand_id = b.id AND s.week_start = $1::date)`,
        [week.weekStart, week.weekEnd],
      )).rows;
      let made = 0;
      for (const brand of brands) {
        const figures = await this.figures(client, brand.id, week.weekStart, week.weekEnd);
        const inserted = await client.query<{ id: string }>(
          'INSERT INTO social.listening_summaries (brand_id, week_start, week_end, figures) VALUES ($1, $2, $3, $4) ON CONFLICT (brand_id, week_start) DO NOTHING RETURNING id',
          [brand.id, week.weekStart, week.weekEnd, JSON.stringify(figures)],
        );
        if (!inserted.rows[0]) continue;
        const owner = await this.firstOwner(client);
        const change = figures.changePercent === null ? '–' : `${figures.changePercent > 0 ? '+' : ''}${figures.changePercent}%`;
        const top = figures.keywords[0]?.keyword ?? '–';
        const requestId = await this.inbox.raise(client, {
          type: LISTENING_SUMMARY,
          title: `${brand.name}: listening summary, week of ${week.weekStart}`.slice(0, 200),
          record: { type: 'social_listening', id: inserted.rows[0].id, label: `${brand.name} · ${week.weekStart}` },
          requestedBy: { type: 'agent', agentName: AGENTS.social.name, onBehalfOf: owner },
          after: { brand: brand.name, week: `${week.weekStart} – ${week.weekEnd}`, mentions: String(figures.total), positive: String(figures.sentiment.positive), negative: String(figures.sentiment.negative), change, top },
          reasons: [{ code: 'social_weekly_summary', params: { brand: brand.name.slice(0, 120), week: week.weekStart, mentions: figures.total, positive: figures.sentiment.positive, negative: figures.sentiment.negative, change, top: top.slice(0, 60) } }],
          risk: 'low',
        });
        await client.query('UPDATE social.listening_summaries SET inbox_request_id = $2 WHERE id = $1', [inserted.rows[0].id, requestId]);
        await this.audit.record(client, { action: 'create', record: { type: 'social_listening', id: inserted.rows[0].id, label: `${brand.name} · ${week.weekStart}` }, after: { summary: week.weekStart, mentions: figures.total }, actor: SYSTEM });
        made += 1;
      }
      return made;
    });
  }

  /** A brand's figures for the local days weekStart..weekEnd (company time zone). */
  async figures(client: pg.PoolClient, brandId: string, weekStart: string, weekEnd: string) {
    const range = `(m.published_at AT TIME ZONE c.time_zone)::date`;
    const base = `FROM social.mentions m JOIN social.listening_keywords k ON k.id = m.keyword_id CROSS JOIN tenant.companies c WHERE c.id = current_setting('app.tenant_id')::uuid AND m.brand_id = $1`;
    const sentiment = (await client.query<{ sentiment: string; n: number }>(`SELECT m.sentiment, count(*)::int AS n ${base} AND ${range} BETWEEN $2::date AND $3::date GROUP BY m.sentiment`, [brandId, weekStart, weekEnd])).rows;
    const keywords = (await client.query<{ keyword: string; n: number; negative: number }>(`SELECT k.keyword, count(*)::int AS n, count(*) FILTER (WHERE m.sentiment = 'negative')::int AS negative ${base} AND ${range} BETWEEN $2::date AND $3::date GROUP BY k.keyword ORDER BY n DESC, k.keyword LIMIT 10`, [brandId, weekStart, weekEnd])).rows;
    const networks = (await client.query<{ network: string; n: number }>(`SELECT m.network, count(*)::int AS n ${base} AND ${range} BETWEEN $2::date AND $3::date GROUP BY m.network ORDER BY n DESC`, [brandId, weekStart, weekEnd])).rows;
    const previous = (await client.query<{ n: number }>(`SELECT count(*)::int AS n ${base} AND ${range} BETWEEN $2::date - 7 AND $3::date - 7`, [brandId, weekStart, weekEnd])).rows[0]?.n ?? 0;
    const spikes = (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM social.listening_alerts WHERE brand_id = $1 AND day BETWEEN $2::date AND $3::date', [brandId, weekStart, weekEnd])).rows[0]?.n ?? 0;
    const of = (name: string) => sentiment.find((row) => row.sentiment === name)?.n ?? 0;
    const total = of('positive') + of('neutral') + of('negative');
    return {
      total,
      previous,
      changePercent: previous > 0 ? Math.round(((total - previous) / previous) * 100) : null,
      sentiment: { positive: of('positive'), neutral: of('neutral'), negative: of('negative') },
      keywords: keywords.map((row) => ({ keyword: row.keyword, mentions: row.n, negative: row.negative })),
      networks: networks.map((row) => ({ network: row.network, mentions: row.n })),
      spikes,
    };
  }
}
