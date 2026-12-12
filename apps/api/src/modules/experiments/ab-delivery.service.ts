// M27-01: real A/B sends (WD-380, WD-381). Plugged into AbTestsService at start-up:
// - start: the campaign's reachable audience for the channel is listed once (consent for the
//   channel, the campaign brand's active contacts with an address); a stable hash orders the people,
//   so the same person always lands in the same group; the test group is queued per person;
// - the sender (every few seconds, outside any request) sends what is due, batch by batch, through
//   the existing send paths: email through the sending gate (the Compliance guard and the Send
//   Governor, per person) and the brand's provider; SMS and WhatsApp through MessagingSendService
//   (the guard, the Governor, the providers and their failover). A refusal is kept as "skipped"
//   with its reasons; the person's quiet hours or a closed promotional window make the message wait;
//   a provider failure gives the Governor's place back. Messages wait while the campaign is not
//   Running, and are cancelled when it ends;
// - measured: per variant sent, delivered, opened (the email's open pixel), clicked (the signed
//   click addresses), ordered (a purchase within the wait after the message) and unsubscribed;
// - queueRest: after the decision, the winner for everyone else in the audience.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerLoop } from '../../background/loops.js';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import type { AbRealDelivery, MeasuredResult, RealTest } from '../campaigns/ab-delivery.js';
import { type AbChannel, groupSizes, NO_OPEN_CHANNELS, type Variant } from '../campaigns/ab-rules.js';
import { AbTestsService } from '../campaigns/ab-tests.service.js';
import type { StoredGuardResult } from '../compliance/compliance-guard.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { renderText } from '../content/template-rules.js';
import { ChannelsService } from '../email/channels.service.js';
import { SendingGateService } from '../email/sending-gate.service.js';
import { SendsService } from '../email/sends.service.js';
import { windowMove } from '../messaging/broadcast-rules.js';
import { MessagingChannelsService } from '../messaging/messaging-channels.service.js';
import { MessagingSendService } from '../messaging/messaging-send.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { PreferencesService } from '../privacy/preferences.service.js';
import type { SegmentPurpose } from '../segments/segment-rules.js';
import { SegmentsService } from '../segments/segments.service.js';
import { AuditService } from '../audit/audit.service.js';
import { abEmail, fillLinks, linksIn, MAX_LINKS, messageText, personalBody, rankOf, signAbToken, splitAudience } from './ab-links.js';
import { banditShares, countsOf, WAVES, waveAt, waveSizes } from './bandit-rules.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
/** How often the sender runs, and how many messages one company may claim per run. */
export const AB_TICK_MS = 10_000;
const BATCH = 200;
const INTERRUPTED_AFTER_MS = 10 * 60_000;
const THROTTLE_BACKOFF_MS = 60_000;

type Claimed = { id: string; test_id: string; contact_id: string | null; variant: string; phase: 'test' | 'rest'; channel: AbChannel; attempts: number };
type TestFacts = { id: string; name: string; campaign_id: string; brand_id: string; brand_name: string; variants: Variant[] };
type Person = { id: string; email: string | null; first_name: string | null; last_name: string | null; display_name: string; company_name: string | null; city: string | null };

/** The column that holds a person's address on a channel. */
const ADDRESS: Record<AbChannel, string> = { email: 'c.email', sms: 'c.phone', whatsapp: 'coalesce(c.whatsapp, c.phone)', push: 'NULL' };

@Injectable()
export class AbDeliveryService implements AbRealDelivery, OnModuleInit {
  private readonly logger = new Logger('AbSends');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AbTestsService) private readonly abTests: AbTestsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(ChannelsService) private readonly emailChannels: ChannelsService,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(PreferencesService) private readonly preferences: PreferencesService,
    @Inject(MessagingSendService) private readonly sender: MessagingSendService,
    @Inject(MessagingChannelsService) private readonly messagingChannels: MessagingChannelsService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.abTests.useRealDelivery(this);
    registerLoop({ name: 'experiments.ab-send', everyMs: AB_TICK_MS, firstAfterMs: 8_000, run: () => this.runEverywhere() });
  }

  // ------------------------------------------------------------ AbRealDelivery

  async refusal(client: pg.PoolClient, brandId: string | null, channel: AbChannel): Promise<string | null> {
    if (!brandId) return 'ab_real_needs_brand';
    if (channel === 'push') return 'ab_real_channel';
    if (channel === 'email') {
      const config = await this.emailChannels.configRow(client, brandId);
      const domain = (await client.query('SELECT 1 FROM email.sending_domains WHERE brand_id = $1 LIMIT 1', [brandId])).rowCount;
      return config && domain ? null : 'ab_real_channel_not_set_up';
    }
    const configs = await this.messagingChannels.configs(client, brandId, channel);
    return configs.primary ? null : 'ab_real_channel_not_set_up';
  }

  async start(client: pg.PoolClient, test: RealTest & { brandId: string; segmentIds: string[] }, now: Date): Promise<{ audience: number; perVariant: number[]; rest: number }> {
    const audience = await this.audienceOf(client, test.brandId, test.segmentIds, test.channel, []);
    const sizes = groupSizes(audience.length, test.testPercent, test.variants.map((v) => v.share));
    if (test.bandit) return this.startBandit(client, test, audience, sizes, now);
    const groups = splitAudience(test.id, audience, sizes.perVariant, test.variants.map((v) => v.label));
    const ids = [...groups.keys()];
    const dueOf = (label: string) => {
      const at = test.sendAtUtc[label] ?? test.startsAt;
      return at.getTime() > now.getTime() ? at : now;
    };
    for (let index = 0; index < ids.length; index += 1000) {
      const chunk = ids.slice(index, index + 1000);
      await client.query(
        `INSERT INTO experiments.ab_messages (test_id, contact_id, variant, phase, channel, due_at)
         SELECT $1, u.id, u.variant, 'test', $2, u.due FROM unnest($3::uuid[], $4::text[], $5::timestamptz[]) AS u(id, variant, due)
         ON CONFLICT (tenant_id, test_id, contact_id) DO NOTHING`,
        [test.id, test.channel, chunk, chunk.map((id) => groups.get(id)!), chunk.map((id) => dueOf(groups.get(id)!))],
      );
    }
    return { audience: audience.length, perVariant: sizes.perVariant, rest: sizes.rest };
  }

  /**
   * M27-04: a bandit A/B test. The test group (the same people, in hash order) goes in 4 waves across
   * the wait: wave 1 now, split evenly; waves 2–4 wait as 'planned' until their moment, when the
   * results so far decide their split (banditWaves).
   */
  private async startBandit(client: pg.PoolClient, test: RealTest, audience: string[], sizes: { perVariant: number[]; rest: number }, now: Date) {
    const total = sizes.perVariant.reduce((sum, n) => sum + n, 0);
    const group = [...splitAudience(test.id, audience, [total], ['A']).keys()];
    const waves = waveSizes(total);
    const labels = test.variants.map((v) => v.label);
    const first = countsOf(waves[0]!, labels.map(() => 1));
    let at = 0;
    const rows: { id: string; variant: string; wave: number; status: string; due: Date }[] = [];
    first.forEach((count, index) => {
      for (let n = 0; n < count; n += 1) rows.push({ id: group[at++]!, variant: labels[index]!, wave: 1, status: 'queued', due: test.startsAt.getTime() > now.getTime() ? test.startsAt : now });
    });
    for (let wave = 2; wave <= WAVES; wave += 1) {
      for (let n = 0; n < waves[wave - 1]!; n += 1) rows.push({ id: group[at++]!, variant: labels[0]!, wave, status: 'planned', due: waveAt(test.startsAt, test.waitHours, wave) });
    }
    for (let index = 0; index < rows.length; index += 1000) {
      const chunk = rows.slice(index, index + 1000);
      await client.query(
        `INSERT INTO experiments.ab_messages (test_id, contact_id, variant, phase, channel, wave, status, due_at)
         SELECT $1, u.id, u.variant, 'test', $2, u.wave, u.status, u.due FROM unnest($3::uuid[], $4::text[], $5::int[], $6::text[], $7::timestamptz[]) AS u(id, variant, wave, status, due)
         ON CONFLICT (tenant_id, test_id, contact_id) DO NOTHING`,
        [test.id, test.channel, chunk.map((r) => r.id), chunk.map((r) => r.variant), chunk.map((r) => r.wave), chunk.map((r) => r.status), chunk.map((r) => r.due)],
      );
    }
    const shares = Object.fromEntries(labels.map((label, index) => [label, Number((first[index]! / Math.max(waves[0]!, 1)).toFixed(6))]));
    await this.logStep(client, test.id, 1, 'wave', shares, {}, waves[0]!, now);
    const perVariant = labels.map((_, index) => first[index]!);
    return { audience: audience.length, perVariant, rest: sizes.rest, waves };
  }

  /** A bandit step, kept and audited (the A/B test's audit trail). */
  private async logStep(client: pg.PoolClient, testId: string, step: number, kind: 'wave' | 'final', shares: Record<string, number>, figures: Record<string, { n: number; x: number }>, people: number | null, now: Date) {
    const inserted = await client.query(
      `INSERT INTO experiments.bandit_steps (test_kind, test_id, step, kind, shares, figures, people, at) VALUES ('ab', $1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
      [testId, step, kind, JSON.stringify(shares), JSON.stringify(figures), people, now],
    );
    if (!inserted.rowCount) return;
    const name = (await client.query<{ name: string }>('SELECT name FROM campaigns.ab_tests WHERE id = $1', [testId])).rows[0]?.name ?? '';
    await this.audit.record(client, { action: 'update', record: { type: 'ab_test', id: testId, label: name }, after: { bandit: kind, step, shares, ...(people === null ? {} : { people }) } });
  }

  /**
   * M27-04: the bandit waves that are due get their split from the results so far — Thompson
   * sampling on each variant's Beta posterior (seeded by test and wave), at least 10% each.
   */
  async banditWaves(tenantId: string, now = new Date()): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows: due } = await client.query<{ test_id: string; wave: number }>(
        `SELECT DISTINCT m.test_id, m.wave FROM experiments.ab_messages m JOIN campaigns.ab_tests t ON t.id = m.test_id
          WHERE m.status = 'planned' AND m.due_at <= $1 AND t.status = 'running' ORDER BY m.test_id, m.wave`,
        [now],
      );
      let moved = 0;
      for (const { test_id: testId, wave } of due) {
        const test = (await client.query<{ metric: 'open' | 'click' | 'order'; wait_hours: number; channel: AbChannel; variants: Variant[] }>('SELECT metric, wait_hours, channel, variants FROM campaigns.ab_tests WHERE id = $1', [testId])).rows[0];
        if (!test) continue;
        const results = await this.measured(client, { id: testId, channel: test.channel, waitHours: test.wait_hours, variants: test.variants });
        const arms = results.map((r) => ({ label: r.label, n: r.sent, x: test.metric === 'open' ? (r.opens ?? 0) : test.metric === 'click' ? r.clicks : r.orders }));
        const shares = banditShares(arms, `${testId}:wave${wave}`);
        const { rows: people } = await client.query<{ id: string; contact_id: string | null }>(`SELECT id, contact_id FROM experiments.ab_messages WHERE test_id = $1 AND wave = $2 AND status = 'planned' FOR UPDATE`, [testId, wave]);
        const ordered = [...people].sort((a, b) => (rankOf(testId, a.contact_id ?? a.id) < rankOf(testId, b.contact_id ?? b.id) ? -1 : 1));
        const counts = countsOf(ordered.length, shares);
        let at = 0;
        const ids: string[] = [];
        const variants: string[] = [];
        counts.forEach((count, index) => {
          for (let n = 0; n < count; n += 1) {
            ids.push(ordered[at++]!.id);
            variants.push(test.variants[index]!.label);
          }
        });
        await client.query(`UPDATE experiments.ab_messages m SET variant = u.variant, status = 'queued', due_at = $3, updated_at = now() FROM unnest($1::uuid[], $2::text[]) AS u(id, variant) WHERE m.id = u.id`, [ids, variants, now]);
        await this.logStep(client, testId, wave, 'wave', Object.fromEntries(test.variants.map((v, index) => [v.label, shares[index]!])), Object.fromEntries(arms.map((a) => [a.label, { n: a.n, x: a.x }])), ordered.length, now);
        moved += ordered.length;
      }
      return moved;
    });
  }

  /** M27-04: the final choice of a bandit A/B test (the most likely best variant), kept and audited. */
  async banditFinal(client: pg.PoolClient, testId: string, probBest: Record<string, number>, figures: Record<string, { n: number; x: number }>, now: Date): Promise<void> {
    await this.logStep(client, testId, WAVES + 1, 'final', probBest, figures, null, now);
  }

  /** M27-04: a bandit test's steps for its card. */
  async banditSteps(client: pg.PoolClient, testId: string) {
    const { rows } = await client.query<{ step: number; kind: string; shares: Record<string, number>; people: number | null; at: Date }>(
      `SELECT step, kind, shares, people, at FROM experiments.bandit_steps WHERE test_kind = 'ab' AND test_id = $1 ORDER BY step`,
      [testId],
    );
    return rows.map((row) => ({ step: row.step, kind: row.kind, shares: row.shares, people: row.people, at: row.at.toISOString() }));
  }

  async measured(client: pg.PoolClient, test: Pick<RealTest, 'id' | 'channel' | 'waitHours' | 'variants'>): Promise<MeasuredResult[]> {
    const { rows } = await client.query<{ variant: string; sent: number; queued: number; skipped: number; failed: number; bounced: number; opens: number; clicks: number; orders: number; unsubscribes: number }>(
      `SELECT m.variant,
              count(*) FILTER (WHERE m.status = 'sent')::int AS sent,
              count(*) FILTER (WHERE m.status IN ('queued', 'sending'))::int AS queued,
              count(*) FILTER (WHERE m.status = 'skipped')::int AS skipped,
              count(*) FILTER (WHERE m.status = 'failed')::int AS failed,
              count(*) FILTER (WHERE m.status = 'sent' AND m.channel = 'email' AND m.provider_message_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM email.provider_events e WHERE e.message_id = m.provider_message_id AND e.type = 'bounced'))::int AS bounced,
              count(*) FILTER (WHERE m.status = 'sent' AND m.opened_at IS NOT NULL)::int AS opens,
              count(*) FILTER (WHERE m.status = 'sent' AND m.clicked_at IS NOT NULL)::int AS clicks,
              count(*) FILTER (WHERE m.status = 'sent' AND EXISTS (
                SELECT 1 FROM contacts.events e WHERE e.contact_id = m.contact_id AND e.type = 'purchase'
                   AND e.occurred_at > m.sent_at AND e.occurred_at <= m.sent_at + make_interval(hours => $2::int)))::int AS orders,
              count(*) FILTER (WHERE m.status = 'sent' AND EXISTS (
                SELECT 1 FROM contacts.consent_records r WHERE r.contact_id = m.contact_id AND r.purpose = m.channel AND r.status IN ('withdrawn', 'objected')
                   AND r.occurred_at > m.sent_at AND r.occurred_at <= m.sent_at + make_interval(hours => $2::int)))::int AS unsubscribes
         FROM experiments.ab_messages m WHERE m.test_id = $1 AND m.phase = 'test' GROUP BY m.variant`,
      [test.id, test.waitHours],
    );
    const noOpen = NO_OPEN_CHANNELS.includes(test.channel);
    return test.variants.map((v) => {
      const row = rows.find((item) => item.variant === v.label);
      return {
        label: v.label,
        sent: row?.sent ?? 0,
        delivered: (row?.sent ?? 0) - (row?.bounced ?? 0),
        opens: noOpen ? null : (row?.opens ?? 0),
        clicks: row?.clicks ?? 0,
        orders: row?.orders ?? 0,
        unsubscribes: row?.unsubscribes ?? 0,
        queued: row?.queued ?? 0,
        skipped: row?.skipped ?? 0,
        failed: row?.failed ?? 0,
      };
    });
  }

  async queueRest(client: pg.PoolClient, test: Pick<RealTest, 'id' | 'channel'> & { brandId: string; segmentIds: string[] }, winner: string, at: Date): Promise<number> {
    // Fix round 1 (WD-391): a bandit decided before its last waves went (a person picked the winner, or
    // it waited for one) still has people 'planned' in later waves: they get the winner with the rest.
    const converted = await client.query(
      `UPDATE experiments.ab_messages SET variant = $2, phase = 'rest', status = 'queued', due_at = $3, updated_at = now() WHERE test_id = $1 AND status = 'planned'`,
      [test.id, winner, at],
    );
    const audience = await this.audienceOf(client, test.brandId, test.segmentIds, test.channel, [test.id]);
    let queued = converted.rowCount ?? 0;
    for (let index = 0; index < audience.length; index += 1000) {
      const chunk = audience.slice(index, index + 1000);
      const result = await client.query(
        `INSERT INTO experiments.ab_messages (test_id, contact_id, variant, phase, channel, due_at)
         SELECT $1, id, $2, 'rest', $3, $4 FROM unnest($5::uuid[]) AS id
         ON CONFLICT (tenant_id, test_id, contact_id) DO NOTHING`,
        [test.id, winner, test.channel, at, chunk],
      );
      queued += result.rowCount ?? 0;
    }
    return queued;
  }

  async restProgress(client: pg.PoolClient, testId: string) {
    const { rows } = await client.query<{ queued: number; sent: number; skipped: number; failed: number }>(
      `SELECT count(*) FILTER (WHERE status IN ('queued', 'sending'))::int AS queued, count(*) FILTER (WHERE status = 'sent')::int AS sent,
              count(*) FILTER (WHERE status = 'skipped')::int AS skipped, count(*) FILTER (WHERE status IN ('failed', 'cancelled'))::int AS failed
         FROM experiments.ab_messages WHERE test_id = $1 AND phase = 'rest'`,
      [testId],
    );
    return rows[0] ?? null;
  }

  async cancel(client: pg.PoolClient, testId: string, why: string): Promise<number> {
    const result = await client.query(`UPDATE experiments.ab_messages SET status = 'cancelled', reason = $2, updated_at = now() WHERE test_id = $1 AND status IN ('queued', 'planned')`, [testId, why]);
    return result.rowCount ?? 0;
  }

  /**
   * The campaign's audience for the channel now: members of its lists and segments with consent for
   * the channel, the brand's active contacts with an address, minus anyone already in these tests.
   */
  private async audienceOf(client: pg.PoolClient, brandId: string, segmentIds: string[], channel: AbChannel, excludeTests: string[]): Promise<string[]> {
    const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
    const purposes: SegmentPurpose[] = channel === 'push' ? [] : [channel];
    const seen = new Set<string>();
    for (const segmentId of segmentIds) {
      let after: string | undefined;
      for (let page = 0; page < 100; page += 1) {
        const batch = await this.segments.members(tenantId, segmentId, { marketableFor: purposes, limit: 10_000, after });
        for (const id of batch) seen.add(id);
        if (batch.length < 10_000) break;
        after = batch[batch.length - 1];
      }
    }
    if (!seen.size) return [];
    const { rows } = await client.query<{ id: string }>(
      `SELECT c.id FROM contacts.contacts c
        WHERE c.id = ANY($1::uuid[]) AND $2::uuid = ANY(c.brand_ids) AND c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL AND ${ADDRESS[channel]} IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM experiments.ab_messages m WHERE m.contact_id = c.id AND m.test_id = ANY($3::uuid[]))
        ORDER BY c.id`,
      [[...seen], brandId, excludeTests],
    );
    return rows.map((row) => row.id);
  }

  // ------------------------------------------------------------ the sender

  async runEverywhere(now = new Date()): Promise<number> {
    const { rows } = await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT experiments.companies_with_due_ab($1) AS id', [now]));
    let sent = 0;
    for (const { id } of await onlyActive(this.database.pool, rows)) {
      try {
        sent += await this.runCompany(id, now);
      } catch (error) {
        this.logger.warn(`A/B sending failed for a company: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return sent;
  }

  /** One run for one company: what is due goes (the campaign Running), batch by batch. Returns how many went. */
  async runCompany(tenantId: string, now = new Date()): Promise<number> {
    // M27-04: bandit waves that are due get their split first.
    await this.banditWaves(tenantId, now);
    const claimed = await this.database.inTenant(tenantId, async (client) => {
      // A message left "sending" by a stopped process may have gone: it is never sent again.
      await client.query(`UPDATE experiments.ab_messages SET status = 'failed', reason = 'interrupted', updated_at = now() WHERE status = 'sending' AND claimed_at < $1`, [new Date(now.getTime() - INTERRUPTED_AFTER_MS)]);
      // The campaign ended: what has not gone does not go.
      await client.query(
        `UPDATE experiments.ab_messages m SET status = 'cancelled', reason = 'campaign_ended', updated_at = now()
           FROM campaigns.ab_tests t JOIN campaigns.campaigns c ON c.id = t.campaign_id
          WHERE m.test_id = t.id AND m.status IN ('queued', 'planned') AND (c.status IN ('completed', 'archived') OR t.status = 'cancelled')`,
      );
      const { rows } = await client.query<Claimed>(
        `WITH picked AS MATERIALIZED (
           SELECT m.id FROM experiments.ab_messages m JOIN campaigns.ab_tests t ON t.id = m.test_id JOIN campaigns.campaigns c ON c.id = t.campaign_id
            WHERE m.status = 'queued' AND m.due_at <= $1 AND c.status = 'running' AND t.status IN ('running', 'needs_decision', 'completed')
            ORDER BY m.due_at, m.id LIMIT ${BATCH} FOR UPDATE OF m SKIP LOCKED)
         UPDATE experiments.ab_messages m SET status = 'sending', attempts = m.attempts + 1, claimed_at = now(), updated_at = now()
           FROM picked WHERE m.id = picked.id
         RETURNING m.id, m.test_id, m.contact_id, m.variant, m.phase, m.channel, m.attempts`,
        [now],
      );
      return rows;
    });
    if (!claimed.length) return 0;
    let sent = 0;
    for (const testId of [...new Set(claimed.map((item) => item.test_id))]) {
      const messages = claimed.filter((item) => item.test_id === testId);
      const test = await this.testFacts(tenantId, testId);
      if (!test) {
        await this.finish(tenantId, messages.map((item) => item.id), 'failed', 'test_missing');
        continue;
      }
      sent += messages[0]!.channel === 'email' ? await this.sendEmails(tenantId, test, messages, now) : await this.sendTexts(tenantId, test, messages, now);
    }
    return sent;
  }

  private testFacts(tenantId: string, testId: string): Promise<TestFacts | null> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<TestFacts>(
        `SELECT t.id, t.name, t.campaign_id, c.brand_id, b.name AS brand_name, t.variants FROM campaigns.ab_tests t
           JOIN campaigns.campaigns c ON c.id = t.campaign_id JOIN tenant.brands b ON b.id = c.brand_id WHERE t.id = $1`,
        [testId],
      );
      return rows[0] ?? null;
    });
  }

  private people(tenantId: string, ids: string[]): Promise<Map<string, Person>> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<Person>(`SELECT id, email, first_name, last_name, display_name, company_name, city FROM contacts.contacts WHERE id = ANY($1::uuid[])`, [ids]);
      return new Map(rows.map((row) => [row.id, row]));
    });
  }

  /** The variant's text for a person: {{first_name}} and friends filled in. */
  /** The variant's message for this person: links numbered as written, merge fields filled (WD-391). */
  private textFor(variant: Variant, person: Person | undefined, brand: string): { body: string; targets: string[]; personal: string[] | null } {
    const first = person?.first_name?.trim() || person?.display_name.trim().split(/\s+/)[0] || '';
    const values = { first_name: first, last_name: person?.last_name ?? '', name: person?.display_name ?? '', company: person?.company_name ?? '', city: person?.city ?? '', brand_name: brand };
    const encoded = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, encodeURIComponent(value)]));
    const raw = messageText(variant.content, variant.offer);
    const { body, targets } = personalBody(raw, (text) => renderText(text, values), (url) => renderText(url, encoded));
    const written = linksIn(raw).slice(0, MAX_LINKS);
    // Kept with the message only when a merge field changed an address.
    return { body, targets, personal: targets.some((target, index) => target !== written[index]) ? targets : null };
  }

  private track(tenantId: string, messageId: string, link: number | null): string {
    return `${this.config.apiPublicUrl}/v1/public/ab/${link === null ? 'o' : 'c'}/${signAbToken(this.config.authSecret, tenantId, messageId, link)}`;
  }

  private async sendEmails(tenantId: string, test: TestFacts, messages: Claimed[], now: Date): Promise<number> {
    const setup = await this.database.inTenant(tenantId, async (client) => ({
      config: await this.emailChannels.configRow(client, test.brand_id),
      domain: (await client.query<{ domain: string }>(`SELECT domain FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [test.brand_id])).rows[0]?.domain ?? null,
    }));
    if (!setup.config || !setup.domain) {
      await this.finish(tenantId, messages.map((item) => item.id), 'skipped', 'ab_real_channel_not_set_up');
      return 0;
    }
    const people = await this.people(tenantId, messages.map((item) => item.contact_id).filter((id): id is string => Boolean(id)));
    const ready = messages.filter((item) => item.contact_id && people.get(item.contact_id)?.email);
    const missing = messages.filter((item) => !ready.includes(item));
    if (missing.length) await this.finish(tenantId, missing.map((item) => item.id), 'skipped', 'recipient_address_missing');
    if (!ready.length) return 0;
    const from = `hello@${setup.domain}`;
    const decision = await this.gate.check(
      tenantId,
      {
        brandId: test.brand_id,
        from,
        recipients: ready.map((item) => ({ email: people.get(item.contact_id!)!.email!, contactId: item.contact_id, ref: `ab:${item.id}`, dedupKey: `ab-test:${test.id}` })),
        category: 'promotional',
        hasUnsubscribeLink: true,
        scheduledAt: now.toISOString(),
      },
      'en',
      now,
    );
    let sent = 0;
    for (const [index, item] of ready.entries()) {
      const verdict = decision.recipients[index]!;
      if (!decision.allowed || !verdict.allowed) {
        const wait = decision.allowed ? quietUntil(verdict) : null;
        if (wait) await this.requeue(tenantId, [item.id], wait, 'governor_quiet_hours');
        else await this.finish(tenantId, [item.id], 'skipped', [...decision.reasons, ...verdict.reasons].map((reason) => reason.code).join(', ') || 'refused', verdict.compliance);
        continue;
      }
      const person = people.get(item.contact_id!)!;
      const variant = test.variants.find((v) => v.label === item.variant)!;
      let headers: Awaited<ReturnType<PreferencesService['headersFor']>>;
      try {
        headers = await this.preferences.headersFor(tenantId, person.id, test.brand_id);
      } catch {
        await this.gate.release(tenantId, verdict.governorRef);
        await this.finish(tenantId, [item.id], 'skipped', 'contact_not_in_brand', verdict.compliance);
        continue;
      }
      const unsubscribe = headers['List-Unsubscribe'].replace(/^<|>$/g, '');
      const message = this.textFor(variant, person, test.brand_name);
      const email = abEmail({ body: message.body, targets: message.targets, brand: test.brand_name, unsubscribe, preferences: headers.preferencesUrl, pixel: this.track(tenantId, item.id, null), click: (link) => this.track(tenantId, item.id, link) });
      const subject = renderText(variant.subject || test.name, { first_name: person.first_name ?? '', brand_name: test.brand_name }).slice(0, 300);
      const answer = await this.sends.deliver(setup.config, {
        from: { email: from, name: test.brand_name },
        to: { email: person.email!, name: person.display_name },
        subject,
        html: email.html,
        text: email.text,
        headers: { 'List-Unsubscribe': headers['List-Unsubscribe'], 'List-Unsubscribe-Post': headers['List-Unsubscribe-Post'] },
        metadata: { whin_ab_message_id: item.id, whin_ab_test_id: test.id },
      });
      if (answer.failure) {
        await this.gate.release(tenantId, verdict.governorRef);
        if (answer.failure === 'provider_throttled') await this.requeue(tenantId, [item.id], new Date(now.getTime() + THROTTLE_BACKOFF_MS), 'provider_throttled');
        else await this.finish(tenantId, [item.id], 'failed', answer.failure, verdict.compliance);
        continue;
      }
      sent += 1;
      await this.markSent(tenantId, item, answer.messageId, verdict.compliance, { subject: subject.slice(0, 200), test: test.name.slice(0, 120) }, 'email', message.personal);
    }
    return sent;
  }

  private async sendTexts(tenantId: string, test: TestFacts, messages: Claimed[], now: Date): Promise<number> {
    const people = await this.people(tenantId, messages.map((item) => item.contact_id).filter((id): id is string => Boolean(id)));
    let sent = 0;
    for (const item of messages) {
      const channel = item.channel as 'sms' | 'whatsapp';
      const variant = test.variants.find((v) => v.label === item.variant)!;
      if (!item.contact_id) {
        await this.finish(tenantId, [item.id], 'skipped', 'recipient_address_missing');
        continue;
      }
      const message = this.textFor(variant, people.get(item.contact_id), test.brand_name);
      const text = fillLinks(message.body, (link) => this.track(tenantId, item.id, link));
      let result: Awaited<ReturnType<MessagingSendService['send']>>;
      try {
        result = await this.sender.send(
          tenantId,
          {
            brandId: test.brand_id,
            channel,
            category: channel === 'whatsapp' ? 'marketing' : 'promotional',
            kind: 'campaign',
            contactId: item.contact_id,
            phone: null,
            text,
            language: null,
            template: null,
            dltTemplateId: null,
            campaignId: test.campaign_id,
            deferOutsideWindow: true,
            governorRef: `ab:${item.id}`,
            dedupKey: `ab-test:${test.id}`,
          },
          null,
          'en',
          now,
        );
      } catch (error) {
        await this.finish(tenantId, [item.id], 'failed', (error as { code?: string }).code ?? 'send_failed');
        continue;
      }
      if (result.status === 'deferred' && result.nextAllowedAt) await this.requeue(tenantId, [item.id], new Date(result.nextAllowedAt), 'outside_window');
      else if (result.status === 'blocked') {
        const reasons = result.compliance.reasons.filter((reason) => reason.outcome === 'block').map((reason) => reason.code);
        await this.finish(tenantId, [item.id], 'skipped', reasons.join(', ') || 'blocked', null);
      } else if (result.status === 'failed') await this.finish(tenantId, [item.id], 'failed', result.failure ?? 'failed');
      else {
        sent += 1;
        await this.markSent(tenantId, item, result.providerMessageId, null, { test: test.name.slice(0, 120) }, channel, message.personal);
      }
    }
    return sent;
  }

  private markSent(tenantId: string, item: Claimed, providerId: string | null, compliance: StoredGuardResult | null, summary: Record<string, string>, channel: string, links: string[] | null) {
    return this.database.inTenant(tenantId, async (client) => {
      await client.query(
        `UPDATE experiments.ab_messages SET status = 'sent', reason = NULL, sent_at = now(), provider_message_id = $2, compliance = coalesce($3, compliance), links = $4, updated_at = now() WHERE id = $1`,
        [item.id, providerId, compliance ? JSON.stringify(compliance) : null, links],
      );
      // WhatsApp and SMS write their own timeline entry in MessagingSendService.
      if (item.contact_id && channel === 'email') await this.contactEvents.record(client, { contactId: item.contact_id, type: 'message_sent', channel: 'email', summary, source: 'email' });
    });
  }

  private finish(tenantId: string, ids: string[], status: 'skipped' | 'failed', reason: string, compliance: StoredGuardResult | null = null) {
    return this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE experiments.ab_messages SET status = $2, reason = $3, compliance = coalesce($4, compliance), updated_at = now() WHERE id = ANY($1::uuid[])`, [ids, status, reason.slice(0, 300), compliance ? JSON.stringify(compliance) : null]),
    );
  }

  /** Back to the queue for later (quiet hours, a closed window, a throttled provider): the attempt is not counted. */
  private requeue(tenantId: string, ids: string[], at: Date, reason: string) {
    return this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE experiments.ab_messages SET status = 'queued', reason = $3, due_at = $2, attempts = greatest(attempts - 1, 0), claimed_at = NULL, updated_at = now() WHERE id = ANY($1::uuid[])`, [ids, at, reason]),
    );
  }

  // ------------------------------------------------------------ opens and clicks

  /** The open pixel was loaded: the first open is kept (a person, not a count). */
  async opened(tenantId: string, messageId: string, at = new Date()): Promise<void> {
    await this.database.inTenant(tenantId, (client) => client.query(`UPDATE experiments.ab_messages SET opened_at = coalesce(opened_at, $2), updated_at = now() WHERE id = $1 AND status = 'sent'`, [messageId, at]));
  }

  /** A tracked link was clicked: the first click is kept (it also counts as opened); the address to go to. */
  async clicked(tenantId: string, messageId: string, link: number, at = new Date()): Promise<string | null> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ variants: Variant[]; variant: string; links: string[] | null }>(
        `UPDATE experiments.ab_messages m SET clicked_at = coalesce(m.clicked_at, $2), opened_at = CASE WHEN m.channel = 'email' THEN coalesce(m.opened_at, $2) END, updated_at = now()
           FROM campaigns.ab_tests t WHERE m.id = $1 AND t.id = m.test_id AND m.status = 'sent'
         RETURNING t.variants, m.variant, m.links`,
        [messageId, at],
      );
      const row = rows[0];
      if (!row) return null;
      const variant = row.variants.find((v) => v.label === row.variant);
      if (!variant) return null;
      // The links are numbered on the variant as written (a filled-in https value never forms one); a
      // link with merge fields leads to the address made for this person when it was sent (WD-391).
      const written = linksIn(messageText(variant.content, variant.offer)).slice(0, MAX_LINKS);
      if (link < 0 || link >= written.length) return null;
      return row.links?.[link] ?? written[link]!;
    });
  }
}

/** M20-11: when the person's quiet hours are the only thing refusing an email, the time they end. */
function quietUntil(verdict: { reasons: { code: string }[]; compliance: StoredGuardResult | null }): Date | null {
  if (!verdict.compliance || verdict.reasons.some((reason) => !reason.code.startsWith('compliance:'))) return null;
  if (!verdict.compliance.reasons.some((reason) => reason.code === 'governor_quiet_hours')) return null;
  const move = windowMove(verdict.compliance);
  return move.next && !move.blocked ? move.next : null;
}
