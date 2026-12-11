// M20-14: deliverability. Settings › Sending › Deliverability shows, per brand email set-up and its
// sending domains, the last 7 days' delivered, hard-bounce and complaint rates against the
// thresholds (deliverability.ts), the IP (shared, or the dedicated IP / pool name), each domain's
// warm-up progress (the day's step is enforced by the dispatcher: what is over waits for the next
// day, never dropped — M06-01 / WD-37), the mailbox providers' reputation (practice feed) and,
// beside them, the brand's WhatsApp numbers' quality and its SMS delivery rate.
// The check runs after provider events arrive (at most once a minute per set-up) and on "Check
// now": over a pause threshold the brand's promotional email is paused (the sending gate refuses
// it; transactional keeps going) and Owners and Marketing managers get an Inbox alert. Resuming is
// a person's decision (integrations:manage), audited; the window then starts afresh.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { mocksAllowed } from '../../mocks.js';
import { AGENTS } from '../ai/agents.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import { ChannelsService, type ConfigRow, type DomainRow } from './channels.service.js';
import { assess, type Assessment, type Counts, practiceReputation, THRESHOLDS, windowStart } from './deliverability.js';
import { EmailEventsService } from './events.service.js';

export const DELIVERABILITY_PAUSED = 'email.deliverability-paused';
/** A set-up is checked after its events at most this often (the "Check now" button always checks). */
const CHECK_EVERY_MS = 60_000;
const NOBODY = '00000000-0000-0000-0000-000000000000';
/** The most simulated events one practice call adds. */
const SIMULATE_MAX = 5_000;

type ConfigWithBrand = ConfigRow & { brand_name: string };

@Injectable()
export class DeliverabilityService implements OnModuleInit {
  private readonly logger = new Logger('Deliverability');
  private readonly checkedAt = new Map<string, number>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(EmailEventsService) private readonly events: EmailEventsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(DELIVERABILITY_PAUSED, {
      permission: 'integrations:manage',
      notice: true,
      describe: {
        name: { en: 'Promotional email paused', ar: 'إيقاف البريد الترويجي مؤقتًا', hi: 'प्रचार ईमेल रोका गया' },
        fields: {
          brand: { en: 'Brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
          rate: { en: 'Rate (7 days)', ar: 'المعدل (7 أيام)', hi: 'दर (7 दिन)' },
          limit: { en: 'Pause line', ar: 'حدّ الإيقاف', hi: 'रोकने की सीमा' },
        },
        reasons: {
          deliverability_complaints: {
            en: 'Spam complaints for {brand} reached {rate} of sent email (the pause line is {limit}). Promotional email for the brand is paused; transactional email keeps going. Find the cause, then resume it in Settings › Sending › Deliverability.',
            ar: 'بلغت شكاوى البريد العشوائي لـ{brand} نسبة {rate} من البريد المرسل (حدّ الإيقاف {limit}). أُوقف البريد الترويجي للعلامة التجارية مؤقتًا، ويستمر البريد التشغيلي. اعرف السبب ثم استأنفه من الإعدادات › الإرسال › قابلية التسليم.',
            hi: '{brand} की स्पैम शिकायतें भेजे गए ईमेल के {rate} तक पहुँच गईं (रोकने की सीमा {limit} है)। ब्रांड का प्रचार ईमेल रोक दिया गया है; लेन-देन वाला ईमेल चलता रहेगा। कारण पता करें, फिर सेटिंग्स › भेजना › डिलीवरेबिलिटी में इसे फिर शुरू करें।',
          },
          deliverability_hard_bounces: {
            en: 'Hard bounces for {brand} reached {rate} of sent email (the pause line is {limit}). Promotional email for the brand is paused; transactional email keeps going. Clean the list, then resume it in Settings › Sending › Deliverability.',
            ar: 'بلغ الارتداد الدائم لـ{brand} نسبة {rate} من البريد المرسل (حدّ الإيقاف {limit}). أُوقف البريد الترويجي للعلامة التجارية مؤقتًا، ويستمر البريد التشغيلي. نظّف القائمة ثم استأنفه من الإعدادات › الإرسال › قابلية التسليم.',
            hi: '{brand} के हार्ड बाउंस भेजे गए ईमेल के {rate} तक पहुँच गए (रोकने की सीमा {limit} है)। ब्रांड का प्रचार ईमेल रोक दिया गया है; लेन-देन वाला ईमेल चलता रहेगा। सूची साफ़ करें, फिर सेटिंग्स › भेजना › डिलीवरेबिलिटी में इसे फिर शुरू करें।',
          },
        },
      },
    });
    // After provider events (bounces, complaints) arrive, the set-up is checked (throttled).
    this.events.onIngested((config, counts) => {
      if (!counts.bounced && !counts.complained) return;
      const last = this.checkedAt.get(config.id) ?? 0;
      if (Date.now() - last < CHECK_EVERY_MS) return;
      this.checkedAt.set(config.id, Date.now());
      void this.check(config.tenant_id, config.id).catch((error: Error) => this.logger.warn(`Deliverability check failed: ${error.message.split('\n')[0]}`));
    });
  }

  private async counts(client: pg.PoolClient, configId: string, since: Date): Promise<Counts> {
    const { rows } = await client.query<Counts>(
      `SELECT count(*) FILTER (WHERE type IN ('delivered', 'bounced'))::int AS sent, count(*) FILTER (WHERE type = 'delivered')::int AS delivered,
              count(*) FILTER (WHERE type = 'bounced' AND bounce = 'hard')::int AS "hardBounces", count(*) FILTER (WHERE type = 'bounced' AND bounce = 'soft')::int AS "softBounces",
              count(*) FILTER (WHERE type = 'complained')::int AS complaints
         FROM email.provider_events WHERE config_id = $1 AND received_at >= $2`,
      [configId, since],
    );
    return rows[0]!;
  }

  private async configs(client: pg.PoolClient, only: string | null = null): Promise<ConfigWithBrand[]> {
    return (await client.query<ConfigWithBrand>(`SELECT c.*, b.name AS brand_name FROM email.provider_configs c JOIN tenant.brands b ON b.id = c.brand_id WHERE b.status = 'active' AND ($1::uuid IS NULL OR c.id = $1) ORDER BY b.name`, [only])).rows;
  }

  /** GET /v1/sending/deliverability */
  async overview(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const configs = (await this.configs(client)).filter((row) => mayUseBrand(company, row.brand_id));
      const day = now.toISOString().slice(0, 10);
      const since = new Date(now.getTime() - 7 * 86_400_000);
      const items = [];
      for (const row of configs) {
        const assessment = assess(await this.counts(client, row.id, windowStart(now, row.promo_resumed_at)));
        const domains = (await client.query<DomainRow>('SELECT * FROM email.sending_domains WHERE brand_id = $1 ORDER BY domain', [row.brand_id])).rows;
        const whatsapp = (await client.query<{ display_phone: string; quality_rating: string | null; messaging_limit: string | null; status: string }>(
          `SELECT display_phone, quality_rating, messaging_limit, status FROM messaging.whatsapp_numbers WHERE brand_id = $1 ORDER BY display_phone`,
          [row.brand_id],
        )).rows;
        const sms = (await client.query<{ sent: number; delivered: number; failed: number }>(
          `SELECT count(*) FILTER (WHERE status IN ('sent', 'delivered', 'read', 'failed'))::int AS sent, count(*) FILTER (WHERE status IN ('delivered', 'read'))::int AS delivered, count(*) FILTER (WHERE status = 'failed')::int AS failed
             FROM messaging.messages WHERE brand_id = $1 AND channel = 'sms' AND created_at >= $2`,
          [row.brand_id, since],
        )).rows[0]!;
        items.push({
          configId: row.id,
          brand: { id: row.brand_id, name: row.brand_name },
          provider: row.provider,
          mode: row.mode,
          ip: { mode: row.ip_mode, pool: row.ip_pool },
          ...this.rates(assessment),
          paused: row.promo_paused_at ? { at: row.promo_paused_at.toISOString(), reason: row.promo_paused_reason } : null,
          since: windowStart(now, row.promo_resumed_at).toISOString(),
          domains: domains.map((domain) => {
            const plan = this.channels.planOf(domain, row, now);
            return {
              domain: domain.domain,
              status: domain.status,
              warmup: plan.active ? { day: plan.day, todayLimit: plan.suggestedToday, finished: plan.finished, days: plan.steps.length } : null,
              reputation: practiceReputation(domain.domain, day, assessment),
            };
          }),
          whatsapp: whatsapp.map((number) => ({ phone: number.display_phone, quality: number.quality_rating, limit: number.messaging_limit, status: number.status })),
          sms: { sent: sms.sent, delivered: sms.delivered, failed: sms.failed, deliveredRate: sms.sent > 0 ? Math.round((sms.delivered / sms.sent) * 10_000) / 10_000 : null },
        });
      }
      return { thresholds: THRESHOLDS, items, canChange: can(company, 'integrations:manage'), practice: mocksAllowed(this.config) };
    });
  }

  private rates(assessment: Assessment) {
    return {
      counts: assessment.counts,
      rates: { delivered: assessment.deliveredRate, hardBounces: assessment.hardBounceRate, complaints: assessment.complaintRate },
      levels: { hardBounces: assessment.hardBounceLevel, complaints: assessment.complaintLevel },
      enoughVolume: assessment.enoughVolume,
    };
  }

  /** The check of one company (or one set-up): pauses promotional email over a pause threshold. Returns what was paused. */
  async check(tenantId: string, configId: string | null = null, now = new Date()): Promise<{ paused: string[] }> {
    const paused: string[] = [];
    await this.database.inTenant(tenantId, async (client) => {
      for (const row of await this.configs(client, configId)) {
        if (row.promo_paused_at) continue;
        const assessment = assess(await this.counts(client, row.id, windowStart(now, row.promo_resumed_at)));
        if (!assessment.pauseFor) continue;
        const locked = (await client.query<ConfigRow>('SELECT * FROM email.provider_configs WHERE id = $1 FOR UPDATE', [row.id])).rows[0]!;
        if (locked.promo_paused_at) continue;
        const complaints = assessment.pauseFor === 'complaints';
        const rate = complaints ? assessment.complaintRate! : assessment.hardBounceRate!;
        const limit = complaints ? THRESHOLDS.complaints.pause : THRESHOLDS.hardBounces.pause;
        const percent = (value: number) => `${(value * 100).toFixed(2)} %`;
        const requestId = await this.inbox.raise(client, {
          type: DELIVERABILITY_PAUSED,
          title: `${row.brand_name}: promotional email paused`.slice(0, 200),
          record: { type: 'email_provider', id: row.id, label: row.brand_name },
          requestedBy: { type: 'agent', agentName: AGENTS.compliance.name, onBehalfOf: { id: row.created_by ?? NOBODY, name: AGENTS.compliance.name } },
          after: { brand: row.brand_name, rate: percent(rate), limit: percent(limit) },
          reasons: [{ code: complaints ? 'deliverability_complaints' : 'deliverability_hard_bounces', params: { brand: row.brand_name.slice(0, 120), rate: percent(rate), limit: percent(limit) } }],
          risk: 'high',
        });
        await client.query(`UPDATE email.provider_configs SET promo_paused_at = $2, promo_paused_reason = $3, promo_pause_request_id = $4, updated_at = now() WHERE id = $1`, [row.id, now, assessment.pauseFor, requestId]);
        await this.audit.record(client, {
          action: 'pause',
          actor: SYSTEM,
          record: { type: 'email_provider', id: row.id, label: row.brand_name },
          after: { promotionalEmail: 'paused', reason: assessment.pauseFor, rate: percent(rate), sent: assessment.counts.sent },
        });
        paused.push(row.id);
      }
    });
    return { paused };
  }

  private async own(client: pg.PoolClient, company: CompanyContext, configId: string, lock = false): Promise<ConfigWithBrand> {
    if (!isUuid(configId)) throw ApiError.notFound();
    const row = (await client.query<ConfigWithBrand>(`SELECT c.*, b.name AS brand_name FROM email.provider_configs c JOIN tenant.brands b ON b.id = c.brand_id WHERE c.id = $1${lock ? ' FOR UPDATE OF c' : ''}`, [configId])).rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** POST /v1/sending/deliverability/:configId/resume: a person resumes promotional email (audited); the window starts afresh. */
  async resume(company: CompanyContext, configId: string, now = new Date()) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.own(client, company, configId, true);
      if (!row.promo_paused_at) throw new ApiError(409, 'deliverability_not_paused');
      await client.query(`UPDATE email.provider_configs SET promo_paused_at = NULL, promo_paused_reason = NULL, promo_pause_request_id = NULL, promo_resumed_at = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [row.id, now, company.userId]);
      if (row.promo_pause_request_id) await this.inbox.withdrawByModule(client, row.promo_pause_request_id, { type: 'user', id: company.userId, name: company.userName }, 'Resumed');
      await this.audit.record(client, {
        action: 'resume',
        record: { type: 'email_provider', id: row.id, label: row.brand_name },
        before: { promotionalEmail: 'paused', reason: row.promo_paused_reason },
        after: { promotionalEmail: 'sending' },
      });
    });
    return this.overview(company, now);
  }

  /** PUT /v1/sending/deliverability/:configId/ip { pool }: the dedicated IP or pool name from the provider (audited). */
  async setIpPool(company: CompanyContext, configId: string, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['pool']);
    const pool = input.pool === null || input.pool === '' ? null : typeof input.pool === 'string' ? input.pool.trim() : undefined;
    if (pool === undefined || (pool !== null && !/^[^\s<>]{1,100}$/.test(pool))) throw ApiError.invalidFields([{ field: 'pool', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.own(client, company, configId, true);
      if (pool !== null && row.ip_mode !== 'dedicated') throw ApiError.invalidFields([{ field: 'pool', code: 'deliverability_pool_needs_dedicated' }]);
      await client.query('UPDATE email.provider_configs SET ip_pool = $2, updated_by = $3, updated_at = now() WHERE id = $1', [row.id, pool, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'email_provider', id: row.id, label: row.brand_name }, before: { ipPool: row.ip_pool }, after: { ipPool: pool } });
    });
    return this.overview(company, now);
  }

  /**
   * POST /v1/sending/deliverability/:configId/simulate { delivered, hardBounces, complaints }: practice
   * only (this computer and the test site, a practice set-up) — adds made-up provider events so the
   * rates, the pause and the alert can be tried. No email is sent.
   */
  async simulate(company: CompanyContext, configId: string, body: unknown, now = new Date()) {
    if (!mocksAllowed(this.config)) throw new ApiError(409, 'deliverability_practice_only');
    const input = objectWithOnly(body, ['delivered', 'hardBounces', 'complaints']);
    const amount = (key: 'delivered' | 'hardBounces' | 'complaints') => {
      const value = input[key] ?? 0;
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > SIMULATE_MAX) throw ApiError.invalidFields([{ field: key, code: 'field_invalid' }]);
      return value as number;
    };
    const delivered = amount('delivered');
    const hard = amount('hardBounces');
    const complaints = amount('complaints');
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.own(client, company, configId);
      if (row.mode !== 'mock') throw new ApiError(409, 'deliverability_practice_only');
      const batch = randomUUID().slice(0, 8);
      const add = (type: string, bounce: string | null, n: number) =>
        n > 0
          ? client.query(
              `INSERT INTO email.provider_events (config_id, provider, event_id, type, bounce, email, occurred_at, received_at)
               SELECT $1, 'mock', 'sim-' || $2 || '-' || $3 || '-' || g, $3, $4, 'sim-' || g || '@deliverability.example', $5, $5 FROM generate_series(1, $6::int) g`,
              [row.id, batch, type, bounce, now, n],
            )
          : null;
      await add('delivered', null, delivered);
      await add('bounced', 'hard', hard);
      await add('complained', null, complaints);
      await this.audit.record(client, { action: 'test', record: { type: 'email_provider', id: row.id, label: row.brand_name }, after: { simulated: true, delivered, hardBounces: hard, complaints } });
    });
    await this.check(company.tenantId, configId, now);
    return this.overview(company, now);
  }
}
