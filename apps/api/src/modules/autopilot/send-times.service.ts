// M17-02: send-time optimisation (WD-220). Keeps a send-time profile per contact and channel
// (predict.send_times), plans each recipient's send time for an optimised send (own best hour →
// the audience's best hour → the chosen time; a control group at the chosen time; the country
// pack's quiet hours always win), and measures the lift: the open rate of the optimised recipients
// against the control group. The email dispatcher (M06-03) calls plan(); reading needs
// analytics:view (figures only) and contacts:view (one person's best time).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { LoadedPack } from '../country-packs/pack-types.js';
import type { CompanyContext } from '../identity/session-context.js';
import { bestHour, emptyHours, liftPoints, PROFILE_DAYS, PROFILE_MAX_AGE_MS, type Planned, planOne, type Profile, type QuietWindow, rateText, STO_CHANNELS, type StoChannel, sumHours, MIN_CONTACT_SAMPLES } from './send-time-rules.js';

export type PlanInput = { sendId: string; channel: StoChannel; category: string; contactIds: string[]; at: Date; now?: Date };

const BATCH = 1000;

@Injectable()
export class SendTimesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * The pack's quiet-hours windows that cover this channel and category (pack data, never
   * hard-coded). CW-5: every matching window applies (law and product policy together), so a send
   * time must sit inside all of them: the strictest wins.
   */
  windowsFor(pack: LoadedPack, channel: string, category: string): QuietWindow[] {
    const out: QuietWindow[] = [];
    for (const rule of pack.rules) {
      if (rule.type !== 'time-window') continue;
      const when = rule.when ?? {};
      if (when.channels && !(when.channels as string[]).includes(channel)) continue;
      if (when.categories && !(when.categories as string[]).includes(category)) continue;
      const params = rule.params as { start: string; end: string; timeZone: string };
      out.push({ start: params.start, end: params.end, timeZone: params.timeZone || pack.timeZone });
    }
    return out;
  }

  private packOf(country: string | null | undefined, fallback: string): LoadedPack | null {
    for (const code of [country, fallback]) {
      if (!code) continue;
      const pack = this.packs.all().get(code.toUpperCase());
      if (pack) return pack;
    }
    return null;
  }

  /** Works out the profiles of these contacts for one channel again (engagements of the last 180 days). */
  async refresh(client: pg.PoolClient, contactIds: string[], channel: StoChannel, now: Date, force = false): Promise<void> {
    for (let index = 0; index < contactIds.length; index += BATCH) {
      const chunk = contactIds.slice(index, index + BATCH);
      // Only real contacts of this company (unknown ids are skipped), and only profiles older than a day.
      const stale = (
        await client.query<{ id: string }>(
          `SELECT u.id FROM unnest($1::uuid[]) u(id) JOIN contacts.contacts c ON c.id = u.id LEFT JOIN predict.send_times s ON s.contact_id = u.id AND s.channel = $2
            WHERE $4 OR s.contact_id IS NULL OR s.computed_at < $3`,
          [chunk, channel, new Date(now.getTime() - PROFILE_MAX_AGE_MS), force],
        )
      ).rows.map((row) => row.id);
      if (!stale.length) continue;
      const since = new Date(now.getTime() - PROFILE_DAYS * 86_400_000);
      const timeZone = (await client.query<{ time_zone: string }>(`SELECT time_zone FROM tenant.companies`)).rows[0]!.time_zone;
      const { rows } = await client.query<{ contact_id: string; hour: number; n: number }>(
        `SELECT contact_id, extract(hour FROM at AT TIME ZONE $5)::int AS hour, count(*)::int AS n FROM (
            -- Email: the mail provider's open and click events of the person's address (machine opens left out, WD-40).
            SELECT c.id AS contact_id, coalesce(e.occurred_at, e.received_at) AS at FROM contacts.contacts c JOIN email.provider_events e ON e.email = c.email
             WHERE $2 = 'email' AND c.id = ANY($1::uuid[]) AND e.type IN ('opened', 'clicked') AND NOT coalesce(e.machine_open, false) AND e.received_at > $3 AND e.received_at <= $4
            UNION ALL
            -- Other channels: opens and clicks on the timeline (push), WhatsApp / SMS reads and replies.
            SELECT contact_id, occurred_at FROM contacts.events
             WHERE $2 <> 'email' AND contact_id = ANY($1::uuid[]) AND channel = $2 AND type IN ('message_opened', 'message_clicked') AND occurred_at > $3 AND occurred_at <= $4
            UNION ALL
            SELECT contact_id, updated_at FROM messaging.messages
             WHERE contact_id = ANY($1::uuid[]) AND channel = $2 AND status = 'read' AND updated_at > $3 AND updated_at <= $4
            UNION ALL
            SELECT contact_id, received_at FROM messaging.inbound_messages
             WHERE contact_id = ANY($1::uuid[]) AND channel = $2 AND received_at > $3 AND received_at <= $4
          ) e GROUP BY 1, 2`,
        [stale, channel, since, now, timeZone],
      );
      const profiles = new Map<string, number[]>(stale.map((id) => [id, emptyHours()]));
      for (const row of rows) profiles.get(row.contact_id)![row.hour] = row.n;
      const ids = [...profiles.keys()];
      const hours = ids.map((id) => `{${profiles.get(id)!.join(',')}}`);
      const samples = ids.map((id) => profiles.get(id)!.reduce((a, b) => a + b, 0));
      const best = ids.map((id) => bestHour(profiles.get(id)!));
      await client.query(
        `INSERT INTO predict.send_times (contact_id, channel, hours, samples, best_hour, computed_at)
         SELECT u.id, $2, u.hours::int[], u.samples, u.best, $6
           FROM unnest($1::uuid[], $3::text[], $4::int[], $5::int[]) AS u(id, hours, samples, best)
         ON CONFLICT (tenant_id, contact_id, channel) DO UPDATE SET hours = excluded.hours, samples = excluded.samples, best_hour = excluded.best_hour, computed_at = excluded.computed_at`,
        [ids, channel, hours, samples, best, now],
      );
    }
  }

  /**
   * Each recipient's send time for an optimised send. Contacts not in the result keep the chosen
   * time. Runs in its own transaction (the profiles are refreshed first).
   */
  async plan(tenantId: string, input: PlanInput): Promise<Map<string, Planned>> {
    const now = input.now ?? new Date();
    return this.database.inTenant(tenantId, async (client) => {
      const settings = (await client.query<{ sto_control_percent: number }>(`SELECT sto_control_percent FROM autopilot.settings`)).rows[0];
      const controlPercent = settings?.sto_control_percent ?? 10;
      const company = (await client.query<{ country: string; time_zone: string }>(`SELECT country, time_zone FROM tenant.companies`)).rows[0]!;
      await this.refresh(client, input.contactIds, input.channel, now);
      const profiles = new Map<string, Profile>();
      const countries = new Map<string, string | null>();
      for (let index = 0; index < input.contactIds.length; index += BATCH) {
        const chunk = input.contactIds.slice(index, index + BATCH);
        const { rows } = await client.query<{ id: string; country: string | null; hours: number[] | null; samples: number | null }>(
          `SELECT c.id, c.country, s.hours, s.samples FROM contacts.contacts c LEFT JOIN predict.send_times s ON s.contact_id = c.id AND s.channel = $2 WHERE c.id = ANY($1::uuid[])`,
          [chunk, input.channel],
        );
        for (const row of rows) {
          countries.set(row.id, row.country);
          if (row.hours) profiles.set(row.id, { hours: row.hours, samples: row.samples ?? 0 });
        }
      }
      const audience = sumHours(profiles.values());
      const windows = new Map<string, QuietWindow[]>();
      const windowsOf = (country: string | null | undefined) => {
        const pack = this.packOf(country, company.country);
        const key = pack?.code ?? '-';
        if (!windows.has(key)) windows.set(key, pack ? this.windowsFor(pack, input.channel, input.category) : []);
        return windows.get(key)!;
      };
      const out = new Map<string, Planned>();
      for (const id of input.contactIds) {
        out.set(id, planOne({ sendId: input.sendId, contactId: id, at: input.at, profile: profiles.get(id), audience, controlPercent, windows: windowsOf(countries.get(id)), timeZone: company.time_zone }));
      }
      return out;
    });
  }

  /** GET /v1/send-times: coverage per channel, the audience-wide best hours, the lift against the control group. */
  async overview(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const facts = (await client.query<{ time_zone: string }>(`SELECT time_zone FROM tenant.companies`)).rows[0]!;
      const controlPercent = (await client.query<{ sto_control_percent: number }>(`SELECT sto_control_percent FROM autopilot.settings`)).rows[0]?.sto_control_percent ?? 10;
      const coverage = (
        await client.query<{ channel: StoChannel; profiles: number; ready: number }>(
          `SELECT channel, count(*)::int AS profiles, count(*) FILTER (WHERE samples >= $1)::int AS ready FROM predict.send_times GROUP BY channel`,
          [MIN_CONTACT_SAMPLES],
        )
      ).rows;
      // The busiest hours of the company's day (profiles are kept in the company's time zone).
      const sums = (await client.query<{ channel: StoChannel; hour: number; n: number }>(`SELECT channel, h.hour - 1 AS hour, sum(h.n)::int AS n FROM predict.send_times, unnest(hours) WITH ORDINALITY h(n, hour) GROUP BY 1, 2`)).rows;
      const channels = STO_CHANNELS.map((channel) => {
        const local = emptyHours();
        for (const row of sums.filter((one) => one.channel === channel)) local[row.hour]! += row.n;
        const found = coverage.find((row) => row.channel === channel);
        return { channel, profiles: found?.profiles ?? 0, ready: found?.ready ?? 0, hours: local, bestHour: bestHour(local) };
      });
      const groups = (
        await client.query<{ grp: string; sent: number; opened: number }>(
          // CW-6: a brand-scoped person (Agency) sees the figures of their brands only.
          `SELECT CASE WHEN m.sto_group = 'control' THEN 'control' ELSE 'optimised' END AS grp, count(*)::int AS sent, count(m.human_opened_at)::int AS opened
             FROM email.send_messages m JOIN email.sends s ON s.id = m.send_id
            WHERE m.sto_group IS NOT NULL AND m.sto_group <> 'default' AND m.sent_at IS NOT NULL AND m.sent_at > $1::timestamptz - interval '90 days'
              AND ($2::uuid[] IS NULL OR s.brand_id = ANY($2::uuid[])) GROUP BY 1`,
          [now, company.brandIds],
        )
      ).rows;
      const group = (name: string) => groups.find((row) => row.grp === name) ?? { sent: 0, opened: 0 };
      const optimised = group('optimised');
      const control = group('control');
      const sends = (
        await client.query<{ id: string; name: string; brand_id: string; started_at: Date | null; o_sent: number; o_opened: number; c_sent: number; c_opened: number; contact: number; segment: number; fallback: number }>(
          `SELECT s.id, s.name, s.brand_id, s.started_at,
                  count(*) FILTER (WHERE m.sto_group IN ('contact', 'segment') AND m.sent_at IS NOT NULL)::int AS o_sent,
                  count(*) FILTER (WHERE m.sto_group IN ('contact', 'segment') AND m.human_opened_at IS NOT NULL)::int AS o_opened,
                  count(*) FILTER (WHERE m.sto_group = 'control' AND m.sent_at IS NOT NULL)::int AS c_sent,
                  count(*) FILTER (WHERE m.sto_group = 'control' AND m.human_opened_at IS NOT NULL)::int AS c_opened,
                  count(*) FILTER (WHERE m.sto_group = 'contact')::int AS contact,
                  count(*) FILTER (WHERE m.sto_group = 'segment')::int AS segment,
                  count(*) FILTER (WHERE m.sto_group = 'default')::int AS fallback
             FROM email.sends s JOIN email.send_messages m ON m.send_id = s.id
            WHERE s.sto AND m.sto_group IS NOT NULL AND ($1::uuid[] IS NULL OR s.brand_id = ANY($1::uuid[]))
            GROUP BY s.id ORDER BY s.started_at DESC NULLS LAST LIMIT 10`,
          [company.brandIds],
        )
      ).rows;
      return {
        controlPercent,
        timeZone: facts.time_zone,
        channels,
        lift: {
          optimised: { ...optimised, rate: rateText(optimised.opened, optimised.sent) },
          control: { ...control, rate: rateText(control.opened, control.sent) },
          points: liftPoints(optimised, control),
        },
        sends: sends.map((row) => ({
          id: row.id,
          name: row.name,
          startedAt: row.started_at?.toISOString() ?? null,
          groups: { contact: row.contact, segment: row.segment, default: row.fallback },
          optimised: { sent: row.o_sent, opened: row.o_opened, rate: rateText(row.o_opened, row.o_sent) },
          control: { sent: row.c_sent, opened: row.c_opened, rate: rateText(row.c_opened, row.c_sent) },
          points: liftPoints({ sent: row.o_sent, opened: row.o_opened }, { sent: row.c_sent, opened: row.c_opened }),
        })),
      };
    });
  }

  /** GET /v1/send-times/contacts/:id: the person's best hour per channel (company time zone), or the reason there is none. */
  async ofContact(company: CompanyContext, contactId: string, now = new Date()) {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      // CW-4: an erased or merged contact has no profile to show, and reading never rebuilds one.
      const contact = (await client.query<{ id: string; brand_ids: string[] }>(`SELECT id, brand_ids FROM contacts.contacts WHERE id = $1 AND erased_at IS NULL AND merged_into IS NULL`, [contactId])).rows[0];
      if (!contact || (company.brandIds !== null && !contact.brand_ids.some((id) => company.brandIds!.includes(id)))) throw ApiError.notFound();
      for (const channel of STO_CHANNELS) await this.refresh(client, [contactId], channel, now);
      const facts = (await client.query<{ time_zone: string }>(`SELECT time_zone FROM tenant.companies`)).rows[0]!;
      const rows = (await client.query<{ channel: StoChannel; samples: number; best_hour: number | null }>(`SELECT channel, samples, best_hour FROM predict.send_times WHERE contact_id = $1`, [contactId])).rows;
      return {
        timeZone: facts.time_zone,
        items: STO_CHANNELS.map((channel) => {
          const row = rows.find((one) => one.channel === channel);
          const own = row && row.samples >= MIN_CONTACT_SAMPLES && row.best_hour !== null;
          return { channel, samples: row?.samples ?? 0, source: own ? 'contact' : 'audience', localHour: own ? row!.best_hour : null };
        }),
      };
    });
  }

  /** PATCH /v1/send-times/settings { controlPercent } (autopilot:configure). */
  async updateSettings(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['controlPercent']);
    const value = input.controlPercent;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 50) throw ApiError.invalidFields([{ field: 'controlPercent', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<{ sto_control_percent: number }>(`SELECT sto_control_percent FROM autopilot.settings`)).rows[0]?.sto_control_percent ?? 10;
      await client.query(
        `INSERT INTO autopilot.settings (tenant_id, sto_control_percent, updated_by, updated_at) VALUES (app.current_tenant_id(), $1, $2, now())
         ON CONFLICT (tenant_id) DO UPDATE SET sto_control_percent = excluded.sto_control_percent, updated_by = excluded.updated_by, updated_at = now()`,
        [value, company.userId],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'send_time_settings', label: 'Send-time optimisation' }, before: { controlPercent: before }, after: { controlPercent: value } });
      return { controlPercent: value };
    });
  }
}

