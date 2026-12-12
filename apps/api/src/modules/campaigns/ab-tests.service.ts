import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { localTime } from '../country-packs/local-time.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import type { Requester } from '../inbox/inbox-types.js';
import { ContentApprovalService } from '../content/content-approval.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import { abDigest } from './ab-digest.js';
import { type AbResultsSource, MockResultsSource, readHandResults, successesOf, type VariantResult } from './ab-results.js';
import type { AbRealDelivery, MeasuredResult } from './ab-delivery.js';
import {
  AB_EDITABLE,
  AB_FIELDS,
  type AbChannel,
  type AbDefinition,
  type AbDelivery,
  type AbFallback,
  type AbInput,
  type AbMetric,
  type AbStatus,
  type AbVariable,
  definitionProblems,
  groupSizes,
  labelled,
  readAbInput,
  sendMoments,
  type Variant,
} from './ab-rules.js';
import { ratePercent, verdict, type Verdict } from './ab-stats.js';
import { assess, type Method } from '../experiments/stats-rules.js';
import { factorsOf } from '../experiments/test-rules.js';
import { CAMPAIGN_CHANNEL, dateOf, shiftLocal } from './activity-rules.js';
import { type Audience, CampaignsService } from './campaigns.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';

export const AB_DECISION = 'campaign.ab-decision';

type Row = {
  id: string;
  campaign_id: string;
  activity_id: string | null;
  activity_name: string | null;
  activity_type: string | null;
  name: string;
  variable: AbVariable;
  channel: AbChannel;
  metric: AbMetric;
  test_percent: string;
  wait_hours: number;
  fallback: AbFallback;
  variants: Variant[];
  starts_at: string;
  last_send_at: string;
  decide_at: string;
  starts_utc: Date;
  decide_utc: Date;
  status: AbStatus;
  delivery: AbDelivery;
  method: Method;
  bandit: boolean;
  planned_per_variant: number | null;
  seq_p: number | null;
  guardrail: string | null;
  audience: number | null;
  results: VariantResult[] | null;
  results_source: 'mock' | 'hand' | 'measured' | null;
  results_at: Date | null;
  winner: string | null;
  winner_reason: string | null;
  winner_p: string | null;
  decided_at: Date | null;
  decided_by_name: string | null;
  rest_send_at: string | null;
  rest_count: number | null;
  inbox_request_id: string | null;
  decision_waiting_since: Date | null;
  sample: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

const COLUMNS = (tz: string) => `t.id, t.campaign_id, t.activity_id, a.name AS activity_name, a.type AS activity_type, t.name, t.variable, t.channel, t.metric, t.test_percent::text,
  t.wait_hours, t.fallback, t.variants, t.delivery, t.method, t.bandit, t.planned_per_variant, t.seq_p::float8 AS seq_p, t.guardrail, to_char(t.starts_at AT TIME ZONE ${tz}, 'YYYY-MM-DD"T"HH24:MI') AS starts_at,
  to_char(t.last_send_at AT TIME ZONE ${tz}, 'YYYY-MM-DD"T"HH24:MI') AS last_send_at, to_char(t.decide_at AT TIME ZONE ${tz}, 'YYYY-MM-DD"T"HH24:MI') AS decide_at,
  t.starts_at AS starts_utc, t.decide_at AS decide_utc, t.status, t.audience, t.results, t.results_source, t.results_at, t.winner, t.winner_reason, t.winner_p::text,
  t.decided_at, t.decided_by_name, to_char(t.rest_send_at AT TIME ZONE ${tz}, 'YYYY-MM-DD"T"HH24:MI') AS rest_send_at, t.rest_count, t.inbox_request_id, t.decision_waiting_since, t.sample,
  t.created_by, t.created_by_name, t.created_at, t.updated_at`;
const FROM = 'campaigns.ab_tests t LEFT JOIN campaigns.activities a ON a.id = t.activity_id';

type Info = { timeZone: string; country: string; numberFormat: string; today: string };
type Campaign = Awaited<ReturnType<CampaignsService['forAbTests']>>;
type Prepared = { definition: AbDefinition; variants: Variant[]; startsUtc: Date; lastUtc: Date; decideUtc: Date; warnings: { label: string; code: string; term: string }[] };

const NOBODY = '00000000-0000-0000-0000-000000000000';
const MESSAGING = ['email', 'whatsapp', 'sms', 'push'];

/** The variant's text the checks read: subject (or title), the message, the offer. */
const variantText = (v: Variant) => [v.subject, v.content, v.offer].filter(Boolean).join('\n');
/** The checks' language for a text: Arabic or Devanagari letters, else English. */
const languageOf = (text: string): Language => (/[؀-ۿ]/.test(text) ? 'ar' : /[ऀ-ॿ]/.test(text) ? 'hi' : 'en');

/**
 * M04-05: A/B tests of a campaign. One variable per test (subject, content, send time or offer),
 * 2–4 variants, a test group split between them, a winner metric (open, click, order) and a wait.
 * Each variant passes the content checks (AI-6) and its send time the country pack's promotional
 * window; a change after approval follows the wave-1 re-approval rules (content is material).
 * A scheduler in the API process starts tests and, after the wait, picks the winner by the maths
 * (or the fallback) and RECORDS the send to the rest — nothing is sent before M06/M07.
 */
@Injectable()
export class AbTestsService implements OnModuleInit {
  private readonly logger = new Logger('AbTests');
  /** Where results come from until the real channels (M06/M07) replace it. */
  private source: AbResultsSource = new MockResultsSource();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(BrandVoiceService) private readonly brandVoice: BrandVoiceService,
    @Inject(InboxService) private readonly inbox: InboxService,
    // M05-04: only approved content can be scheduled (company setting).
    @Inject(ContentApprovalService) private readonly contentApproval: ContentApprovalService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(AB_DECISION, {
      permission: 'campaigns:approve',
      notice: true,
      describe: {
        name: { en: 'A/B test: pick the winner', ar: 'اختبار A/B: اختر الفائز', hi: 'A/B टेस्ट: विजेता चुनें' },
        fields: {
          campaign: { en: 'Campaign', ar: 'الحملة', hi: 'कैंपेन' },
          test: { en: 'Test', ar: 'الاختبار', hi: 'टेस्ट' },
          metric: { en: 'Winner metric', ar: 'مقياس الفوز', hi: 'विजेता का पैमाना' },
          results: { en: 'Results so far (mock)', ar: 'النتائج حتى الآن (تجريبية)', hi: 'अब तक के नतीजे (मॉक)' },
          next: { en: 'What to do', ar: 'ما المطلوب', hi: 'क्या करना है' },
        },
        reasons: {
          ab_too_early: {
            en: 'Too early to tell after the wait: about {needMore} more people per variant would be needed.',
            ar: 'من المبكر الحكم بعد فترة الانتظار: نحتاج إلى نحو {needMore} شخصًا إضافيًا لكل نسخة.',
            hi: 'इंतज़ार के बाद भी कहना जल्दी है: हर वेरिएंट को लगभग {needMore} और लोग चाहिए।',
          },
          ab_guardrail: {
            en: 'A check failed, so no winner was picked automatically: {guardrail}. Look at the test before sending anything to the rest.',
            ar: 'فشل أحد الفحوصات، لذا لم يُختر فائز تلقائيًا: {guardrail}. راجع الاختبار قبل إرسال أي شيء إلى البقية.',
            hi: 'एक जाँच फ़ेल हुई, इसलिए कोई विजेता अपने-आप नहीं चुना गया: {guardrail}। बाक़ी लोगों को कुछ भेजने से पहले टेस्ट देखें।',
          },
          ab_level: {
            en: 'The variants are level after the wait: no winner by the numbers.',
            ar: 'النسخ متساوية بعد فترة الانتظار: لا فائز بحسب الأرقام.',
            hi: 'इंतज़ार के बाद वेरिएंट बराबर हैं: आँकड़ों से कोई विजेता नहीं।',
          },
        },
      },
      // Acknowledging closes the notice; the winner is picked on the campaign's A/B tests tab.
      onApproved: async () => {},
    });
    // MF3: a calendar move of the campaign moves its Draft and Scheduled tests too.
    this.campaigns.useAbTestShift((client, company, campaignId, days) => this.shiftWithCampaign(client, company, campaignId, days));
    registerLoop({ name: 'campaigns.ab-tests', everyMs: 60_000, firstAfterMs: 7_000, run: () => this.runEverywhere() });
  }

  /** Tests only: another results source (the real channels replace the mock the same way). */
  useSource(source: AbResultsSource): void {
    this.source = source;
  }

  /** M27-01: the experiments module plugs in the real send path at start-up. */
  private real: AbRealDelivery | null = null;
  useRealDelivery(delivery: AbRealDelivery): void {
    this.real = delivery;
  }

  /** M27-01: a real test's measured figures replace whatever is stored, once it has started. */
  private async withMeasured(client: pg.PoolClient, row: Row): Promise<Row & { measured?: MeasuredResult[] }> {
    if (row.delivery !== 'real' || !this.real || !['running', 'needs_decision', 'completed'].includes(row.status)) return row;
    const measured = await this.real.measured(client, { id: row.id, channel: row.channel, waitHours: row.wait_hours, variants: row.variants });
    return { ...row, results: measured, results_source: 'measured', measured };
  }

  // ------------------------------------------------------------ reading

  list(company: CompanyContext, campaignId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const campaign = await this.campaigns.forAbTests(client, company, campaignId);
      const { rows } = await client.query<Row>(`SELECT ${COLUMNS('$2')} FROM ${FROM} WHERE t.campaign_id = $1 ORDER BY t.created_at`, [campaignId, info.timeZone]);
      const { rows: activities } = await client.query<{ id: string; name: string; type: string; starts_at: string }>(
        `SELECT id, name, type, to_char(starts_at AT TIME ZONE $2, 'YYYY-MM-DD"T"HH24:MI') AS starts_at FROM campaigns.activities
          WHERE campaign_id = $1 AND removed_at IS NULL AND type = ANY($3::text[]) ORDER BY starts_at`,
        [campaignId, info.timeZone, MESSAGING],
      );
      const editable = can(company, 'campaigns:edit') && !['completed', 'archived'].includes(campaign.status);
      return {
        timeZone: info.timeZone,
        today: info.today,
        country: info.country,
        numberFormat: info.numberFormat,
        campaign: { id: campaign.id, name: campaign.name, status: campaign.status, channels: campaign.channels, startsOn: campaign.startsOn, endsOn: campaign.endsOn },
        activities: activities.map((a) => ({ id: a.id, name: a.name, type: a.type, startsAt: a.starts_at })),
        items: await Promise.all(rows.map(async (row) => this.view(Object.assign(await this.withMeasured(client, row), { steps: await this.stepsOf(client, row) }), company, campaign, await this.restOf(client, row)))),
        can: { create: editable },
      };
    });
  }

  // ------------------------------------------------------------ writing

  async create(company: CompanyContext, language: Language, campaignId: string, body: unknown) {
    const input = objectWithOnly(body, AB_FIELDS);
    const problems: FieldProblem[] = [];
    const read = readAbInput(input, problems);
    for (const field of ['name', 'variable', 'channel', 'metric', 'testPercent', 'waitHours', 'variants'] as const) {
      if (read[field] === undefined && !problems.some((p) => p.field === field || p.field.startsWith(`${field}.`))) problems.push({ field, code: 'field_required' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    const { prepared, audience } = await this.prepare(company, language, campaignId, null, read);
    const id = randomUUID();
    const reapproval = await this.database.inTenant(company.tenantId, async (client) => {
      const campaign = await this.campaigns.forAbTests(client, company, campaignId, true);
      if (['completed', 'archived'].includes(campaign.status)) throw new ApiError(409, 'campaign_not_editable');
      const d = prepared.definition;
      await client.query(
        `INSERT INTO campaigns.ab_tests (id, campaign_id, activity_id, name, variable, channel, metric, test_percent, wait_hours, fallback, variants, starts_at, last_send_at, decide_at,
           created_by, created_by_name, updated_by, delivery, method, planned_per_variant, bandit)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $15, $17, $18, $19, $20)`,
        [id, campaignId, d.activityId, d.name, d.variable, d.channel, d.metric, d.testPercent, d.waitHours, d.fallback, JSON.stringify(prepared.variants), prepared.startsUtc, prepared.lastUtc, prepared.decideUtc, company.userId, company.userName, d.delivery, d.method, d.plannedPerVariant, d.bandit],
      );
      const after = this.definitionOf(d, prepared.variants);
      await this.campaigns.logEvent(client, campaignId, 'ab_test_added', null, { testId: id, name: d.name, variable: d.variable }, company);
      await this.audit.record(client, { action: 'create', record: { type: 'ab_test', id, label: d.name }, after: { campaignId, ...after } });
      return this.digestChanged(client, company, campaignId, audience);
    });
    return { ...(await this.one(company, campaignId, id)), reapproval, warnings: prepared.warnings };
  }

  async update(company: CompanyContext, language: Language, campaignId: string, testId: string, body: unknown) {
    const input = objectWithOnly(body, AB_FIELDS);
    if (!isUuid(testId)) throw ApiError.notFound();
    const problems: FieldProblem[] = [];
    const read = readAbInput(input, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    const current = await this.database.inTenant(company.tenantId, async (client) => {
      await this.campaigns.forAbTests(client, company, campaignId);
      return this.row(client, campaignId, testId, (await this.info(client)).timeZone);
    });
    if (!AB_EDITABLE.includes(current.status)) throw new ApiError(409, 'ab_test_locked');
    const { prepared, audience } = await this.prepare(company, language, campaignId, current, read);
    const reapproval = await this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const campaign = await this.campaigns.forAbTests(client, company, campaignId, true);
      if (['completed', 'archived'].includes(campaign.status)) throw new ApiError(409, 'campaign_not_editable');
      const row = await this.row(client, campaignId, testId, info.timeZone, true);
      // Locked once the test has started (the scheduler may have started it meanwhile).
      if (!AB_EDITABLE.includes(row.status)) throw new ApiError(409, 'ab_test_locked');
      const before = this.definitionOf(this.inputOf(row), row.variants);
      const d = prepared.definition;
      const after = this.definitionOf(d, prepared.variants);
      const changed = Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
      if (!changed.length) return false;
      await client.query(
        `UPDATE campaigns.ab_tests SET activity_id = $2, name = $3, variable = $4, channel = $5, metric = $6, test_percent = $7, wait_hours = $8, fallback = $9, variants = $10,
           starts_at = $11, last_send_at = $12, decide_at = $13, updated_by = $14, delivery = $15, method = $16, planned_per_variant = $17, bandit = $18, updated_at = now() WHERE id = $1`,
        [testId, d.activityId, d.name, d.variable, d.channel, d.metric, d.testPercent, d.waitHours, d.fallback, JSON.stringify(prepared.variants), prepared.startsUtc, prepared.lastUtc, prepared.decideUtc, company.userId, d.delivery, d.method, d.plannedPerVariant, d.bandit],
      );
      const pick = (source: Record<string, unknown>) => Object.fromEntries(changed.map((key) => [key, source[key] ?? null]));
      await this.campaigns.logEvent(client, campaignId, 'ab_test_changed', { testId, ...pick(before) }, { testId, name: d.name, ...pick(after) }, company);
      await this.audit.record(client, { action: 'update', record: { type: 'ab_test', id: testId, label: d.name }, before: pick(before), after: pick(after) });
      return this.digestChanged(client, company, campaignId, audience);
    });
    return { ...(await this.one(company, campaignId, testId)), reapproval, warnings: prepared.warnings };
  }

  /** Schedule (Draft → Scheduled), back to Draft, or Cancel. */
  async move(company: CompanyContext, campaignId: string, testId: string, body: unknown) {
    const input = objectWithOnly(body, ['action']);
    const action = input.action;
    if (action !== 'schedule' && action !== 'unschedule' && action !== 'cancel') throw ApiError.invalidFields([{ field: 'action', code: 'invalid_choice' }]);
    if (!isUuid(testId)) throw ApiError.notFound();
    let audience: Audience | null = null;
    if (action === 'schedule') {
      const campaign = await this.database.inTenant(company.tenantId, (client) => this.campaigns.forAbTests(client, company, campaignId));
      audience = await this.campaigns.audience(company, campaign.segmentIds, campaign.channels);
    }
    await this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const campaign = await this.campaigns.forAbTests(client, company, campaignId, true);
      const row = await this.row(client, campaignId, testId, info.timeZone, true);
      const set = async (to: AbStatus, extra: Record<string, unknown> = {}) => {
        await client.query(`UPDATE campaigns.ab_tests SET status = $2, audience = coalesce($3, audience), updated_by = $4, updated_at = now() WHERE id = $1`, [testId, to, extra.audience ?? null, company.userId]);
        const event = action === 'schedule' ? 'ab_test_scheduled' : action === 'unschedule' ? 'ab_test_unscheduled' : 'ab_test_cancelled';
        await this.campaigns.logEvent(client, campaignId, event, { testId, status: row.status }, { testId, name: row.name, status: to, ...extra }, company);
        await this.audit.record(client, { action: action === 'cancel' ? 'cancel' : 'update', record: { type: 'ab_test', id: testId, label: row.name }, before: { status: row.status }, after: { status: to, ...extra } });
      };
      if (action === 'schedule') {
        if (row.status !== 'draft') throw new ApiError(409, 'ab_test_transition_refused');
        // Only an approved campaign's test may go out (its content was approved with it).
        if (!['scheduled', 'running', 'paused'].includes(campaign.status)) throw new ApiError(409, 'ab_test_campaign_not_approved');
        if (row.starts_utc.getTime() <= Date.now()) throw new ApiError(409, 'ab_test_start_passed');
        await this.contentApproval.refuseUnapproved(client, { abTestId: testId });
        // M27-01: a real test needs the campaign's brand with the channel set up.
        if (row.delivery === 'real') {
          const refused = this.real ? await this.real.refusal(client, campaign.brandId, row.channel) : 'ab_real_unavailable';
          if (refused) throw new ApiError(409, refused as never);
        }
        const sizes = groupSizes(audience!.reachable, row.test_percent, row.variants.map((v) => v.share));
        if (sizes.perVariant.some((n) => n < 1)) throw new ApiError(409, 'ab_test_audience_too_small');
        await set('scheduled', { audience: audience!.reachable });
      } else if (action === 'unschedule') {
        if (row.status !== 'scheduled') throw new ApiError(409, 'ab_test_transition_refused');
        await set('draft');
      } else {
        if (!['draft', 'scheduled', 'running', 'needs_decision'].includes(row.status)) throw new ApiError(409, 'ab_test_transition_refused');
        if (row.inbox_request_id) await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'user', id: company.userId, name: company.userName });
        // M27-01: what has not gone yet of a real test does not go.
        if (row.delivery === 'real' && this.real) await this.real.cancel(client, testId, 'test_cancelled');
        await set('cancelled');
      }
    });
    return this.one(company, campaignId, testId);
  }

  /** Results while the test runs: { source: 'mock' } (the seeded generator again) or { variants: [{ sent, opens, clicks, orders }] } by hand. */
  async results(company: CompanyContext, campaignId: string, testId: string, body: unknown) {
    const input = objectWithOnly(body, ['source', 'variants']);
    if (!isUuid(testId)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      await this.campaigns.forAbTests(client, company, campaignId);
      const row = await this.row(client, campaignId, testId, info.timeZone, true);
      if (row.status !== 'running' && row.status !== 'needs_decision') throw new ApiError(409, 'ab_test_not_running');
      // M27-01: a real test's results are measured from its messages, never typed in.
      if (row.delivery === 'real') throw new ApiError(409, 'ab_real_results_measured');
      const labels = row.variants.map((v) => v.label);
      let results: VariantResult[];
      let source: 'mock' | 'hand';
      if (input.source === 'mock' && input.variants === undefined) {
        results = this.mockResults(row);
        source = 'mock';
      } else if (input.source === undefined || input.source === 'hand') {
        const problems: FieldProblem[] = [];
        results = readHandResults(input.variants, row.channel, labels, problems);
        if (problems.length) throw ApiError.invalidFields(problems);
        source = 'hand';
      } else throw ApiError.invalidFields([{ field: 'source', code: 'invalid_choice' }]);
      await client.query(`UPDATE campaigns.ab_tests SET results = $2, results_source = $3, results_at = now(), updated_by = $4, updated_at = now() WHERE id = $1`, [testId, JSON.stringify(results), source, company.userId]);
      await this.campaigns.logEvent(client, campaignId, 'ab_results_entered', null, { testId, name: row.name, source }, company);
      await this.audit.record(client, { action: 'update', record: { type: 'ab_test', id: testId, label: row.name }, before: { results: row.results, source: row.results_source }, after: { results, source } });
    });
    return this.one(company, campaignId, testId);
  }

  /** "Pick the winner now" (Running or waiting for a person): campaigns:edit and sends:send. */
  async pickWinner(company: CompanyContext, language: Language, campaignId: string, testId: string, body: unknown) {
    const input = objectWithOnly(body, ['label']);
    if (!isUuid(testId)) throw ApiError.notFound();
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const campaign = await this.campaigns.forAbTests(client, company, campaignId, true);
      const row = await this.row(client, campaignId, testId, info.timeZone, true);
      if (row.status !== 'running' && row.status !== 'needs_decision') throw new ApiError(409, 'ab_test_not_running');
      // MF4 (WD-32): the winner and the send to the rest only with an approved, Running campaign.
      if (campaign.status !== 'running') throw new ApiError(409, 'ab_test_campaign_not_running');
      if (typeof input.label !== 'string' || !row.variants.some((v) => v.label === input.label)) throw ApiError.invalidFields([{ field: 'label', code: 'invalid_choice' }]);
      // M05 system test (WD-35): the winner's content goes to the rest, so it must be approved.
      await this.contentApproval.refuseUnapproved(client, { abTestId: testId, variant: input.label });
      if (row.inbox_request_id) await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'user', id: company.userId, name: company.userName });
      await this.complete(client, row, info, input.label, 'person', null, new Date(), { userId: company.userId, userName: company.userName }, language);
    });
    return this.one(company, campaignId, testId);
  }

  // ------------------------------------------------------------ scheduler

  async runEverywhere(now = new Date()): Promise<number> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NOBODY, (client) => client.query<{ id: string }>('SELECT campaigns.companies_with_ab_due($1) AS id', [now.toISOString()]))).rows);
    let moved = 0;
    for (const row of rows) moved += await this.runDue(row.id, now);
    return moved;
  }

  /**
   * Starts Scheduled tests whose time has come (their campaign Running), and decides Running tests
   * whose wait is over. Idempotent: each test is locked and re-read; a second run finds nothing to do.
   */
  runDue(tenantId: string, now = new Date()): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const info = await this.info(client);
      const { rows } = await client.query<Row & { campaign_status: string; campaign_brand_id: string | null; campaign_segment_ids: string[] }>(
        `SELECT ${COLUMNS('$2')}, c.status AS campaign_status, c.brand_id AS campaign_brand_id, c.segment_ids AS campaign_segment_ids FROM ${FROM} JOIN campaigns.campaigns c ON c.id = t.campaign_id
          WHERE (t.status = 'scheduled' AND t.starts_at <= $1) OR (t.status = 'running' AND (t.decide_at <= $1 OR t.method <> 'fixed'))
          ORDER BY t.starts_at FOR UPDATE OF t`,
        [now.toISOString(), info.timeZone],
      );
      let moved = 0;
      for (const row of rows) {
        if (row.status === 'running' && row.decide_utc.getTime() > now.getTime()) {
          // M27-03: a sequential or Bayesian test is looked at every run while its campaign runs; it may stop early.
          if (row.campaign_status === 'running') moved += await this.look(client, row, info, now);
          continue;
        }
        if (row.status === 'scheduled') {
          if (row.campaign_status === 'completed' || row.campaign_status === 'archived') {
            await this.systemMove(client, row, 'cancelled', 'ab_test_cancelled', { why: 'campaign_ended' });
            moved += 1;
          } else if (row.campaign_status === 'running' && row.delivery === 'real') {
            // M27-01: the test group really goes: listed once, queued per person for the sender.
            moved += await this.startReal(client, row, info, now);
          } else if (row.campaign_status === 'running') {
            // The test group "goes out" (a recorded step) and the mock results arrive with it.
            const results = this.mockResults(row);
            await client.query(`UPDATE campaigns.ab_tests SET status = 'running', results = $2, results_source = 'mock', results_at = $3, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify(results), now]);
            const sizes = groupSizes(row.audience ?? 0, row.test_percent, row.variants.map((v) => v.share));
            await this.campaigns.logEvent(client, row.campaign_id, 'ab_test_started', { status: row.status }, { testId: row.id, name: row.name, status: 'running', testGroup: sizes.test, recorded: true }, null);
            await this.audit.record(client, { action: 'update', record: { type: 'ab_test', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'running', testGroup: sizes.test, results: 'mock' } });
            moved += 1;
          }
          // Otherwise (campaign Paused or waiting for approval again) the test waits.
        } else if (row.campaign_status === 'completed' || row.campaign_status === 'archived') {
          // MF4: the campaign has ended: no winner is sent to the rest; the test is cancelled.
          await this.systemMove(client, row, 'cancelled', 'ab_test_cancelled', { why: 'campaign_ended' });
          if (row.delivery === 'real' && this.real) await this.real.cancel(client, row.id, 'campaign_ended');
          moved += 1;
        } else if (row.campaign_status !== 'running') {
          // MF4 (WD-32): Paused, waiting for approval again or a Draft: the decision (and the send to
          // the rest) waits until the campaign runs again. Logged once; nothing else changes.
          if (!row.decision_waiting_since) {
            await client.query('UPDATE campaigns.ab_tests SET decision_waiting_since = $2 WHERE id = $1', [row.id, now]);
            await this.campaigns.logEvent(client, row.campaign_id, 'ab_decision_waits', null, { testId: row.id, name: row.name, campaignStatus: row.campaign_status }, null);
          }
        } else {
          await this.decide(client, row, info, now);
          moved += 1;
        }
      }
      return moved;
    });
  }

  /** After the wait: the winner by the maths, else the fallback (ask a person by default). */
  private async decide(client: pg.PoolClient, rowIn: Row, info: Info, now: Date) {
    // M27-01: a real test is decided on its measured figures, kept with the test.
    const row = await this.withMeasured(client, rowIn);
    if (row.delivery === 'real') await client.query(`UPDATE campaigns.ab_tests SET results = $2, results_source = 'measured', results_at = $3 WHERE id = $1`, [row.id, JSON.stringify(row.results), now]);
    const analysis = this.analysisOf(row);
    // M27-03: the test's method decides, after the guardrails; a broken split or a leader losing more
    // subscribers never picks a winner automatically, whatever the fallback says: a person decides.
    const judged = this.assessmentOf(row, now, true);
    if (row.bandit && row.delivery === 'real') return this.decideBandit(client, row, info, judged, now);
    if (judged.seqP !== null) await client.query('UPDATE campaigns.ab_tests SET seq_p = $2 WHERE id = $1', [row.id, judged.seqP]);
    const stopped = judged.guardrails.find((g) => !g.passed && (g.code === 'sample_ratio' || g.code === 'unsubscribes'));
    if (stopped) {
      await client.query('UPDATE campaigns.ab_tests SET guardrail = $2 WHERE id = $1', [row.id, stopped.code]);
      return this.askPerson(client, row, { code: 'ab_guardrail', params: { guardrail: stopped.code } });
    }
    // A fixed test keeps the M04 verdict at its end, unless its planned people were not reached or,
    // without a plan, there are too few people (fix round 1: the enough_people guardrail the card shows).
    const tooFew = judged.guardrails.some((g) => (g.code === 'enough_plan' || g.code === 'enough_people') && !g.passed);
    if (row.method === 'fixed' && analysis.kind === 'winner' && !tooFew) return this.complete(client, row, info, analysis.leader, 'significant', analysis.p, now, null, 'en');
    if (row.method !== 'fixed' && judged.winner) return this.complete(client, row, info, judged.winner, 'significant', judged.p, now, null, 'en');
    if (row.fallback === 'pick_best') {
      // M27-03: also when the maths found a winner a guardrail (the plan) kept from deciding.
      const leader = (analysis.kind === 'too_early' || analysis.kind === 'winner') && analysis.leader ? analysis.leader : 'A';
      return this.complete(client, row, info, leader, 'fallback_best', null, now, null, 'en');
    }
    if (row.fallback === 'keep_a') return this.complete(client, row, info, 'A', 'fallback_keep_a', null, now, null, 'en');
    return this.askPerson(client, row, analysis.kind === 'too_early' && analysis.needMore !== null ? { code: 'ab_too_early', params: { needMore: analysis.needMore } } : { code: 'ab_level' });
  }

  /**
   * M27-04: a bandit's end — the rest get the most likely best variant (the highest probability to be
   * best), unless a guardrail failed (a person decides) or nothing was measured (the fallback).
   */
  private async decideBandit(client: pg.PoolClient, row: Row, info: Info, judged: ReturnType<AbTestsService['assessmentOf']>, now: Date) {
    const hurt = judged.guardrails.find((g) => !g.passed && g.code === 'unsubscribes');
    if (hurt) {
      await client.query('UPDATE campaigns.ab_tests SET guardrail = $2 WHERE id = $1', [row.id, hurt.code]);
      return this.askPerson(client, row, { code: 'ab_guardrail', params: { guardrail: hurt.code } });
    }
    const probBest = judged.bayes?.probBest ?? {};
    const best = Object.entries(probBest).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const figures = Object.fromEntries((row.results ?? []).map((r) => [r.label, { n: r.sent, x: successesOf(r, row.metric) }]));
    if (best && Object.values(figures).some((f) => f.n > 0)) {
      await this.real?.banditFinal(client, row.id, probBest, figures, now);
      return this.complete(client, row, info, best[0], 'bandit', null, now, null, 'en');
    }
    if (row.fallback === 'keep_a') return this.complete(client, row, info, 'A', 'fallback_keep_a', null, now, null, 'en');
    if (row.fallback === 'pick_best') return this.complete(client, row, info, 'A', 'fallback_best', null, now, null, 'en');
    return this.askPerson(client, row, { code: 'ab_level' });
  }

  /** M27-03: a look at a running sequential or Bayesian test; a clear winner past the guardrails stops it early. */
  private async look(client: pg.PoolClient, rowIn: Row, info: Info, now: Date): Promise<number> {
    // Simulated figures (a practice test before anyone typed results) never stop a test early; a bandit runs its waves to the end.
    if ((rowIn.delivery !== 'real' && rowIn.results_source !== 'hand') || rowIn.bandit) return 0;
    const row = await this.withMeasured(client, rowIn);
    const judged = this.assessmentOf(row, now, false);
    if (judged.seqP !== null && judged.seqP !== row.seq_p) await client.query('UPDATE campaigns.ab_tests SET seq_p = $2 WHERE id = $1', [row.id, judged.seqP]);
    if (!judged.winner) return 0;
    if (row.delivery === 'real') await client.query(`UPDATE campaigns.ab_tests SET results = $2, results_source = 'measured', results_at = $3 WHERE id = $1`, [row.id, JSON.stringify(row.results), now]);
    await this.complete(client, row, info, judged.winner, 'early', judged.p, now, null, 'en');
    return 1;
  }

  /** M27-03: what the numbers say (method, guardrails, lift, recommended action). */
  private assessmentOf(row: Row, now: Date, ended: boolean) {
    const results = row.results ?? [];
    const measured = row.results_source === 'measured';
    // M27-04: a bandit is read the Bayesian way (no p-value) and its shares move, so no split check.
    const bandit = row.bandit && row.delivery === 'real';
    return assess({
      method: bandit ? 'bayesian' : row.method,
      arms: results.map((r) => ({ label: r.label, n: r.sent, x: successesOf(r, row.metric), ...(measured ? { unsubscribes: (r as { unsubscribes?: number }).unsubscribes ?? 0 } : {}) })),
      // The split check only on figures that were counted or typed (simulated figures follow the plan).
      ...(row.results_source === 'mock' || bandit ? {} : { shares: row.variants.map((v) => Number(v.share)) }),
      plannedPerArm: row.planned_per_variant,
      ended: ended || row.status === 'completed' || row.decide_utc.getTime() <= now.getTime(),
      previousSeqP: row.seq_p,
      seed: row.id,
    });
  }

  /** Ask a person: a notice in the Inbox; the test waits on its tab for "Pick the winner". */
  private async askPerson(client: pg.PoolClient, row: Row, reason: { code: string; params?: Record<string, string | number> }) {
    const campaignName = (await client.query<{ name: string }>('SELECT name FROM campaigns.campaigns WHERE id = $1', [row.campaign_id])).rows[0]?.name ?? '';
    const requester: Requester = row.created_by ? { type: 'user', id: row.created_by, name: row.created_by_name || '—' } : { type: 'agent', agentName: 'A/B test scheduler', onBehalfOf: { id: NOBODY, name: '—' } };
    const figures = (row.results ?? []).map((r) => `${r.label}: ${successesOf(r, row.metric)} / ${r.sent} (${ratePercent(successesOf(r, row.metric), r.sent) ?? '–'} %)`).join(' · ');
    const requestId = await this.inbox.raise(client, {
      type: AB_DECISION,
      title: `${campaignName} · ${row.name}`.slice(0, 200),
      record: { type: 'campaign', id: row.campaign_id, label: campaignName },
      requestedBy: requester,
      after: { campaign: campaignName, test: row.name, metric: row.metric, results: figures, next: `/campaigns/${row.campaign_id}?tab=abTests` },
      reasons: [reason],
      risk: 'normal',
    });
    await client.query(`UPDATE campaigns.ab_tests SET status = 'needs_decision', inbox_request_id = $2, updated_at = now() WHERE id = $1`, [row.id, requestId]);
    await this.campaigns.logEvent(client, row.campaign_id, 'ab_needs_decision', { status: row.status }, { testId: row.id, name: row.name, status: 'needs_decision', inboxRequestId: requestId }, null);
    await this.audit.record(client, { action: 'update', record: { type: 'ab_test', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'needs_decision', fallback: 'ask_person' } });
  }

  /**
   * The winner is set and the send to the rest is RECORDED (a mock step until M06/M07): at the
   * decision, or the next moment the country pack's promotional window allows.
   */
  private async complete(client: pg.PoolClient, row: Row, info: Info, winner: string, reason: 'significant' | 'person' | 'fallback_best' | 'fallback_keep_a' | 'early' | 'bandit', p: number | null, at: Date, by: { userId: string; userName: string } | null, language: Language) {
    if (!by && (await this.contentApproval.approvedOnly(client))) {
      // M05 system test (WD-35): the winner's content is not approved: the send to the rest waits
      // (logged once) until it is approved or a person decides.
      const unapproved = await this.contentApproval.unapproved(client, { abTestId: row.id, variant: winner });
      if (unapproved.length) {
        if (!row.decision_waiting_since) {
          await client.query('UPDATE campaigns.ab_tests SET decision_waiting_since = $2 WHERE id = $1', [row.id, at]);
          await this.campaigns.logEvent(client, row.campaign_id, 'ab_decision_waits', null, { testId: row.id, name: row.name, winner, why: 'content_not_approved', items: unapproved.map((item) => `${item.name} v${item.version}`).join(', ') }, null);
        }
        return;
      }
    }
    const restAt = this.allowedFrom(info.country, row.channel, at, language);
    const sizes = groupSizes(row.audience ?? 0, row.test_percent, row.variants.map((v) => v.share));
    if (row.delivery === 'real') {
      // M27-01: the winner really goes to the rest, through the same guard and Governor.
      if (!this.real) throw new ApiError(409, 'ab_real_unavailable');
      const campaign = (await client.query<{ brand_id: string; segment_ids: string[] }>('SELECT brand_id, segment_ids FROM campaigns.campaigns WHERE id = $1', [row.campaign_id])).rows[0]!;
      sizes.rest = await this.real.queueRest(client, { id: row.id, channel: row.channel, brandId: campaign.brand_id, segmentIds: campaign.segment_ids }, winner, restAt);
    }
    await client.query(
      `UPDATE campaigns.ab_tests SET status = 'completed', winner = $2, winner_reason = $3, winner_p = $4, decided_at = $5, decided_by = $6, decided_by_name = $7,
         rest_send_at = $8, rest_count = $9, updated_at = now() WHERE id = $1`,
      [row.id, winner, reason, p === null ? null : p.toFixed(6), at, by?.userId ?? null, by?.userName ?? null, restAt, sizes.rest],
    );
    const after = { testId: row.id, name: row.name, status: 'completed', winner, reason, restSendAt: restAt.toISOString(), restCount: sizes.rest, activityId: row.activity_id, recorded: row.delivery !== 'real', ...(row.delivery === 'real' ? { queued: sizes.rest } : {}) };
    await this.campaigns.logEvent(client, row.campaign_id, 'ab_winner_picked', { status: row.status }, after, by);
    await this.audit.record(client, { action: row.delivery === 'real' ? 'send' : 'update', record: { type: 'ab_test', id: row.id, label: row.name }, before: { status: row.status, winner: row.winner }, after: { status: 'completed', winner, reason, restSendAt: restAt.toISOString(), restCount: sizes.rest, delivery: row.delivery } });
  }

  private async systemMove(client: pg.PoolClient, row: Row, to: AbStatus, event: string, extra: Record<string, unknown>) {
    await client.query(`UPDATE campaigns.ab_tests SET status = $2, updated_at = now() WHERE id = $1`, [row.id, to]);
    await this.campaigns.logEvent(client, row.campaign_id, event, { status: row.status }, { testId: row.id, name: row.name, status: to, ...extra }, null);
    await this.audit.record(client, { action: 'update', record: { type: 'ab_test', id: row.id, label: row.name }, before: { status: row.status }, after: { status: to, ...extra } });
  }

  // ------------------------------------------------------------ checks

  /**
   * Reads the whole test (the current one with the change), checks it against its campaign and
   * activity, the content checks and the promotional window. Outside the write's transaction (the
   * content checks read the brand voice in their own); the write re-checks status under lock.
   */
  private async prepare(company: CompanyContext, language: Language, campaignId: string, current: Row | null, read: AbInput): Promise<{ prepared: Prepared; audience: Audience | null }> {
    const { campaign, info, moments, definition } = await this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const campaign = await this.campaigns.forAbTests(client, company, campaignId);
      if (['completed', 'archived'].includes(campaign.status)) throw new ApiError(409, 'campaign_not_editable');
      const base = current ? this.inputOf(current) : null;
      const definition: AbDefinition = {
        name: read.name ?? base?.name ?? '',
        variable: read.variable ?? base!.variable,
        channel: read.channel ?? base!.channel,
        metric: read.metric ?? base!.metric,
        testPercent: read.testPercent ?? base!.testPercent,
        waitHours: read.waitHours ?? base!.waitHours,
        fallback: read.fallback ?? base?.fallback ?? 'ask_person',
        activityId: read.activityId !== undefined ? read.activityId : (base?.activityId ?? null),
        startsAt: read.startsAt !== undefined ? read.startsAt : (base?.startsAt ?? null),
        variants: read.variants ?? base!.variants,
        // M27-01: new tests really send unless practice is asked for.
        delivery: read.delivery ?? base?.delivery ?? 'real',
        method: read.method ?? base?.method ?? 'fixed',
        bandit: read.bandit ?? base?.bandit ?? false,
        plannedPerVariant: read.plannedPerVariant !== undefined ? read.plannedPerVariant : (base?.plannedPerVariant ?? null),
      };
      let activity: { id: string; type: string; starts_at: string } | null = null;
      if (definition.activityId) {
        const { rows } = await client.query<{ id: string; type: string; starts_at: string }>(
          `SELECT id, type, to_char(starts_at AT TIME ZONE $3, 'YYYY-MM-DD"T"HH24:MI') AS starts_at FROM campaigns.activities WHERE id = $1 AND campaign_id = $2 AND removed_at IS NULL`,
          [definition.activityId, campaignId, info.timeZone],
        );
        activity = rows[0] ?? null;
        if (!activity) throw ApiError.invalidFields([{ field: 'activityId', code: 'field_invalid' }]);
        if (activity.type !== definition.channel) throw ApiError.invalidFields([{ field: 'activityId', code: 'ab_activity_channel' }]);
        // The activity's own time is the test's start unless another is given.
        if (!definition.startsAt && definition.variable !== 'send_time') definition.startsAt = activity.starts_at;
      }
      if (definition.variable === 'send_time') definition.startsAt = null;
      const problems = definitionProblems(definition);
      if (problems.length) throw ApiError.invalidFields(problems);
      if (!campaign.channels.includes(CAMPAIGN_CHANNEL[definition.channel])) throw new ApiError(409, 'activity_channel_not_on_campaign', [], {}, { channel: definition.channel });
      const variants = labelled(definition.variants, definition.variable);
      const locals = sendMoments({ variable: definition.variable, startsAt: definition.startsAt, variants });
      const { rows } = await client.query<{ at: Date }>(`SELECT (x::timestamp AT TIME ZONE $2) AS at FROM unnest($1::text[]) WITH ORDINALITY AS u(x, n) ORDER BY n`, [locals.map((m) => m.at), info.timeZone]);
      const moments = locals.map((m, index) => ({ ...m, utc: rows[index]!.at }));
      return { campaign, info, moments, definition };
    });
    // Every send inside the campaign's dates; the winner's send too.
    if (!campaign.startsOn || !campaign.endsOn) throw new ApiError(409, 'activity_campaign_no_dates');
    if (moments.some((m) => dateOf(m.at) < campaign.startsOn! || dateOf(m.at) > campaign.endsOn!)) {
      throw new ApiError(409, 'activity_outside_campaign', [], {}, { startsOn: campaign.startsOn, endsOn: campaign.endsOn });
    }
    const startsUtc = new Date(Math.min(...moments.map((m) => m.utc.getTime())));
    const lastUtc = new Date(Math.max(...moments.map((m) => m.utc.getTime())));
    const decideUtc = new Date(lastUtc.getTime() + definition.waitHours * 3_600_000);
    if (localTime(decideUtc, info.timeZone).day > campaign.endsOn) throw ApiError.invalidFields([{ field: 'waitHours', code: 'ab_wait_after_campaign' }]);

    // The country pack's promotional window for every send of the test group (quiet hours).
    const problems: FieldProblem[] = [];
    const quiet: { label: string | null; message: string }[] = [];
    const pack = this.packOf(info.country);
    if (pack) {
      moments.forEach((m) => {
        const result = this.packs.check(pack, this.sendOf(info.country, definition.channel, m.utc), language);
        const blocked = result.reasons.filter((r) => r.outcome === 'block' && r.code.startsWith('outside_'));
        if (!blocked.length) return;
        const index = m.label ? m.label.charCodeAt(0) - 65 : -1;
        problems.push({ field: index >= 0 ? `variants.${index}.sendAt` : 'startsAt', code: 'ab_quiet_hours' });
        quiet.push({ label: m.label, message: blocked[0]!.message });
      });
    }
    // The content checks (AI-6, WD-29) on each variant: blocks refuse, warnings are returned.
    const variants = labelled(definition.variants, definition.variable);
    const warnings: Prepared['warnings'] = [];
    const blockedContent: { label: string; code: string; term: string }[] = [];
    for (const [index, v] of variants.entries()) {
      const text = variantText(v);
      const found = await this.brandVoice.check(company, campaign.brandId ?? 'company', { text, language: languageOf(text), country: info.country, channel: definition.channel, category: 'promotional' });
      for (const violation of found) {
        if (violation.severity === 'block') {
          blockedContent.push({ label: v.label, code: violation.code, term: violation.term });
          if (!problems.some((p) => p.field === `variants.${index}.content`)) problems.push({ field: `variants.${index}.content`, code: 'ab_content_blocked' });
        } else warnings.push({ label: v.label, code: violation.code, term: violation.term });
      }
    }
    if (problems.length) throw new ApiError(400, 'validation_failed', problems, {}, { quietHours: quiet, contentChecks: blockedContent });
    // The audience is counted outside the write when an approved campaign may need approval again.
    const audience = ['scheduled', 'running', 'paused'].includes(campaign.status) ? await this.campaigns.audience(company, campaign.segmentIds, campaign.channels) : null;
    return { prepared: { definition, variants, startsUtc, lastUtc, decideUtc, warnings }, audience };
  }

  private packOf(country: string) {
    try {
      return this.packs.get(country);
    } catch {
      return null;
    }
  }

  private sendOf(country: string, channel: AbChannel, at: Date) {
    return { channel, category: channel === 'whatsapp' ? ('marketing' as const) : ('promotional' as const), scheduledAt: at.toISOString(), recipient: { country }, company: { country } };
  }

  /** `at`, or the next moment the promotional window opens for this channel (country pack). */
  private allowedFrom(country: string, channel: AbChannel, at: Date, language: Language): Date {
    const pack = this.packOf(country);
    if (!pack) return at;
    const result = this.packs.check(pack, this.sendOf(country, channel, at), language);
    const blocked = result.reasons.find((r) => r.outcome === 'block' && r.code.startsWith('outside_') && typeof r.params.nextAllowedAt === 'string');
    return blocked ? new Date(String(blocked.params.nextAllowedAt)) : at;
  }

  /** Recomputes the campaign's A/B digest; a change on an approved campaign asks for approval again. */
  private async digestChanged(client: pg.PoolClient, company: CompanyContext, campaignId: string, audience: Audience | null): Promise<boolean> {
    const digest = await this.digestOf(client, campaignId);
    return this.campaigns.abTestsChanged(client, company, campaignId, digest, audience);
  }

  /** The campaign's A/B tests as text (what the approver reads; a material field). */
  private async digestOf(client: pg.PoolClient, campaignId: string): Promise<string | null> {
    const info = await this.info(client);
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS('$2')} FROM ${FROM} WHERE t.campaign_id = $1 ORDER BY t.created_at`, [campaignId, info.timeZone]);
    return abDigest(rows.map((row) => ({ name: row.name, variable: row.variable, channel: row.channel, metric: row.metric, testPercent: row.test_percent.replace(/\.0$/, ''), waitHours: row.wait_hours, startsAt: row.variable === 'send_time' ? null : row.starts_at, delivery: row.delivery, method: row.method, bandit: row.bandit, variants: row.variants })));
  }

  /**
   * MF3 (WD-31): a calendar move shifts the campaign's Draft and Scheduled tests by the same whole
   * days (same wall-clock times in the company's time zone). Every shifted send time is checked
   * again against the country pack's promotional window, and a Scheduled test may not move into the
   * past: either refuses the whole move. Running tests do not move (the campaign's date check then
   * refuses a move that leaves them outside). Returns the campaign's new A/B digest, or undefined
   * when no test moved. Runs inside the campaign's change (same transaction).
   */
  private async shiftWithCampaign(client: pg.PoolClient, company: CompanyContext, campaignId: string, days: number): Promise<string | null | undefined> {
    const info = await this.info(client);
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS('$2')} FROM ${FROM} WHERE t.campaign_id = $1 AND t.status IN ('draft', 'scheduled') ORDER BY t.created_at FOR UPDATE OF t`, [campaignId, info.timeZone]);
    if (!rows.length) return undefined;
    const pack = this.packOf(info.country);
    const refused: { name: string; why: 'quiet_hours' | 'start_passed' }[] = [];
    for (const row of rows) {
      const variants = row.variants.map((v) => ({ ...v, sendAt: v.sendAt ? shiftLocal(v.sendAt, days) : v.sendAt }));
      const startsAt = row.variable === 'send_time' ? null : shiftLocal(row.starts_at, days);
      const locals = sendMoments({ variable: row.variable, startsAt, variants });
      const { rows: moments } = await client.query<{ at: Date }>(`SELECT (x::timestamp AT TIME ZONE $2) AS at FROM unnest($1::text[]) WITH ORDINALITY AS u(x, n) ORDER BY n`, [locals.map((m) => m.at), info.timeZone]);
      const quiet = pack !== null && moments.some((m) => this.packs.check(pack, this.sendOf(info.country, row.channel, m.at), 'en').reasons.some((r) => r.outcome === 'block' && r.code.startsWith('outside_')));
      const startsUtc = new Date(Math.min(...moments.map((m) => m.at.getTime())));
      const lastUtc = new Date(Math.max(...moments.map((m) => m.at.getTime())));
      const decideUtc = new Date(lastUtc.getTime() + row.wait_hours * 3_600_000);
      if (quiet) refused.push({ name: row.name, why: 'quiet_hours' });
      else if (row.status === 'scheduled' && startsUtc.getTime() <= Date.now()) refused.push({ name: row.name, why: 'start_passed' });
      if (refused.length) continue;
      await client.query(`UPDATE campaigns.ab_tests SET variants = $2, starts_at = $3, last_send_at = $4, decide_at = $5, updated_by = $6, updated_at = now() WHERE id = $1`, [
        row.id,
        JSON.stringify(variants),
        startsUtc,
        lastUtc,
        decideUtc,
        company.userId,
      ]);
      await this.audit.record(client, { action: 'update', record: { type: 'ab_test', id: row.id, label: row.name }, before: { startsAt: row.starts_at }, after: { startsAt: startsAt ?? locals[0]?.at ?? null, shiftDays: days } });
    }
    if (refused.length) throw new ApiError(409, 'campaign_move_ab_refused', [], {}, { tests: refused });
    await this.campaigns.logEvent(client, campaignId, 'ab_tests_moved', null, { days, count: rows.length }, company);
    return this.digestOf(client, campaignId);
  }

  // ------------------------------------------------------------ helpers

  /** M27-01: the rest's progress of a real test that has picked its winner. */
  /** M27-04: a bandit's waves and final choice (none for other tests). */
  private async stepsOf(client: pg.PoolClient, row: Row) {
    return row.bandit && this.real ? this.real.banditSteps(client, row.id) : null;
  }

  private async restOf(client: pg.PoolClient, row: Row) {
    return row.delivery === 'real' && row.rest_send_at && this.real ? this.real.restProgress(client, row.id) : null;
  }

  /** M27-01: starts a real test: the audience listed once and the test group queued per person. */
  private async startReal(client: pg.PoolClient, row: Row & { campaign_brand_id: string | null; campaign_segment_ids: string[] }, info: Info, now: Date): Promise<number> {
    const refused = !this.real ? 'ab_real_unavailable' : !row.campaign_brand_id ? 'ab_real_needs_brand' : await this.real.refusal(client, row.campaign_brand_id, row.channel);
    if (refused || !this.real || !row.campaign_brand_id) {
      // Not set up any more: logged once, the test waits (a person fixes the set-up or cancels it).
      if (!row.decision_waiting_since) {
        await client.query('UPDATE campaigns.ab_tests SET decision_waiting_since = $2 WHERE id = $1', [row.id, now]);
        await this.campaigns.logEvent(client, row.campaign_id, 'ab_decision_waits', null, { testId: row.id, name: row.name, why: refused }, null);
      }
      return 0;
    }
    const sendAtUtc: Record<string, Date> = {};
    if (row.variable === 'send_time') {
      const { rows } = await client.query<{ at: Date }>(`SELECT (x::timestamp AT TIME ZONE $2) AS at FROM unnest($1::text[]) WITH ORDINALITY AS u(x, n) ORDER BY n`, [row.variants.map((v) => v.sendAt), info.timeZone]);
      row.variants.forEach((v, index) => (sendAtUtc[v.label] = rows[index]!.at));
    }
    const started = await this.real.start(
      client,
      { id: row.id, campaignId: row.campaign_id, name: row.name, channel: row.channel, testPercent: row.test_percent, waitHours: row.wait_hours, variants: row.variants, startsAt: row.starts_utc, sendAtUtc, brandId: row.campaign_brand_id, segmentIds: row.campaign_segment_ids, bandit: row.bandit, metric: row.metric },
      now,
    );
    await client.query(`UPDATE campaigns.ab_tests SET status = 'running', audience = $2, results = NULL, results_source = 'measured', results_at = $3, decision_waiting_since = NULL, updated_at = now() WHERE id = $1`, [row.id, started.audience, now]);
    const testGroup = started.perVariant.reduce((sum, n) => sum + n, 0);
    await this.campaigns.logEvent(client, row.campaign_id, 'ab_test_started', { status: row.status }, { testId: row.id, name: row.name, status: 'running', testGroup, delivery: 'real' }, null);
    await this.audit.record(client, { action: 'send', record: { type: 'ab_test', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'running', delivery: 'real', audience: started.audience, testGroup, perVariant: started.perVariant } });
    return 1;
  }

  private mockResults(row: Row): VariantResult[] {
    const sizes = groupSizes(row.audience ?? 0, row.test_percent, row.variants.map((v) => v.share));
    return this.source.results({ testId: row.id, channel: row.channel, perVariant: sizes.perVariant, labels: row.variants.map((v) => v.label) });
  }

  private analysisOf(row: Pick<Row, 'results' | 'metric'>): Verdict {
    if (!row.results?.length) return { kind: 'no_data' };
    return verdict(row.results.map((r) => ({ label: r.label, sent: r.sent, successes: successesOf(r, row.metric) })));
  }

  private inputOf(row: Row): AbDefinition {
    return {
      name: row.name,
      variable: row.variable,
      channel: row.channel,
      metric: row.metric,
      testPercent: row.test_percent.replace(/\.0$/, ''),
      waitHours: row.wait_hours,
      fallback: row.fallback,
      activityId: row.activity_id,
      startsAt: row.variable === 'send_time' ? null : row.starts_at,
      variants: row.variants.map(({ share, subject, content, offer, sendAt }) => ({ share, subject, content, offer, sendAt })),
      delivery: row.delivery,
      method: row.method,
      plannedPerVariant: row.planned_per_variant,
      bandit: row.bandit,
    };
  }

  private definitionOf(d: AbDefinition, variants: Variant[]): Record<string, unknown> {
    return {
      name: d.name,
      variable: d.variable,
      channel: d.channel,
      activityId: d.activityId,
      metric: d.metric,
      testPercent: d.testPercent.replace(/\.0$/, ''),
      waitHours: d.waitHours,
      fallback: d.fallback,
      startsAt: d.variable === 'send_time' ? null : d.startsAt,
      variants: variants.map((v) => ({ label: v.label, share: v.share, subject: v.subject, content: v.content, offer: v.offer, sendAt: v.sendAt })),
      delivery: d.delivery,
      method: d.method,
      plannedPerVariant: d.plannedPerVariant,
      bandit: d.bandit,
    };
  }

  private view(row: Row & { measured?: MeasuredResult[] }, company: CompanyContext, campaign: Campaign, rest: Awaited<ReturnType<AbRealDelivery['restProgress']>> = null) {
    const sizes = groupSizes(row.audience ?? 0, row.test_percent, row.variants.map((v) => v.share));
    const analysis = this.analysisOf(row);
    const editable = can(company, 'campaigns:edit') && !['completed', 'archived'].includes(campaign.status);
    const live = row.status === 'running' || row.status === 'needs_decision';
    // MF4: the winner waits while the campaign is not Running.
    const waitsForCampaign = live && campaign.status !== 'running';
    return {
      id: row.id,
      campaignId: row.campaign_id,
      name: row.name,
      variable: row.variable,
      channel: row.channel,
      activity: row.activity_id ? { id: row.activity_id, name: row.activity_name, type: row.activity_type } : null,
      metric: row.metric,
      testPercent: row.test_percent.replace(/\.0$/, ''),
      waitHours: row.wait_hours,
      fallback: row.fallback,
      startsAt: row.starts_at,
      lastSendAt: row.last_send_at,
      decideAt: row.decide_at,
      status: row.status,
      delivery: row.delivery,
      method: row.method,
      plannedPerVariant: row.planned_per_variant,
      // M27-04: a bandit's waves and final choice (share per variant).
      bandit: row.bandit,
      banditSteps: (row as { steps?: unknown }).steps ?? null,
      // M27-03: confidence, lift, guardrails and the recommended action (once there are results).
      assessment: row.results?.length ? this.assessmentOf(row, new Date(), false) : null,
      guardrail: row.guardrail,
      // M27-02: a multivariate test's results per factor (each version over the other factor's versions).
      factors:
        row.variable === 'multivariate' && row.results?.length
          ? factorsOf(
              row.variants.map((v) => ({ label: v.label, subject: v.subject, content: v.content })),
              row.results.map((r) => ({ label: r.label, n: r.sent, x: successesOf(r, row.metric) })),
            )
          : null,
      audience: row.audience,
      groups: row.audience === null ? null : sizes,
      variants: row.variants.map((v, index) => {
        const result = row.results?.find((r) => r.label === v.label) ?? null;
        const successes = result ? successesOf(result, row.metric) : null;
        return {
          ...v,
          plannedSize: row.audience === null ? null : (sizes.perVariant[index] ?? 0),
          result: result ? { ...result, measured: row.delivery === 'real', rate: ratePercent(successes!, result.sent), openRate: result.opens === null ? null : ratePercent(result.opens, result.sent), clickRate: ratePercent(result.clicks, result.sent), orderRate: ratePercent(result.orders, result.sent) } : null,
        };
      }),
      results: row.results ? { source: row.results_source, at: row.results_at } : null,
      analysis: analysis.kind === 'no_data' ? analysis : { ...analysis, p: analysis.p === null ? null : Number(analysis.p.toFixed(6)), overallP: analysis.overallP === null ? null : Number(analysis.overallP.toFixed(6)) },
      winner: row.winner ? { label: row.winner, reason: row.winner_reason, p: row.winner_p === null ? null : Number(row.winner_p), decidedAt: row.decided_at, by: row.decided_by_name } : null,
      restStep: row.rest_send_at ? { at: row.rest_send_at, count: row.rest_count, recorded: row.delivery !== 'real', progress: rest } : null,
      inboxRequestId: row.inbox_request_id,
      waitsForCampaign,
      sample: row.sample,
      createdBy: row.created_by_name,
      updatedAt: row.updated_at,
      can: {
        edit: editable && AB_EDITABLE.includes(row.status),
        schedule: editable && row.status === 'draft',
        unschedule: editable && row.status === 'scheduled',
        cancel: editable && ['draft', 'scheduled', 'running', 'needs_decision'].includes(row.status),
        results: editable && live && row.delivery !== 'real',
        pick: editable && live && !waitsForCampaign && can(company, 'sends:send'),
      },
    };
  }

  /**
   * M27-02: every A/B and multivariate test the person may see, for the Experiments page (brand-limited
   * people: their brands' campaigns only), with what the numbers say.
   */
  async summaries(client: pg.PoolClient, company: CompanyContext) {
    const info = await this.info(client);
    const scope = company.brandIds === null ? '' : 'WHERE c.brand_id = ANY($2::uuid[])';
    const { rows } = await client.query<Row & { campaign_name: string; campaign_brand_id: string | null }>(
      `SELECT ${COLUMNS('$1')}, c.name AS campaign_name, c.brand_id AS campaign_brand_id FROM ${FROM} JOIN campaigns.campaigns c ON c.id = t.campaign_id ${scope} ORDER BY t.created_at DESC LIMIT 200`,
      company.brandIds === null ? [info.timeZone] : [info.timeZone, company.brandIds],
    );
    const now = new Date();
    return Promise.all(
      rows.map(async (raw) => {
        const row = await this.withMeasured(client, raw);
        return {
          id: row.id,
          campaignId: row.campaign_id,
          campaignName: raw.campaign_name,
          brandId: raw.campaign_brand_id,
          name: row.name,
          variable: row.variable,
          channel: row.channel,
          metric: row.metric,
          delivery: row.delivery,
          method: row.method,
          status: row.status,
          cells: row.variants.length,
          winner: row.winner ? { label: row.winner, reason: row.winner_reason } : null,
          assessment: row.results?.length ? this.assessmentOf(row, now, false) : null,
        };
      }),
    );
  }

  private async one(company: CompanyContext, campaignId: string, testId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const campaign = await this.campaigns.forAbTests(client, company, campaignId);
      const row = await this.row(client, campaignId, testId, info.timeZone);
      return this.view(Object.assign(await this.withMeasured(client, row), { steps: await this.stepsOf(client, row) }), company, campaign, await this.restOf(client, row));
    });
  }

  private async row(client: pg.PoolClient, campaignId: string, testId: string, timeZone: string, lock = false): Promise<Row> {
    if (!isUuid(testId)) throw ApiError.notFound();
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS('$3')} FROM ${FROM} WHERE t.id = $1 AND t.campaign_id = $2${lock ? ' FOR UPDATE OF t' : ''}`, [testId, campaignId, timeZone]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private async info(client: pg.PoolClient): Promise<Info> {
    const { rows } = await client.query(`SELECT time_zone, country, number_format, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`);
    const row = rows[0]!;
    return { timeZone: row.time_zone, country: row.country, numberFormat: row.number_format, today: row.today };
  }
}
