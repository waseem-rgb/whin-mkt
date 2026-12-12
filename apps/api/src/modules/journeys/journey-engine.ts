// M09-04: the journey engine. Runs inside the API every few seconds (never under tests: they call
// tick / runCompany with their own clock). For each company with work:
// 1. steps left "running" by a stopped process: a send is never sent again (failed, interrupted,
//    its message row closed as interrupted, the contact moves on); any other step runs again, but a
//    notify / create task / webhook step that had already started acting is not repeated;
// 2. the outbox (journeys.events, filled by database triggers in the same transaction as what
//    happened, once per source id): the contact is found, goals are checked, and each live
//    journey whose trigger matches enrols the contact (re-entry rules; one active enrolment per
//    journey and contact; every decision in the trigger log);
// 3. date triggers (birthday, anniversary…) once per local day after the trigger's time;
// 4. due steps of live journeys are claimed with FOR UPDATE SKIP LOCKED (two ticks never take
//    the same step), run, and finished in one transaction that also creates the next step
//    (unique per enrolment and step). Provider-side failures are retried with back-off; a
//    closed promotional window moves the step to its next opening; a blocked send moves on.
// Paused journeys keep their enrolments: their steps wait and run once the journey is resumed.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { EXTERNAL_TYPES, JourneyActions, type StepContext, type StepResult } from './journey-actions.js';
import { type Definition, evaluate, isUuid, localDate, nextNode, nodeOf, parseDefinition, SEND_TYPES, triggerMatches, zoneOffsetMinutes } from './journey-definition.js';
import { loadFacts } from './journey-facts.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';
import { registerSubscriber } from '../../eventlog/eventlog.service.js';

export const TICK_SECONDS = 5;
/** Tries of a step that fails on the provider's side: the first and 3 retries (1, 5 and 30 minutes later). */
export const MAX_ATTEMPTS = 4;
export const BACKOFF_MINUTES = [1, 5, 30] as const;
/** A step claimed longer ago than this was interrupted. */
export const INTERRUPTED_AFTER_MS = 10 * 60_000;
const EVENT_BATCH = 200;
const STEP_BATCH = 100;

export type JourneyRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  name: string;
  status: string;
  live_version: number | null;
  latest_version: number;
  trigger_kind: string | null;
  date_checked_on: string | null;
  created_by: string | null;
};
type EventRow = { id: string; source: string; source_id: string; type: string; contact_id: string | null; email: string | null; data: Record<string, unknown>; occurred_at: Date };
export type StepRow = { id: string; enrolment_id: string; journey_id: string; version: number; node_id: string; node_type: string; status: string; due_at: Date; attempts: number; detail: Record<string, unknown> };
export type EnrolOutcome = 'enrolled' | 'already_in' | 'not_again' | 'too_soon' | 'contact_not_active' | 'not_brand_contact' | 'no_contact' | /* M27-02 */ 'other_arm';
/** M27-02: journey tests (the Experiments module plugs in; no import of it here). */
export type JourneyTests = {
  route(client: pg.PoolClient, journeyId: string, contactId: string): Promise<{ testId: string; arm: number; own: boolean } | null>;
  exposed(client: pg.PoolClient, testId: string, arm: number, contactId: string, now: Date): Promise<void>;
};
export type TickResult = { events: number; enrolled: number; steps: number };

@Injectable()
export class JourneyEngine implements OnModuleInit {
  private readonly logger = new Logger('Journeys');
  /** Published versions never change: their definitions are kept here. */
  private readonly definitions = new Map<string, Definition>();
  private tests: JourneyTests | null = null;

  /** M27-02: a running journey test enters each person only in their own arm. */
  useTests(tests: JourneyTests): void {
    this.tests = tests;
  }

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JourneyActions) private readonly actions: JourneyActions,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'journeys.run', everyMs: TICK_SECONDS * 1000, firstAfterMs: 6_000, run: () => this.tick() });
    // M19-03: journeys read the contact timeline's events through the event log. The database
    // trigger on the timeline stays as the fast path; the same event captured twice is kept once.
    registerSubscriber({
      name: 'journeys',
      handle: async (event, client) => {
        const id = event.properties.timelineEvent;
        if (typeof id !== 'string' || !isUuid(id)) return;
        await client.query('SELECT journeys.capture_contact_event(e) FROM contacts.events e WHERE e.id = $1', [id]);
      },
    });
  }

  /** One run for every company with work (the test hook: tests call it with their clock). */
  async tick(now = new Date()): Promise<TickResult> {
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ id: string }>('SELECT journeys.companies_with_work($1) AS id', [now])).rows);
    const total: TickResult = { events: 0, enrolled: 0, steps: 0 };
    for (const { id } of rows) {
      const result = await this.runCompany(id, now);
      total.events += result.events;
      total.enrolled += result.enrolled;
      total.steps += result.steps;
    }
    return total;
  }

  async runCompany(tenantId: string, now = new Date(), options: { maxSteps?: number; journeyIds?: string[] } = {}): Promise<TickResult> {
    // journeyIds (tests only): other journeys are left alone, so a test never runs the sample journeys.
    const only = options.journeyIds ?? null;
    await this.recoverInterrupted(tenantId, now);
    const events = await this.processEvents(tenantId, now, only);
    const dated = await this.runDateTriggers(tenantId, now, only);
    const steps = await this.runDueSteps(tenantId, now, options.maxSteps ?? 5000, only);
    return { events: events.events, enrolled: events.enrolled + dated, steps };
  }

  // ------------------------------------------------------------ definitions

  async definition(client: pg.PoolClient, journeyId: string, version: number): Promise<Definition> {
    const key = `${journeyId}:${version}`;
    const cached = this.definitions.get(key);
    if (cached) return cached;
    const { rows } = await client.query<{ definition: unknown; published_at: Date | null }>('SELECT definition, published_at FROM journeys.versions WHERE journey_id = $1 AND version = $2', [journeyId, version]);
    const definition = parseDefinition(rows[0]?.definition ?? {}, false).definition;
    if (rows[0]?.published_at) this.definitions.set(key, definition);
    return definition;
  }

  // ------------------------------------------------------------ enrolment

  /**
   * Puts a contact into a journey's live version (the caller's transaction): the contact must be
   * active and one of the brand's; re-entry rules apply; at most one active enrolment per journey
   * and contact (the database refuses a second one). The first step is due at once.
   */
  async enrol(
    client: pg.PoolClient,
    journey: Pick<JourneyRow, 'id' | 'brand_id' | 'name' | 'live_version'>,
    contactId: string,
    input: { source: 'event' | 'date' | 'manual' | 'api'; eventId: string | null; by: string; now: Date },
  ): Promise<{ outcome: EnrolOutcome; enrolmentId: string | null }> {
    const version = journey.live_version!;
    const definition = await this.definition(client, journey.id, version);
    const log = async (outcome: EnrolOutcome, enrolmentId: string | null = null) => {
      if (input.eventId) {
        await client.query('INSERT INTO journeys.trigger_log (journey_id, event_id, contact_id, outcome, enrolment_id, version, at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING', [
          journey.id,
          input.eventId,
          contactId,
          outcome,
          enrolmentId,
          version,
          input.now,
        ]);
      }
      return { outcome, enrolmentId };
    };
    const contact = (await client.query<{ brand_ids: string[]; status: string; erased_at: Date | null; merged_into: string | null; display_name: string }>('SELECT brand_ids, status, erased_at, merged_into, display_name FROM contacts.contacts WHERE id = $1', [contactId])).rows[0];
    if (!contact || contact.status !== 'active' || contact.erased_at || contact.merged_into) return log('contact_not_active');
    if (!contact.brand_ids.includes(journey.brand_id)) return log('not_brand_contact');
    // M27-02: in a running journey test the person enters only their own arm's journey.
    const routed = this.tests ? await this.tests.route(client, journey.id, contactId) : null;
    if (routed && !routed.own) return log('other_arm');
    const past = (await client.query<{ active: number; total: number; last: Date | null }>(
      `SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*)::int AS total, max(entered_at) AS last FROM journeys.enrolments WHERE journey_id = $1 AND contact_id = $2`,
      [journey.id, contactId],
    )).rows[0]!;
    if (past.active > 0) return log('already_in');
    if (definition.entry.reEntry === 'never' && past.total > 0) return log('not_again');
    if (definition.entry.reEntry === 'after_days' && past.last && past.last.getTime() > input.now.getTime() - (definition.entry.days ?? 1) * 86_400_000) return log('too_soon');
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO journeys.enrolments (journey_id, version, contact_id, source, event_id, current_node, entered_by_name, entered_at, updated_at, status, finished_at, exit_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, CASE WHEN $6::text IS NULL THEN 'completed' ELSE 'active' END, CASE WHEN $6::text IS NULL THEN $8::timestamptz END, CASE WHEN $6::text IS NULL THEN 'no_steps' END)
       ON CONFLICT (journey_id, contact_id) WHERE status = 'active' DO NOTHING RETURNING id`,
      [journey.id, version, contactId, input.source, input.eventId, definition.start, input.by.slice(0, 200), input.now],
    );
    const id = inserted.rows[0]?.id;
    if (!id) return log('already_in');
    if (definition.start) {
      const start = nodeOf(definition, definition.start)!;
      await client.query('INSERT INTO journeys.steps (enrolment_id, journey_id, version, node_id, node_type, due_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING', [id, journey.id, version, start.id, start.type, input.now]);
    }
    await this.audit.record(client, {
      action: 'create',
      ...(input.source === 'manual' ? {} : { actor: SYSTEM }),
      record: { type: 'journey_enrolment', id, label: journey.name },
      after: { journeyId: journey.id, version, contactId, source: input.source },
    });
    if (routed) await this.tests!.exposed(client, routed.testId, routed.arm, contactId, input.now);
    return log('enrolled', id);
  }

  /** Ends an enrolment (goal met, exit step, stopped…): its waiting steps are skipped. */
  async finishEnrolment(client: pg.PoolClient, enrolmentId: string, status: 'completed' | 'goal_met' | 'exited' | 'stopped', reason: string, now: Date): Promise<boolean> {
    const { rowCount } = await client.query(`UPDATE journeys.enrolments SET status = $2, exit_reason = $3, finished_at = $4, updated_at = $4 WHERE id = $1 AND status = 'active'`, [enrolmentId, status, reason, now]);
    if (!rowCount) return false;
    await client.query(`UPDATE journeys.steps SET status = 'skipped', outcome = $2, finished_at = $3, updated_at = $3 WHERE enrolment_id = $1 AND status = 'pending'`, [enrolmentId, reason, now]);
    return true;
  }

  // ------------------------------------------------------------ 1. interrupted steps

  private async recoverInterrupted(tenantId: string, now: Date): Promise<void> {
    const stale = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<StepRow>(`SELECT * FROM journeys.steps WHERE status = 'running' AND claimed_at < $1 ORDER BY claimed_at LIMIT 500`, [new Date(now.getTime() - INTERRUPTED_AFTER_MS)])).rows,
    );
    for (const step of stale) {
      if ((SEND_TYPES as readonly string[]).includes(step.node_type)) {
        // The message may have gone out: never sent again; the contact moves on (WD-93).
        const ctx = await this.context(tenantId, step);
        await this.database.inTenant(tenantId, async (client) => {
          const locked = await client.query(`SELECT 1 FROM journeys.steps WHERE id = $1 AND status = 'running' FOR UPDATE`, [step.id]);
          if (!locked.rowCount) return;
          // Its message row (if one was made) is closed as interrupted: it may have gone out (CW-3).
          await client.query(`UPDATE journeys.messages SET status = 'interrupted', updated_at = $2 WHERE step_id = $1 AND status = 'sending'`, [step.id, now]);
          if (!ctx) {
            await client.query(`UPDATE journeys.steps SET status = 'failed', outcome = 'interrupted', finished_at = $2, updated_at = $2 WHERE id = $1`, [step.id, now]);
            return;
          }
          await this.finish(client, ctx, { ...step, attempts: MAX_ATTEMPTS }, { status: 'failed', outcome: 'interrupted' }, now);
        });
      } else {
        // Run again. Notify, create task and webhook steps check their own execution row first
        // (journeys.step_effects): one cut off while acting is closed as interrupted, never repeated.
        await this.database.inTenant(tenantId, (client) => client.query(`UPDATE journeys.steps SET status = 'pending', due_at = $2, claimed_at = NULL, updated_at = $2 WHERE id = $1 AND status = 'running'`, [step.id, now]));
      }
    }
  }

  // ------------------------------------------------------------ 2. the outbox

  private async processEvents(tenantId: string, now: Date, only: string[] | null): Promise<{ events: number; enrolled: number }> {
    let events = 0;
    let enrolled = 0;
    for (let round = 0; round < 50; round++) {
      const result = await this.database.inTenant(tenantId, async (client) => {
        const { rows } = await client.query<EventRow>(`SELECT * FROM journeys.events WHERE processed_at IS NULL ORDER BY received_at, id LIMIT ${EVENT_BATCH} FOR UPDATE SKIP LOCKED`);
        if (!rows.length) return { events: 0, enrolled: 0 };
        const live = (await client.query<JourneyRow>(`SELECT * FROM journeys.journeys WHERE status = 'live' AND trigger_kind NOT IN ('date', 'manual') AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[]))`, [only])).rows;
        let made = 0;
        for (const event of rows) {
          await client.query('SAVEPOINT journey_event');
          try {
            made += await this.handleEvent(client, event, live, now);
            await client.query('RELEASE SAVEPOINT journey_event');
          } catch (error) {
            await client.query('ROLLBACK TO SAVEPOINT journey_event');
            this.logger.warn(`Journey event ${event.id} not applied (${(error as Error).name})`);
          }
          await client.query('UPDATE journeys.events SET processed_at = $2 WHERE id = $1', [event.id, now]);
        }
        return { events: rows.length, enrolled: made };
      });
      events += result.events;
      enrolled += result.enrolled;
      if (result.events < EVENT_BATCH) break;
    }
    return { events, enrolled };
  }

  private async handleEvent(client: pg.PoolClient, event: EventRow, live: JourneyRow[], now: Date): Promise<number> {
    const contactId = event.contact_id ?? (await this.contactFor(client, event));
    if (contactId && !event.contact_id) await client.query('UPDATE journeys.events SET contact_id = $2 WHERE id = $1', [event.id, contactId]);
    if (contactId) await this.checkGoals(client, contactId, now);
    let made = 0;
    for (const journey of live) {
      const definition = await this.definition(client, journey.id, journey.live_version!);
      if (!triggerMatches(definition.trigger, { type: event.type, data: event.data })) continue;
      if (!contactId) {
        await client.query('INSERT INTO journeys.trigger_log (journey_id, event_id, contact_id, outcome, version, at) VALUES ($1, $2, NULL, $3, $4, $5) ON CONFLICT DO NOTHING', [journey.id, event.id, 'no_contact', journey.live_version, now]);
        continue;
      }
      const result = await this.enrol(client, journey, contactId, { source: 'event', eventId: event.id, by: 'Trigger', now });
      if (result.outcome === 'enrolled') made++;
    }
    return made;
  }

  /**
   * The contact an event is about: given; else the address of an email event; else, for WHIN-Finance
   * and WHIN-CRM events (WD-97), our contact id they carry, their email, or the CRM's contact id.
   */
  private async contactFor(client: pg.PoolClient, event: EventRow): Promise<string | null> {
    const byEmail = async (email: unknown) =>
      typeof email === 'string' && email.includes('@')
        ? ((await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE email = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL LIMIT 1`, [email.trim().toLowerCase()])).rows[0]?.id ?? null)
        : null;
    if (event.email) return byEmail(event.email);
    const data = event.data;
    for (const key of ['marketingContactId', 'contactRef']) {
      if (isUuid(data[key])) {
        const found = await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE id = $1 AND status = 'active' AND erased_at IS NULL`, [data[key]]);
        if (found.rows[0]) return found.rows[0].id;
      }
    }
    if (isUuid(data.marketingLeadId)) {
      const lead = await client.query<{ contact_id: string | null }>('SELECT contact_id FROM pipeline.records WHERE id = $1', [data.marketingLeadId]);
      if (lead.rows[0]?.contact_id) return lead.rows[0].contact_id;
    }
    const email = await byEmail(data.email ?? data.customerEmail);
    if (email) return email;
    if (event.type === 'crm_stage_changed' && typeof data.contactId === 'string') {
      return (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE crm_id = $1 AND status = 'active' AND erased_at IS NULL LIMIT 1`, [data.contactId])).rows[0]?.id ?? null;
    }
    return null;
  }

  /** Goals of the contact's active enrolments: a goal met ends the enrolment (goal_met). */
  private async checkGoals(client: pg.PoolClient, contactId: string, now: Date): Promise<void> {
    const active = await client.query<{ id: string; journey_id: string; version: number; entered_at: Date; brand_id: string }>(
      `SELECT e.id, e.journey_id, e.version, e.entered_at, j.brand_id FROM journeys.enrolments e JOIN journeys.journeys j ON j.id = e.journey_id WHERE e.contact_id = $1 AND e.status = 'active'`,
      [contactId],
    );
    for (const enrolment of active.rows) {
      const definition = await this.definition(client, enrolment.journey_id, enrolment.version);
      if (!definition.goal) continue;
      const facts = await loadFacts(client, contactId, enrolment.entered_at, enrolment.brand_id);
      if (evaluate(definition.goal.condition, facts)) await this.finishEnrolment(client, enrolment.id, 'goal_met', 'goal_met', now);
    }
  }

  // ------------------------------------------------------------ 3. date triggers

  /**
   * Once per company-local day, after the trigger's time: contacts of the brand whose date field
   * (YYYY-MM-DD, the year ignored) falls `offsetDays` from today (−3: three days before). A 29
   * February date counts on 28 February in other years (WD-97). Each contact once per day.
   */
  private async runDateTriggers(tenantId: string, now: Date, only: string[] | null): Promise<number> {
    const setup = await this.database.inTenant(tenantId, async (client) => ({
      timeZone: (await client.query<{ time_zone: string }>(`SELECT time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]?.time_zone ?? 'UTC',
      journeys: (await client.query<JourneyRow>(`SELECT * FROM journeys.journeys WHERE status = 'live' AND trigger_kind = 'date' AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[]))`, [only])).rows,
    }));
    let made = 0;
    const today = localDate(now, setup.timeZone);
    for (const journey of setup.journeys) {
      if (journey.date_checked_on && String(journey.date_checked_on).slice(0, 10) >= today) continue;
      made += await this.database.inTenant(tenantId, async (client) => {
        const locked = (await client.query<JourneyRow>(`SELECT * FROM journeys.journeys WHERE id = $1 AND status = 'live' FOR UPDATE`, [journey.id])).rows[0];
        if (!locked || (locked.date_checked_on && String(locked.date_checked_on).slice(0, 10) >= today)) return 0;
        const definition = await this.definition(client, journey.id, locked.live_version!);
        const trigger = definition.trigger;
        const [hours, minutes] = (trigger.time ?? '10:00').split(':').map(Number) as [number, number];
        const localMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + zoneOffsetMinutes(now, setup.timeZone) + 1440) % 1440;
        if (localMinutes < hours * 60 + minutes) return 0;
        const target = new Date(`${today}T12:00:00Z`);
        target.setUTCDate(target.getUTCDate() - (trigger.offsetDays ?? 0));
        const monthDay = target.toISOString().slice(5, 10);
        const leapFallback = monthDay === '02-28' && !isLeap(target.getUTCFullYear());
        const contacts = await client.query<{ id: string }>(
          `SELECT id FROM contacts.contacts WHERE $1::uuid = ANY(brand_ids) AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL
              AND custom->>$2 ~ '^\\d{4}-\\d{2}-\\d{2}$' AND (substr(custom->>$2, 6, 5) = $3 OR ($4 AND substr(custom->>$2, 6, 5) = '02-29'))`,
          [locked.brand_id, trigger.field, monthDay, leapFallback],
        );
        let count = 0;
        for (const contact of contacts.rows) {
          const event = await client.query<{ id: string }>(
            `INSERT INTO journeys.events (source, source_id, type, contact_id, data, occurred_at, processed_at) VALUES ('date', $1, 'date', $2, $3, $4, $4) ON CONFLICT DO NOTHING RETURNING id`,
            [`${journey.id}:${contact.id}:${today}`, contact.id, JSON.stringify({ field: trigger.field, day: today }), now],
          );
          if (!event.rows[0]) continue;
          const result = await this.enrol(client, locked, contact.id, { source: 'date', eventId: event.rows[0].id, by: 'Date trigger', now });
          if (result.outcome === 'enrolled') count++;
        }
        await client.query('UPDATE journeys.journeys SET date_checked_on = $2 WHERE id = $1', [journey.id, today]);
        return count;
      });
    }
    return made;
  }

  // ------------------------------------------------------------ 4. due steps

  private async runDueSteps(tenantId: string, now: Date, maxSteps: number, only: string[] | null): Promise<number> {
    let done = 0;
    while (done < maxSteps) {
      const claimed = await this.claim(tenantId, now, Math.min(STEP_BATCH, maxSteps - done), only);
      if (!claimed.length) break;
      for (const step of claimed) {
        try {
          await this.runStep(tenantId, step, now);
        } catch (error) {
          // Left "running": the interrupted-step rule picks it up later.
          this.logger.warn(`Journey step ${step.id} failed to run (${(error as Error).name})`);
        }
      }
      done += claimed.length;
    }
    return done;
  }

  /** Due steps of live journeys: pending → running, one more attempt. Locked rows are left to the other run. */
  claim(tenantId: string, now: Date, limit: number, only: string[] | null = null): Promise<StepRow[]> {
    return this.database.inTenant(tenantId, async (client) =>
      (
        await client.query<StepRow>(
          `WITH picked AS MATERIALIZED (
             SELECT s.id FROM journeys.steps s JOIN journeys.journeys j ON j.id = s.journey_id
              WHERE s.status = 'pending' AND s.due_at <= $1 AND j.status = 'live' AND ($3::uuid[] IS NULL OR j.id = ANY($3::uuid[]))
              ORDER BY s.due_at, s.id LIMIT $2 FOR UPDATE OF s SKIP LOCKED)
           UPDATE journeys.steps s SET status = 'running', attempts = s.attempts + 1, claimed_at = $1, updated_at = $1
             FROM picked WHERE s.id = picked.id
           RETURNING s.*`,
          [now, limit, only],
        )
      ).rows,
    );
  }

  async context(tenantId: string, step: StepRow): Promise<StepContext | null> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; name: string; brand_id: string; brand_name: string; created_by: string | null; contact_id: string; entered_at: Date; version: number; time_zone: string; country: string }>(
        `SELECT j.id, j.name, j.brand_id, b.name AS brand_name, j.created_by, e.contact_id, e.entered_at, e.version, c.time_zone, c.country
           FROM journeys.enrolments e JOIN journeys.journeys j ON j.id = e.journey_id JOIN tenant.brands b ON b.id = j.brand_id
           JOIN tenant.companies c ON c.id = j.tenant_id WHERE e.id = $1`,
        [step.enrolment_id],
      );
      const row = rows[0];
      if (!row) return null;
      const definition = await this.definition(client, row.id, row.version);
      const node = nodeOf(definition, step.node_id);
      if (!node) return null;
      return {
        tenantId,
        journey: { id: row.id, name: row.name, brand_id: row.brand_id, brand_name: row.brand_name, created_by: row.created_by },
        enrolment: { id: step.enrolment_id, contact_id: row.contact_id, entered_at: row.entered_at, version: row.version },
        step: { id: step.id, node_id: step.node_id, attempts: step.attempts },
        node,
        definition,
        company: { timeZone: row.time_zone, country: row.country },
      };
    });
  }

  async runStep(tenantId: string, step: StepRow, now: Date): Promise<void> {
    const ctx = await this.context(tenantId, step);
    if (!ctx) {
      await this.database.inTenant(tenantId, (client) => client.query(`UPDATE journeys.steps SET status = 'failed', outcome = 'step_missing', finished_at = $2, updated_at = $2 WHERE id = $1`, [step.id, now]));
      return;
    }
    // The goal, before anything else happens to the contact.
    if (ctx.definition.goal) {
      const met = await this.database.inTenant(tenantId, async (client) => evaluate(ctx.definition.goal!.condition, await loadFacts(client, ctx.enrolment.contact_id, ctx.enrolment.entered_at, ctx.journey.brand_id)));
      if (met) {
        await this.database.inTenant(tenantId, async (client) => {
          await client.query(`UPDATE journeys.steps SET status = 'skipped', outcome = 'goal_met', finished_at = $2, updated_at = $2 WHERE id = $1 AND status = 'running'`, [step.id, now]);
          await this.finishEnrolment(client, step.enrolment_id, 'goal_met', 'goal_met', now);
        });
        return;
      }
    }
    let result: StepResult | null = null;
    if (ctx.node.type === 'wait' && typeof step.detail?.until === 'string') {
      // The wait has ended (this is its second run).
      result = { status: 'done', outcome: 'waited', detail: step.detail };
    } else if (EXTERNAL_TYPES.has(ctx.node.type)) {
      const active = await this.database.inTenant(tenantId, async (client) => (await client.query<{ status: string }>('SELECT status FROM journeys.enrolments WHERE id = $1', [step.enrolment_id])).rows[0]?.status === 'active');
      if (active) {
        try {
          result = await this.actions.external(ctx, now);
        } catch (error) {
          result = { status: 'failed', outcome: error instanceof ApiError ? error.code : 'step_error', retry: true };
        }
      }
    }
    await this.database.inTenant(tenantId, async (client) => {
      const enrolment = (await client.query<{ status: string }>('SELECT status FROM journeys.enrolments WHERE id = $1 FOR UPDATE', [step.enrolment_id])).rows[0];
      if (enrolment?.status !== 'active') {
        await client.query(`UPDATE journeys.steps SET status = 'skipped', outcome = 'enrolment_ended', finished_at = $2, updated_at = $2 WHERE id = $1 AND status = 'running'`, [step.id, now]);
        return;
      }
      if (!result) {
        await client.query('SAVEPOINT journey_step');
        try {
          result = await this.actions.internal(client, ctx, now);
          await client.query('RELEASE SAVEPOINT journey_step');
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT journey_step');
          result = { status: 'failed', outcome: error instanceof ApiError ? error.code : 'step_error', retry: true };
        }
      }
      await this.finish(client, ctx, step, result, now);
    });
  }

  /** The step's result, and the next step (once: unique per enrolment and step) or the enrolment's end. */
  private async finish(client: pg.PoolClient, ctx: StepContext, step: StepRow, result: StepResult, now: Date): Promise<void> {
    const detail = JSON.stringify(result.detail ?? {});
    if (result.deferUntil) {
      await client.query(`UPDATE journeys.steps SET status = 'pending', due_at = $2, attempts = greatest(attempts - 1, 0), claimed_at = NULL, outcome = $3, detail = $4, updated_at = $5 WHERE id = $1`, [step.id, result.deferUntil, result.outcome, detail, now]);
      return;
    }
    if (result.retry && step.attempts < MAX_ATTEMPTS) {
      const wait = BACKOFF_MINUTES[Math.min(step.attempts - 1, BACKOFF_MINUTES.length - 1)]!;
      await client.query(`UPDATE journeys.steps SET status = 'pending', due_at = $2, claimed_at = NULL, outcome = $3, detail = $4, updated_at = $5 WHERE id = $1`, [step.id, new Date(now.getTime() + wait * 60_000), result.outcome, JSON.stringify({ ...(result.detail ?? {}), retry: step.attempts }), now]);
      return;
    }
    const next = result.end ? null : nextNode(ctx.definition, ctx.node.id, result.branch);
    await client.query(`UPDATE journeys.steps SET status = $2, outcome = $3, detail = $4, next_node = $5, finished_at = $6, updated_at = $6 WHERE id = $1`, [step.id, result.status, result.outcome.slice(0, 200), detail, next, now]);
    if (result.end === 'exited') {
      await this.finishEnrolment(client, step.enrolment_id, 'exited', 'exit_step', now);
      return;
    }
    if (!next) {
      await this.finishEnrolment(client, step.enrolment_id, 'completed', 'completed', now);
      return;
    }
    const node = nodeOf(ctx.definition, next)!;
    await client.query('INSERT INTO journeys.steps (enrolment_id, journey_id, version, node_id, node_type, due_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING', [step.enrolment_id, ctx.journey.id, ctx.enrolment.version, node.id, node.type, result.nextDueAt ?? now]);
    await client.query('UPDATE journeys.enrolments SET current_node = $2, updated_at = $3 WHERE id = $1', [step.enrolment_id, next, now]);
  }
}

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
