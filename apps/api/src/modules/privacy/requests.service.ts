import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import type { Language } from '../../errors/messages.js';
import { buildEmail, type EmailMessage, MAILER, type Mailer } from '../identity/mailer.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { ConsentService } from '../contacts/consent.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, objectWithOnly, PURPOSES } from '../contacts/contact-input.js';
import { addTombstones, ERASED_EMAIL } from '../contacts/tombstones.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { privacyOf } from '../country-packs/pack-types.js';
import type { CompanyContext } from '../identity/session-context.js';
import type { RequestTypeDefinition } from '../inbox/inbox-types.js';
import { InboxService } from '../inbox/inbox.service.js';
import { renderExportHtml } from './export-html.js';
import { eraseCdpData } from '../cdp/ingest.service.js';
import { eraseHubData } from '../integrations/hub/hub-records.service.js';
import { PdfRenderer } from './pdf-renderer.js';
import { b64ToUuid, uuidToB64 } from './preferences.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';
import { EventLogService } from '../../eventlog/eventlog.service.js';
import { erasureNeedles, eraseFromStudio } from '../studio/studio-erasure.js';

export const REQUEST_TYPES = ['access', 'correction', 'erasure', 'objection', 'withdrawal'] as const;
export type RightsRequestType = (typeof REQUEST_TYPES)[number];
export const RECEIVED_VIA = ['email', 'phone', 'in_person', 'letter', 'preference_page', 'other'] as const;
export const REQUEST_STATES = ['awaiting_confirmation', 'needs_identity_check', 'new', 'in_progress', 'completed', 'rejected'] as const;
/** MF-4 (WD-25): a request from a preference link is acted on only once the person confirmed it (or staff checked who they are). */
export const UNCONFIRMED_STATES = ['awaiting_confirmation', 'needs_identity_check'] as const;
const OPEN_STATES = `('awaiting_confirmation', 'needs_identity_check', 'new', 'in_progress')`;
/** How long the confirmation link emailed to the person works. */
export const CONFIRM_HOURS = 24;
export type RequestState = (typeof REQUEST_STATES)[number];

/** Days before the due date when a request is "due soon" (and gets an Inbox item). */
export const DUE_SOON_DAYS = 3;
export const PRIVACY_DUE_TYPE = 'privacy.request-due';
/** The word typed to confirm an erasure (the same in every language: it is shown to be copied). */
export const ERASE_CONFIRM_WORD = 'ERASE';

export type RightsRequest = {
  id: string;
  number: number;
  contact: { id: string; displayName: string; erased: boolean };
  type: RightsRequestType;
  receivedVia: (typeof RECEIVED_VIA)[number];
  details: string | null;
  status: RequestState;
  outcome: string | null;
  receivedAt: string;
  /** Empty until the person confirmed the request (the clock starts then). */
  dueOn: string | null;
  due: 'not_started' | 'overdue' | 'due_soon' | 'on_time' | 'closed';
  confirmedAt: string | null;
  completedAt: string | null;
  acknowledgedAt: string | null;
  inboxRequestId: string | null;
  recordedBy: string | null;
  sample: boolean;
};
export type RequestHistory = { event: string; note: string | null; actor: string | null; at: string };

type Row = {
  id: string;
  seq: string;
  contact_id: string;
  display_name: string;
  erased_at: Date | null;
  type: RightsRequestType;
  received_via: RightsRequest['receivedVia'];
  details: string | null;
  status: RequestState;
  outcome: string | null;
  received_at: Date;
  due_on: string | null;
  due: RightsRequest['due'];
  confirmed_at: Date | null;
  completed_at: Date | null;
  acknowledged_at: Date | null;
  inbox_request_id: string | null;
  recorded_by_name: string | null;
  sample: boolean;
};

const TODAY = `(now() AT TIME ZONE (SELECT time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid))::date`;
const SELECT = `SELECT r.id, r.seq, r.contact_id, c.display_name, c.erased_at, r.type, r.received_via, r.details, r.status, r.outcome,
    r.received_at, to_char(r.due_on, 'YYYY-MM-DD') AS due_on,
    CASE WHEN r.status IN ('completed', 'rejected') THEN 'closed' WHEN r.due_on IS NULL THEN 'not_started' WHEN r.due_on < ${TODAY} THEN 'overdue'
         WHEN r.due_on <= ${TODAY} + ${DUE_SOON_DAYS} THEN 'due_soon' ELSE 'on_time' END AS due,
    r.completed_at, r.acknowledged_at, r.inbox_request_id, r.recorded_by_name, r.confirmed_at, r.sample
  FROM privacy.requests r JOIN contacts.contacts c ON c.id = r.contact_id`;

const view = (row: Row): RightsRequest => ({
  id: row.id,
  number: Number(row.seq),
  contact: { id: row.contact_id, displayName: row.display_name, erased: row.erased_at !== null },
  type: row.type,
  receivedVia: row.received_via,
  details: row.details,
  status: row.status,
  outcome: row.outcome,
  receivedAt: row.received_at.toISOString(),
  dueOn: row.due_on,
  due: row.due,
  completedAt: row.completed_at?.toISOString() ?? null,
  confirmedAt: row.confirmed_at?.toISOString() ?? null,
  acknowledgedAt: row.acknowledged_at?.toISOString() ?? null,
  inboxRequestId: row.inbox_request_id,
  recordedBy: row.recorded_by_name,
  sample: row.sample,
});

const PRIVACY_DUE_DEFINITION = (onApproved: RequestTypeDefinition['onApproved']): RequestTypeDefinition => ({
  permission: 'privacy:manage',
  describe: {
    name: { en: 'Privacy request due', ar: 'طلب خصوصية مستحق', hi: 'गोपनीयता अनुरोध की समय-सीमा' },
    fields: {
      type: { en: 'Request type', ar: 'نوع الطلب', hi: 'अनुरोध का प्रकार' },
      dueOn: { en: 'Due date', ar: 'تاريخ الاستحقاق', hi: 'नियत तारीख़' },
      status: { en: 'Status', ar: 'الحالة', hi: 'स्थिति' },
    },
    reasons: {
      privacy_overdue: {
        en: 'This rights request was due on {dueOn}. The law expects an answer: open Settings → Privacy requests and finish it.',
        ar: 'كان موعد هذا الطلب {dueOn}. يتوقع القانون ردًا: افتح الإعدادات ← طلبات الخصوصية وأكمله.',
        hi: 'इस अधिकार अनुरोध की नियत तारीख़ {dueOn} थी। क़ानून जवाब चाहता है: सेटिंग्स → गोपनीयता अनुरोध खोलें और इसे पूरा करें।',
      },
      privacy_due_soon: {
        en: 'This rights request is due on {dueOn}. Approving marks it as seen; finish it in Settings → Privacy requests.',
        ar: 'موعد هذا الطلب {dueOn}. الموافقة تعني أنك اطّلعت عليه؛ أكمله من الإعدادات ← طلبات الخصوصية.',
        hi: 'इस अधिकार अनुरोध की नियत तारीख़ {dueOn} है। स्वीकृति का मतलब है कि आपने इसे देख लिया; इसे सेटिंग्स → गोपनीयता अनुरोध में पूरा करें।',
      },
    },
  },
  onApproved,
});

/**
 * M01-05: data-subject rights requests (DPDP; UAE PDPL incl. the right to object). Staff record a
 * request (or the person asks from the preference page); the due date comes from the country pack
 * (`privacy.rightsResponseDays`); export (JSON, PDF), erasure with a tombstone, objection and
 * withdrawal act on the contact; requests due within 3 days or overdue raise an Inbox item.
 */
/** A contact being erased: the person, or a contact merged into them (QA-22). */
type ErasedPerson = { id: string; email: string | null; phone: string | null; whatsapp: string | null; display_name: string | null };

@Injectable()
export class RightsRequestsService implements OnModuleInit {
  private readonly logger = new Logger('RightsRequests');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(PdfRenderer) private readonly pdf: PdfRenderer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(EventLogService) private readonly eventLog: EventLogService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(
      PRIVACY_DUE_TYPE,
      PRIVACY_DUE_DEFINITION(async (client, request, decider) => {
        if (!request.record.id) return;
        await client.query('UPDATE privacy.requests SET acknowledged_at = now(), updated_at = now() WHERE id = $1 AND acknowledged_at IS NULL', [request.record.id]);
        await this.history(client, request.record.id, 'acknowledged', null, decider.name);
      }),
    );
    // The due-date check: hourly (and once shortly after start). Not in tests: they call raiseDue.
    registerLoop({ name: 'privacy.due-dates', everyMs: 60 * 60_000, firstAfterMs: 10_000, run: () => this.raiseDueEverywhere() });
  }

  async raiseDueEverywhere(): Promise<number> {
    const { rows: due } = await this.database.inTenant('00000000-0000-0000-0000-000000000000', (client) =>
      client.query<{ id: string }>('SELECT privacy.companies_with_due_requests() AS id'),
    );
    const rows = await onlyActive(this.database.pool, due);
    let raised = 0;
    for (const row of rows) raised += await this.raiseDue(row.id);
    return raised;
  }

  /** One Inbox item per open request that is overdue or due within 3 days (raised once). */
  async raiseDue(tenantId: string): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<Row & { recorded_by: string | null }>(
        `${SELECT.replace('r.sample', 'r.sample, r.recorded_by')} WHERE r.status IN ('new', 'in_progress') AND r.inbox_request_id IS NULL
            AND r.due_on <= ${TODAY} + ${DUE_SOON_DAYS} ORDER BY r.due_on FOR UPDATE OF r`,
      );
      if (!rows.length) return 0;
      const owner = await client.query<{ id: string; name: string }>(
        `SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.role = 'owner' ORDER BY u.created_at LIMIT 1`,
      );
      for (const row of rows) {
        const person = row.recorded_by
          ? ((await client.query<{ id: string; name: string }>('SELECT id, name FROM identity.users WHERE id = $1', [row.recorded_by])).rows[0] ?? owner.rows[0])
          : owner.rows[0];
        if (!person) continue;
        const inboxId = await this.inbox.raise(client, {
          type: PRIVACY_DUE_TYPE,
          title: `Rights request #${row.seq} (${row.type}) due ${row.due_on}`,
          record: { type: 'privacy_request', id: row.id, label: `#${row.seq}` },
          requestedBy: { type: 'agent', agentName: 'Privacy due dates', onBehalfOf: { id: person.id, name: person.name } },
          after: { type: row.type, dueOn: row.due_on, status: row.status },
          reasons: [{ code: row.due === 'overdue' ? 'privacy_overdue' : 'privacy_due_soon', params: { dueOn: row.due_on ?? '' } }],
          risk: row.due === 'overdue' ? 'high' : 'normal',
          // Not sample data itself (the Inbox's seeded samples stay countable), even for a sample request.
          sample: false,
        });
        await client.query('UPDATE privacy.requests SET inbox_request_id = $2, updated_at = now() WHERE id = $1', [row.id, inboxId]);
        await this.history(client, row.id, 'inbox_raised', null, 'Privacy due dates');
      }
      return rows.length;
    });
  }

  private async history(client: pg.PoolClient, requestId: string, event: string, note: string | null, actor: string | null): Promise<void> {
    await client.query('INSERT INTO privacy.request_history (request_id, event, note, actor_name) VALUES ($1, $2, $3, $4)', [requestId, event, note?.slice(0, 2000) ?? null, actor?.slice(0, 200) ?? null]);
  }

  private async row(client: pg.PoolClient, id: string, lock = false): Promise<Row> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<Row>(`${SELECT} WHERE r.id = $1${lock ? ' FOR UPDATE OF r' : ''}`, [id]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  /** The response time of the company's country pack, in days. */
  private async responseDays(client: pg.PoolClient): Promise<number> {
    const { rows } = await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`);
    return privacyOf(this.packs.get(rows[0]!.country)).rightsResponseDays;
  }

  /** Inside a company transaction (also used by the preference page). */
  async createIn(
    client: pg.PoolClient,
    input: {
      contactId: string;
      type: RightsRequestType;
      receivedVia: RightsRequest['receivedVia'];
      details: string | null;
      receivedAt?: string | null;
      recordedBy: { id: string; name: string } | null;
      /** MF-4: a preference-page request waits for the person's confirmation (no due date yet). */
      unconfirmed?: (typeof UNCONFIRMED_STATES)[number];
    },
  ): Promise<string> {
    const days = await this.responseDays(client);
    const { rows } = await client.query<{ id: string; seq: string }>(
      `INSERT INTO privacy.requests (contact_id, type, received_via, details, received_at, due_on, recorded_by, recorded_by_name, status)
       VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now()),
               CASE WHEN $9::text IS NULL THEN
                 (coalesce($5::timestamptz, now()) AT TIME ZONE (SELECT time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid))::date + $6::int
               END,
               $7, $8, coalesce($9::text, 'new')) RETURNING id, seq`,
      [input.contactId, input.type, input.receivedVia, input.details, input.receivedAt ?? null, days, input.recordedBy?.id ?? null, input.recordedBy?.name.slice(0, 200) ?? null, input.unconfirmed ?? null],
    );
    const id = rows[0]!.id;
    await this.history(client, id, 'received', null, input.recordedBy?.name ?? null);
    await this.events.record(client, { contactId: input.contactId, type: 'privacy_request', summary: { request: Number(rows[0]!.seq), type: input.type }, source: input.receivedVia === 'preference_page' ? 'preference_centre' : 'manual', actorId: input.recordedBy?.id ?? null });
    await this.audit.record(client, { action: 'create', record: { type: 'privacy_request', id, label: `#${rows[0]!.seq}` }, after: { type: input.type, receivedVia: input.receivedVia, contactId: input.contactId, ...(input.unconfirmed && { status: input.unconfirmed }) } });
    return id;
  }

  // ------------------------------------------------------------ MF-4: preference-page requests are confirmed first

  private confirmHash(requestId: string, secret: string): string {
    return createHmac('sha256', this.config.authSecret).update(`privacy-confirm:${requestId}:${secret}`).digest('hex');
  }

  /**
   * "Request my data" / "Delete my data" from a preference link (WD-25). An open request of the same
   * type is not repeated. With an email on file the request waits for the person to confirm by a
   * single-use link sent there (24 hours, only a keyed hash stored); without one, staff must check
   * the person's identity. Nothing can be exported or erased before that.
   */
  async fromPreferencePage(tenantId: string, client: pg.PoolClient, contactId: string, type: 'access' | 'erasure'): Promise<{ result: 'awaiting_confirmation' | 'needs_identity_check' | 'already_open'; email: EmailMessage | null }> {
    const open = await client.query<{ id: string; status: RequestState }>(
      `SELECT id, status FROM privacy.requests WHERE contact_id = $1 AND type = $2 AND status IN ${OPEN_STATES} ORDER BY seq LIMIT 1 FOR UPDATE`,
      [contactId, type],
    );
    const { rows } = await client.query<{ email: string | null; first_name: string | null; language: Language; brand: string | null; company: string }>(
      `SELECT c.email, c.first_name, c.language, (SELECT display_name FROM tenant.companies WHERE id = c.tenant_id) AS company,
              (SELECT b.name FROM tenant.brands b WHERE b.id = c.brand_ids[1]) AS brand
         FROM contacts.contacts c WHERE c.id = $1`,
      [contactId],
    );
    const contact = rows[0]!;
    let requestId: string;
    if (open.rows[0]) {
      // Already open: a fresh confirmation link is sent only while it still waits for one.
      if (open.rows[0].status !== 'awaiting_confirmation' || !contact.email) return { result: 'already_open', email: null };
      requestId = open.rows[0].id;
    } else {
      requestId = await this.createIn(client, {
        contactId,
        type,
        receivedVia: 'preference_page',
        details: null,
        recordedBy: null,
        unconfirmed: contact.email ? 'awaiting_confirmation' : 'needs_identity_check',
      });
      if (!contact.email) return { result: 'needs_identity_check', email: null };
    }
    const secret = randomBytes(24).toString('base64url');
    await client.query(`UPDATE privacy.requests SET confirm_hash = $2, confirm_expires_at = now() + make_interval(hours => $3), updated_at = now() WHERE id = $1`, [
      requestId,
      this.confirmHash(requestId, secret),
      CONFIRM_HOURS,
    ]);
    await this.history(client, requestId, 'confirmation_sent', null, null);
    const token = `${uuidToB64(tenantId)}.${uuidToB64(requestId)}.${secret}`;
    const url = `${this.config.webOrigin.replace(/\/+$/, '')}/preferences/confirm/${token}?lang=${contact.language}`;
    const email = buildEmail(type === 'access' ? 'privacy_confirm_access' : 'privacy_confirm_erasure', contact.email, contact.language, { brand: contact.brand?.trim() || contact.company }, url);
    return { result: open.rows[0] ? 'already_open' : 'awaiting_confirmation', email };
  }

  /** Sends a confirmation email made inside a transaction, after it committed. A failure is logged, never shown (the person can ask again). */
  async sendConfirmation(email: EmailMessage | null): Promise<void> {
    if (!email) return;
    await this.mailer.send(email).catch((error: Error) => this.logger.warn(`Confirmation email failed: ${error.message.split('\n')[0]}`));
  }

  /** The person opened the emailed link and pressed "Confirm": the request starts, its due date counted from now. */
  async confirmByLink(token: string): Promise<{ confirmed: true; type: RightsRequestType }> {
    const invalid = () => new ApiError(404, 'privacy_confirm_invalid');
    if (typeof token !== 'string' || token.length > 120) throw invalid();
    const [tenant, request, secret, extra] = token.split('.');
    const tenantId = tenant ? b64ToUuid(tenant) : null;
    const requestId = request ? b64ToUuid(request) : null;
    if (extra !== undefined || !tenantId || !requestId || !secret || !/^[A-Za-z0-9_-]{32}$/.test(secret)) throw invalid();
    const type = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ type: RightsRequestType; status: RequestState; confirm_hash: string | null; live: boolean }>(
        `SELECT type, status, confirm_hash, confirm_expires_at > now() AS live FROM privacy.requests WHERE id = $1 FOR UPDATE`,
        [requestId],
      );
      const row = rows[0];
      const given = Buffer.from(this.confirmHash(requestId, secret));
      if (!row || row.status !== 'awaiting_confirmation' || !row.confirm_hash || !row.live || !timingSafeEqual(Buffer.from(row.confirm_hash), given)) throw invalid();
      await this.start(client, requestId, 'confirmed', null, null);
      return row.type;
    });
    await this.raiseDue(tenantId);
    return { confirmed: true, type };
  }

  /** Confirmed (by the person or by staff): the link is spent, the status is "new" and the due date runs from today. */
  private async start(client: pg.PoolClient, requestId: string, event: 'confirmed' | 'identity_checked', note: string | null, actor: string | null): Promise<void> {
    const days = await this.responseDays(client);
    await client.query(
      `UPDATE privacy.requests SET status = 'new', confirmed_at = now(), confirm_hash = NULL, confirm_expires_at = NULL,
         due_on = (now() AT TIME ZONE (SELECT time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid))::date + $2::int,
         updated_at = now() WHERE id = $1`,
      [requestId, days],
    );
    await this.history(client, requestId, event, note, actor);
  }

  /** Staff checked the person's identity another way (e.g. a call to the number on file): { note }. */
  async verifyIdentity(company: CompanyContext, id: string, body: unknown): Promise<{ request: RightsRequest; history: RequestHistory[] }> {
    const { note } = objectWithOnly(body, ['note']);
    if (typeof note !== 'string' || !note.trim()) throw ApiError.invalidFields([{ field: 'note', code: 'field_required' }]);
    if (note.length > 2000) throw ApiError.invalidFields([{ field: 'note', code: 'field_too_long' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id, true);
      if (!(UNCONFIRMED_STATES as readonly string[]).includes(row.status)) throw new ApiError(409, 'privacy_already_confirmed');
      await this.start(client, row.id, 'identity_checked', note.trim(), company.userName);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'privacy_request', id: row.id, label: `#${row.seq}` },
        before: { status: row.status },
        after: { status: 'new', identityChecked: true, note: '[note]' },
      });
    });
    await this.raiseDue(company.tenantId);
    return this.get(company, id);
  }

  /** 409 privacy_not_confirmed while the person has not confirmed (and staff have not checked who they are). */
  private refuseUnconfirmed(row: Row): void {
    if ((UNCONFIRMED_STATES as readonly string[]).includes(row.status)) throw new ApiError(409, 'privacy_not_confirmed');
  }

  /** { contactId, type, receivedVia, details?, receivedAt? } */
  async create(company: CompanyContext, body: unknown): Promise<RightsRequest> {
    const input = objectWithOnly(body, ['contactId', 'type', 'receivedVia', 'details', 'receivedAt']);
    const problems: FieldProblem[] = [];
    if (!isUuid(input.contactId)) problems.push({ field: 'contactId', code: 'field_required' });
    if (!(REQUEST_TYPES as readonly unknown[]).includes(input.type)) problems.push({ field: 'type', code: 'invalid_choice' });
    if (!(RECEIVED_VIA as readonly unknown[]).includes(input.receivedVia) || input.receivedVia === 'preference_page') problems.push({ field: 'receivedVia', code: 'invalid_choice' });
    if (input.details !== undefined && input.details !== null && (typeof input.details !== 'string' || input.details.length > 2000)) problems.push({ field: 'details', code: 'field_too_long' });
    let receivedAt: string | null = null;
    if (input.receivedAt !== undefined && input.receivedAt !== null && input.receivedAt !== '') {
      const ok = typeof input.receivedAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input.receivedAt) && !Number.isNaN(Date.parse(input.receivedAt)) && Date.parse(input.receivedAt) <= Date.now() + 60_000;
      if (!ok) problems.push({ field: 'receivedAt', code: 'field_invalid' });
      else receivedAt = new Date(input.receivedAt as string).toISOString();
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const contact = await client.query<{ erased_at: Date | null }>('SELECT erased_at FROM contacts.contacts WHERE id = $1', [input.contactId]);
      if (!contact.rows[0]) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
      if (contact.rows[0].erased_at) throw new ApiError(409, 'contact_erased');
      const details = typeof input.details === 'string' && input.details.trim() ? input.details.trim() : null;
      return this.createIn(client, { contactId: input.contactId as string, type: input.type as RightsRequestType, receivedVia: input.receivedVia as RightsRequest['receivedVia'], details, receivedAt, recordedBy: { id: company.userId, name: company.userName } });
    });
    await this.raiseDue(company.tenantId);
    return this.get(company, id).then((detail) => detail.request);
  }

  async list(company: CompanyContext, query: { status?: string; contactId?: string }): Promise<{ items: RightsRequest[]; responseDays: number }> {
    await this.raiseDue(company.tenantId);
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const where: string[] = [];
      if (query.status === 'open') where.push(`r.status IN ${OPEN_STATES}`);
      else if (query.status && (REQUEST_STATES as readonly string[]).includes(query.status)) {
        params.push(query.status);
        where.push(`r.status = $${params.length}`);
      }
      if (query.contactId && isUuid(query.contactId)) {
        params.push(query.contactId);
        where.push(`r.contact_id = $${params.length}`);
      }
      const { rows } = await client.query<Row>(
        `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY (r.status IN ('completed', 'rejected')), r.due_on NULLS FIRST, r.seq LIMIT 500`,
        params,
      );
      return { items: rows.map(view), responseDays: await this.responseDays(client) };
    });
  }

  async get(company: CompanyContext, id: string): Promise<{ request: RightsRequest; history: RequestHistory[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id);
      const { rows } = await client.query<{ event: string; note: string | null; actor_name: string | null; at: Date }>(
        'SELECT event, note, actor_name, at FROM privacy.request_history WHERE request_id = $1 ORDER BY seq',
        [id],
      );
      return { request: view(row), history: rows.map((item) => ({ event: item.event, note: item.note, actor: item.actor_name, at: item.at.toISOString() })) };
    });
  }

  /** { status: in_progress | completed | rejected, outcome? } (rejected needs the reason). */
  async setStatus(company: CompanyContext, id: string, body: unknown): Promise<{ request: RightsRequest; history: RequestHistory[] }> {
    const input = objectWithOnly(body, ['status', 'outcome']);
    const status = input.status;
    if (status !== 'in_progress' && status !== 'completed' && status !== 'rejected') throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
    const outcome = typeof input.outcome === 'string' && input.outcome.trim() ? input.outcome.trim() : null;
    if (input.outcome !== undefined && input.outcome !== null && (typeof input.outcome !== 'string' || input.outcome.length > 2000)) throw ApiError.invalidFields([{ field: 'outcome', code: 'field_too_long' }]);
    if (status === 'rejected' && !outcome) throw ApiError.invalidFields([{ field: 'outcome', code: 'field_required' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id, true);
      if (row.status === 'completed' || row.status === 'rejected') throw new ApiError(409, 'privacy_request_closed');
      // An unconfirmed request may only be rejected (e.g. never confirmed).
      if (status !== 'rejected') this.refuseUnconfirmed(row);
      await this.close(client, company, row, status, outcome);
    });
    return this.get(company, id);
  }

  private async close(client: pg.PoolClient, company: CompanyContext, row: Row, status: 'in_progress' | 'completed' | 'rejected', outcome: string | null): Promise<void> {
    await client.query(
      `UPDATE privacy.requests SET status = $2, outcome = coalesce($3, outcome), completed_at = CASE WHEN $2 IN ('completed', 'rejected') THEN now() END, updated_at = now() WHERE id = $1`,
      [row.id, status, outcome],
    );
    await this.history(client, row.id, status === 'in_progress' ? 'started' : status, outcome, company.userName);
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'privacy_request', id: row.id, label: `#${row.seq}` },
      before: { status: row.status },
      after: { status, ...(outcome && { outcome: '[note]' }) },
    });
  }

  /** Objection / withdrawal: records "objected" or "withdrawn" for every purpose, then completes. */
  async applyConsent(company: CompanyContext, id: string): Promise<{ request: RightsRequest; history: RequestHistory[] }> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id, true);
      if (row.status === 'completed' || row.status === 'rejected') throw new ApiError(409, 'privacy_request_closed');
      if (row.type !== 'objection' && row.type !== 'withdrawal') throw new ApiError(409, 'privacy_wrong_type');
      this.refuseUnconfirmed(row);
      if (row.erased_at) throw new ApiError(409, 'contact_erased');
      const status = row.type === 'objection' ? 'objected' : 'withdrawn';
      for (const purpose of PURPOSES) {
        await this.consent.record(client, {
          contactId: row.contact_id,
          purpose,
          status,
          source: 'manual',
          proof: `Rights request #${row.seq} (${row.type})`,
          recordedBy: { id: company.userId, name: company.userName },
        });
      }
      await this.close(client, company, row, 'completed', null);
    });
    return this.get(company, id);
  }

  // ------------------------------------------------------------ export

  /** Everything WHIN-MKT holds about the person: profile, custom fields, consent, timeline, imports, requests. */
  private async bundle(client: pg.PoolClient, contactId: string) {
    const { rows } = await client.query(
      `SELECT c.id, c.first_name, c.last_name, c.display_name, c.email, c.phone, c.whatsapp, c.language, c.city, c.country, c.company_name,
              c.source, c.tags, c.custom, c.status, c.created_at, c.updated_at, c.erased_at,
              coalesce((SELECT array_agg(b.name ORDER BY b.name) FROM tenant.brands b WHERE b.id = ANY(c.brand_ids)), '{}') AS brands,
              (SELECT display_name FROM tenant.companies WHERE id = c.tenant_id) AS company
         FROM contacts.contacts c WHERE c.id = $1`,
      [contactId],
    );
    const c = rows[0]!;
    const fields = await client.query<{ key: string; label_en: string }>('SELECT key, label_en FROM contacts.custom_fields');
    const label = new Map(fields.rows.map((field) => [field.key, field.label_en]));
    const consent = await this.consent.history(client, contactId);
    const events = await client.query<{ type: string; occurred_at: Date; channel: string | null; summary: Record<string, unknown>; source: string; amount: string | null; currency: string | null }>(
      'SELECT type, occurred_at, channel, summary, source, amount::text AS amount, currency FROM contacts.events WHERE contact_id = $1 ORDER BY occurred_at, seq',
      [contactId],
    );
    const imports = await client.query<{ file_name: string; completed_at: Date | null }>(
      `SELECT DISTINCT i.file_name, i.completed_at FROM contacts.imports i
        WHERE i.id IN (SELECT (summary->>'import')::uuid FROM contacts.events WHERE contact_id = $1 AND type = 'imported' AND summary ? 'import')`,
      [contactId],
    );
    const requests = await client.query<{ seq: string; type: string; status: string; received_at: Date; due_on: string }>(
      `SELECT seq, type, status, received_at, to_char(due_on, 'YYYY-MM-DD') AS due_on FROM privacy.requests WHERE contact_id = $1 ORDER BY seq`,
      [contactId],
    );
    return {
      generatedAt: new Date().toISOString(),
      company: c.company as string,
      profile: {
        id: c.id,
        firstName: c.first_name,
        lastName: c.last_name,
        displayName: c.erased_at ? null : c.display_name,
        email: c.email,
        phone: c.phone,
        whatsapp: c.whatsapp,
        language: c.language,
        city: c.city,
        country: c.country,
        companyName: c.company_name,
        source: c.source,
        tags: c.tags,
        brands: c.brands,
        status: c.status,
        createdAt: c.created_at.toISOString(),
        updatedAt: c.updated_at.toISOString(),
        erasedAt: c.erased_at?.toISOString() ?? null,
      },
      customFields: Object.entries(c.custom as Record<string, string>).map(([key, value]) => ({ key, label: label.get(key) ?? key, value })),
      consent: consent.map((record) => ({
        purpose: record.purpose,
        status: record.status,
        source: record.source,
        occurredAt: record.occurredAt,
        recordedAt: record.recordedAt,
        notice: record.notice ? `${record.notice.language} v${record.notice.version}` : null,
        language: record.language,
        ip: record.ip,
        userAgent: record.userAgent,
        proof: record.proof,
      })),
      timeline: events.rows.map((event) => ({
        type: event.type,
        occurredAt: event.occurred_at.toISOString(),
        channel: event.channel,
        summary: event.summary,
        source: event.source,
        amount: event.amount && event.currency ? { amount: event.amount, currency: event.currency } : null,
      })),
      imports: imports.rows.map((item) => ({ fileName: item.file_name, completedAt: item.completed_at?.toISOString() ?? null })),
      rightsRequests: requests.rows.map((item) => ({ number: Number(item.seq), type: item.type, status: item.status, receivedAt: item.received_at.toISOString(), dueOn: item.due_on })),
    };
  }

  /** The person's data as JSON or PDF (privacy:manage). Logged in the request's history and the audit log. */
  async export(company: CompanyContext, id: string, format: string): Promise<{ fileName: string; contentType: string; body: Buffer }> {
    if (format !== 'json' && format !== 'pdf') throw ApiError.invalidFields([{ field: 'format', code: 'invalid_choice' }]);
    const { data, seq } = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id, true);
      this.refuseUnconfirmed(row);
      const data = await this.bundle(client, row.contact_id);
      await this.history(client, row.id, 'exported', format.toUpperCase(), company.userName);
      await this.audit.record(client, { action: 'export', record: { type: 'privacy_request', id: row.id, label: `#${row.seq}` }, after: { format, contactId: row.contact_id } });
      return { data, seq: row.seq };
    });
    const fileName = `personal-data-request-${seq}.${format}`;
    if (format === 'json') return { fileName, contentType: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify(data, null, 2)) };
    return { fileName, contentType: 'application/pdf', body: Buffer.from(await this.pdf.htmlToPdf(renderExportHtml(data, Number(seq)))) };
  }

  // ------------------------------------------------------------ erasure

  /**
   * { confirm: "ERASE" }: removes the person's data from the contact (names, email, phone, WhatsApp,
   * city, company, custom values, tags, event details), archives it and revokes its preference
   * links; keeps hashed tombstones of the email and phones and every consent record (WD-24).
   * M13-02: setting erased_at fires the `ads.contact_recheck` trigger; the ads job then removes the
   * person from every ad audience on its platform and deletes the kept hashes (WD-174).
   */
  async erase(company: CompanyContext, id: string, body: unknown): Promise<{ request: RightsRequest; history: RequestHistory[] }> {
    const { confirm } = objectWithOnly(body, ['confirm']);
    if (confirm !== ERASE_CONFIRM_WORD) throw new ApiError(400, 'privacy_confirm_mismatch', [{ field: 'confirm', code: 'privacy_confirm_mismatch' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id, true);
      if (row.status === 'completed' || row.status === 'rejected') throw new ApiError(409, 'privacy_request_closed');
      if (row.type !== 'erasure') throw new ApiError(409, 'privacy_wrong_type');
      this.refuseUnconfirmed(row);
      const { rows } = await client.query<{ erased_at: Date | null }>('SELECT erased_at FROM contacts.contacts WHERE id = $1 FOR UPDATE', [row.contact_id]);
      if (rows[0]!.erased_at) throw new ApiError(409, 'contact_erased');
      // QA-22: contacts merged into this person (at any depth) are the same person: their records go too.
      const people = (
        await client.query<ErasedPerson>(
          `WITH RECURSIVE merged AS (SELECT $1::uuid AS id UNION SELECT c.id FROM contacts.contacts c JOIN merged m ON c.merged_into = m.id)
           SELECT c.id, c.email, c.phone, c.whatsapp, c.display_name FROM contacts.contacts c JOIN merged USING (id) ORDER BY (c.id = $1) DESC FOR UPDATE OF c`,
          [row.contact_id],
        )
      ).rows;
      const emails = [...new Set(people.map((person) => person.email).filter((email): email is string => !!email))];
      const allPhones = [...new Set(people.flatMap((person) => [person.phone, person.whatsapp]).filter((phone): phone is string => !!phone))];
      const tombstones = await addTombstones(client, row.contact_id, [
        ...emails.map((value) => ({ kind: 'email' as const, value })),
        ...allPhones.map((value) => ({ kind: 'phone' as const, value })),
      ]);
      const totals = { blanked: 0, replies: 0, conversations: 0, visits: 0 };
      for (const person of people) {
        const counts = await this.eraseRecords(client, person, company.userId);
        for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += counts[key];
      }
      // M21-04 fix round 1: every merge record either person took part in loses both people's values
      // (before / after, the survivor's consent before, what an undo kept) and is marked erased; the
      // other person's merged / unmerged timeline entries that name this person are blanked (timeline
      // events are append-only: an erasure may only blank a summary, never edit it).
      const merges = await client.query<{ id: string }>(
        `UPDATE contacts.merges SET survivor_before = '{}'::jsonb, merged_before = '{}'::jsonb, survivor_after = '{}'::jsonb, survivor_consent = '{}'::jsonb,
                moved = moved - 'account', undo_result = CASE WHEN undo_result IS NULL THEN NULL ELSE undo_result - 'keptChanges' END, erased_at = coalesce(erased_at, now())
          WHERE survivor_id = ANY($1::uuid[]) OR merged_id = ANY($1::uuid[]) RETURNING id`,
        [people.map((person) => person.id)],
      );
      if (merges.rowCount) {
        await client.query(
          `UPDATE contacts.events SET summary = '{"erased": true}'::jsonb WHERE type IN ('merged', 'merged_into', 'unmerged') AND summary ? 'mergedName' AND summary ->> 'mergeId' = ANY($1::text[])`,
          [merges.rows.map((merge) => merge.id)],
        );
      }
      await this.history(client, row.id, 'erased', null, company.userName);
      // The audit entry says what was erased, never the erased values.
      await this.audit.record(client, {
        action: 'erase',
        record: { type: 'contact', id: row.contact_id, label: 'erased' },
        after: {
          request: `#${row.seq}`,
          fieldsErased: ['firstName', 'lastName', 'displayName', 'email', 'phone', 'whatsapp', 'city', 'companyName', 'custom', 'tags'],
          eventsBlanked: totals.blanked,
          repliesDeleted: totals.replies,
          conversationsDeleted: totals.conversations,
          websiteVisitsDeleted: totals.visits,
          mergedContactsErased: people.length - 1,
          mergeRecordsCleared: merges.rowCount ?? 0,
          tombstones,
          consentRecordsKept: true,
        },
      });
      await this.close(client, company, row, 'completed', null);
    });
    return this.get(company, id);
  }

  /** QA-22: one contact's records (the erased person, or a contact merged into them). Returns counts for the audit entry. */
  private async eraseRecords(client: pg.PoolClient, person: ErasedPerson, userId: string): Promise<{ blanked: number; replies: number; conversations: number; visits: number }> {
    await client.query(
      `UPDATE contacts.contacts SET first_name = NULL, last_name = NULL, display_name = 'erased', email = NULL, phone = NULL, whatsapp = NULL,
         city = NULL, company_name = NULL, custom = '{}', tags = '{}', crm_id = NULL, owner_id = NULL, time_zone = NULL, status = 'archived',
         archived_at = coalesce(archived_at, now()), erased_at = coalesce(erased_at, now()), updated_by = $2, updated_at = now() WHERE id = $1`,
      [person.id, userId],
    );
    const blanked = await client.query(`UPDATE contacts.events SET summary = '{"erased": true}'::jsonb WHERE contact_id = $1 AND summary <> '{}'::jsonb`, [person.id]);
    // M19-03: their event-log events keep only their name and time.
    await this.eventLog.erase(client, person.id);
    await client.query('UPDATE contacts.preference_tokens SET revoked_at = now() WHERE contact_id = $1 AND revoked_at IS NULL', [person.id]);
    // Request notes may name the person: cleared on every request about them.
    await client.query('UPDATE privacy.requests SET details = NULL WHERE contact_id = $1', [person.id]);
    // M07-01: their WhatsApp / SMS replies (kept for the shared inbox) go too.
    const replies = await client.query('DELETE FROM messaging.inbound_messages WHERE contact_id = $1', [person.id]);
    const phones = [...new Set([person.phone, person.whatsapp].filter((phone): phone is string => !!phone))];
    // M07-03: the number a broadcast went to is blanked (the delivery row itself stays for the report).
    await client.query('UPDATE messaging.broadcast_recipients SET phone = NULL WHERE contact_id = $1', [person.id]);
    // M07-04: their conversations (with notes) go; the text of messages sent to them is blanked;
    // leads and tasks made from their chats keep only the fact that they existed.
    const conversations = await client.query('DELETE FROM messaging.conversations WHERE contact_id = $1 OR phone = ANY($2::text[])', [person.id, phones]);
    await client.query('DELETE FROM messaging.inbound_messages WHERE from_phone = ANY($1::text[])', [phones]);
    await client.query('UPDATE messaging.messages SET body = NULL, to_phone = NULL WHERE contact_id = $1 AND (body IS NOT NULL OR to_phone IS NOT NULL)', [person.id]);
    if (phones.length) await client.query('UPDATE messaging.provider_events SET phone = NULL WHERE phone = ANY($1::text[])', [phones]);
    // QA-01: the address on each email sent to them is replaced (the delivery row stays for the report;
    // the column is required and unique per send, so each row gets its own placeholder); journey
    // events about them lose the address and their details; form answers lose the confirmation address.
    await client.query(`UPDATE email.send_messages SET email = 'erased-' || id || '@erased.invalid', updated_at = now() WHERE contact_id = $1 AND email NOT LIKE 'erased-%@erased.invalid'`, [person.id]);
    await client.query(
      `UPDATE journeys.events SET email = NULL, data = '{}'::jsonb WHERE contact_id = $1 OR ($2::text IS NOT NULL AND email = $2)`,
      [person.id, person.email ?? null],
    );
    // QA-02: the provider's delivery / open / click history keyed by their address, the missed calls
    // from their numbers, their lead-qualifying chats (stopped) and the address on their orders.
    if (person.email) await client.query('UPDATE email.provider_events SET email = $2 WHERE email = $1', [person.email, ERASED_EMAIL]);
    if (phones.length) await client.query('UPDATE leads.missed_calls SET from_phone = NULL WHERE from_phone = ANY($1::text[])', [phones]);
    await client.query(
      `UPDATE leads.qualifying_runs SET phone = NULL, answers = '{}'::jsonb, state = CASE WHEN state IN ('queued', 'waiting') THEN 'expired' ELSE state END, updated_at = now() WHERE contact_id = $1`,
      [person.id],
    );
    await client.query('UPDATE sales.orders SET email = NULL WHERE contact_id = $1 OR ($2::text IS NOT NULL AND email = $2)', [person.id, person.email ?? null]);
    // M20-10: their postal address goes; the mail pieces keep only the country.
    await client.query('DELETE FROM contacts.postal_addresses WHERE contact_id = $1', [person.id]);
    // M20 fix round 1: every message of theirs on the M20 channels (RCS text and replies, voice
    // scripts and key presses, mail pieces) keeps only its status, times and country.
    await client.query(
      `UPDATE channels.messages SET content = jsonb_strip_nulls(jsonb_build_object('format', content->>'format', 'country', content->>'country', 'erased', true)),
              details = jsonb_strip_nulls(jsonb_build_object('country', details->>'country', 'erased', true)), updated_at = now()
        WHERE contact_id = $1 AND NOT (content ? 'erased' AND details ? 'erased')`,
      [person.id],
    );
    // M08-09: what the lead source said, the Lead agent's texts and notes on its timeline go too.
    // M13 (MF3, WD-187): the ad click ids that tie the person to an ad click go too, as do the
    // UTM term / content / id and the ad's own ids (the campaign and platform stay for reporting).
    await client.query(
      `UPDATE pipeline.records SET title = 'erased', note = NULL, details = '{}', ai_summary = '{}', ai_line = '{}', click_ids = '{}'::jsonb,
              utm = utm - 'utm_term' - 'utm_content' - 'utm_id' - 'gclid' - 'fbclid' - 'li_fat_id',
              ad = CASE WHEN ad IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object('platform', ad->'platform', 'campaignId', ad->'campaignId', 'campaignName', ad->'campaignName')) END,
              updated_at = now() WHERE contact_id = $1`,
      [person.id],
    );
    // The page address of their form answers can carry the click id (?gclid=…): it goes, with the referrer and the same UTM parts.
    // QA-20 (as WD-217 for surveys): their answers keep only number and choice fields (for the form's
    // figures); typed text, email, phone, date and hidden fields go, as do the device details.
    await client.query(
      `UPDATE forms.submissions s SET page = NULL, referrer = NULL, utm = utm - 'utm_term' - 'utm_content' - 'utm_id', confirm_email = NULL, ip = NULL, user_agent = NULL, fingerprint = NULL, held_intake = NULL,
              answers = coalesce((SELECT jsonb_object_agg(a.key, a.value) FROM jsonb_each(s.answers) a
                                   WHERE a.key IN (SELECT f ->> 'key' FROM forms.versions v, jsonb_array_elements(v.definition -> 'fields') f
                                                    WHERE v.form_id = s.form_id AND v.version = s.version AND f ->> 'type' IN ('number', 'select', 'multi_select', 'checkbox'))), '{}'::jsonb)
        WHERE contact_id = $1 OR ($2::text IS NOT NULL AND confirm_email = $2)
           -- QA-24: answers held for their details (not linked to them), found by the typed email or number.
           OR (held_intake IS NOT NULL AND (held_intake -> 'person' ->> 'email' = $2 OR held_intake -> 'person' ->> 'phone' = ANY($3::text[]) OR held_intake -> 'person' ->> 'whatsapp' = ANY($3::text[])))`,
      [person.id, person.email ?? null, phones],
    );
    await client.query(`UPDATE pipeline.lead_events SET data = data - 'note' WHERE lead_id IN (SELECT id FROM pipeline.records WHERE contact_id = $1) AND data ? 'note'`, [person.id]);
    // M14-01: their event registrations keep only the fact (status, check-in); name, email, consent words and held answers go.
    await client.query(
      `UPDATE events.registrations SET display_name = 'erased', email = NULL, held_intake = NULL, confirm_hash = NULL, consents = '[]'::jsonb, utm = '{}'::jsonb, ip = NULL, user_agent = NULL,
              status = CASE WHEN status = 'awaiting_email' THEN 'cancelled' ELSE status END, cancelled_at = CASE WHEN status = 'awaiting_email' THEN now() ELSE cancelled_at END,
              cancelled_by = CASE WHEN status = 'awaiting_email' THEN 'event' ELSE cancelled_by END, updated_at = now()
        WHERE contact_id = $1 OR (contact_id IS NULL AND $2::text IS NOT NULL AND email = $2)`,
      [person.id, person.email ?? null],
    );
    // M15 (WD-212): their loyalty membership closes (its referral code and short link stop); the
    // points ledger keeps only amounts and ids (its free-text notes are blanked); the device and
    // network hashes of their referrals go.
    await client.query(`SELECT loyalty.erase_ledger_notes($1)`, [person.id]);
    await client.query(`UPDATE tracking.links SET status = 'archived' WHERE id IN (SELECT referral_link_id FROM loyalty.members WHERE contact_id = $1 AND referral_link_id IS NOT NULL)`, [person.id]);
    await client.query(`UPDATE loyalty.members SET status = 'closed', referral_code = NULL, referral_short_url = NULL, updated_at = now() WHERE contact_id = $1`, [person.id]);
    await client.query(
      `UPDATE loyalty.referrals SET device_hash = NULL, ip_hash = NULL, updated_at = now()
        WHERE friend_contact_id = $1 OR referrer_member_id IN (SELECT id FROM loyalty.members WHERE contact_id = $1)`,
      [person.id],
    );
    // M16 (WD-217): their survey answers stay for the scores but are unlinked from them and lose
    // every free-text comment; their invites stop working and no longer name them (or carry a time).
    await client.query(
      `UPDATE surveys.responses r SET contact_id = NULL, invite_id = NULL,
              answers = coalesce((SELECT jsonb_object_agg(a.key, a.value) FROM jsonb_each(r.answers) a
                                   WHERE a.key NOT IN (SELECT q ->> 'key' FROM surveys.surveys s, jsonb_array_elements(s.questions) q WHERE s.id = r.survey_id AND q ->> 'type' = 'text')), '{}'::jsonb)
        WHERE r.contact_id = $1`,
      [person.id],
    );
    await client.query(`UPDATE surveys.invites SET token_hash = NULL, answered_at = NULL, contact_id = NULL WHERE contact_id = $1`, [person.id]);
    // M17 (WD-222): their predicted scores and send-time profiles go (both are profiling about the person).
    await client.query('DELETE FROM predict.scores WHERE contact_id = $1', [person.id]);
    await client.query('DELETE FROM predict.send_times WHERE contact_id = $1', [person.id]);
    // M24: lifetime value and the other predictions of the person.
    await client.query('DELETE FROM predict.customer_values WHERE contact_id = $1', [person.id]);
    await client.query('DELETE FROM predict.lookalike_members WHERE contact_id = $1', [person.id]);
    // M26: their personalisation decisions stay counted but no longer name them or what they were.
    await client.query(`UPDATE personal.decisions SET contact_id = NULL, context = '{}'::jsonb WHERE contact_id = $1`, [person.id]);
    // M26 review fix: when each pop-up was last given to them goes.
    await client.query('DELETE FROM personal.popup_given WHERE contact_id = $1', [person.id]);
    // M28 review fix (WD-406): their offline sales stay counted once per order but no longer name
    // them or keep the hashes of their email and phone; unmatched sales with those hashes go the same way.
    await client.query(
      `UPDATE attribution.offline_conversions SET status = 'erased', contact_id = NULL, email_hash = NULL, phone_hash = NULL
        WHERE contact_id = $1
           OR ($2::text IS NOT NULL AND email_hash = encode(sha256(convert_to(lower(btrim($2::text)), 'UTF8')), 'hex'))
           OR phone_hash = ANY (SELECT encode(sha256(convert_to(p, 'UTF8')), 'hex') FROM unnest($3::text[]) p)`,
      [person.id, person.email ?? null, phones],
    );
    // M27: their A/B messages stay counted in the test's figures but no longer name them.
    await client.query(`UPDATE experiments.ab_messages SET contact_id = NULL, links = NULL WHERE contact_id = $1`, [person.id]);
    await client.query(`UPDATE experiments.exposures SET contact_id = NULL WHERE contact_id = $1`, [person.id]);
    // M12-03 (WD-153): their social comments, direct messages and mentions (and our answers) go —
    // every item of the same person on the same account, not only the one the lead came from.
    await client.query(
      `DELETE FROM social.inbox_items i USING (SELECT DISTINCT account_id, author_id FROM social.inbox_items WHERE contact_id = $1) p
        WHERE i.account_id = p.account_id AND i.author_id = p.author_id`,
      [person.id],
    );
    await client.query('DELETE FROM social.inbox_items WHERE contact_id = $1', [person.id]);
    // M23 review fix: their email, numbers and full name in studio text (kits, variant sets, media) go.
    await eraseFromStudio(client, erasureNeedles({ email: person.email, phone: person.phone, whatsapp: person.whatsapp, displayName: person.display_name }));
    // M07-07: their push subscriptions stop and lose the device address and keys.
    await client.query(`UPDATE push.subscriptions SET status = 'unsubscribed', unsubscribed_at = coalesce(unsubscribed_at, now()), endpoint = 'https://erased.invalid/' || id, p256dh = NULL, auth = NULL WHERE contact_id = $1`, [person.id]);
    // M11-01: their website visits (visitor ids and every page view / event of them) go; their
    // cookie banner choices stay as anonymous proofs (no longer linked to them).
    const visits = await client.query('DELETE FROM tracking.events WHERE visitor_id IN (SELECT id FROM tracking.visitors WHERE contact_id = $1)', [person.id]);
    await client.query('UPDATE tracking.consent_proofs SET contact_id = NULL, visitor_id = NULL WHERE contact_id = $1 OR visitor_id IN (SELECT id FROM tracking.visitors WHERE contact_id = $1)', [person.id]);
    await client.query('DELETE FROM tracking.visitors WHERE contact_id = $1', [person.id]);
    // M21-01: their Events API events and identifiers (and their browsers' / devices' events) go.
    await eraseCdpData(client, person.id);
    // M22: what connectors brought in about the person.
    await eraseHubData(client, person.id);
    return { blanked: blanked.rowCount ?? 0, replies: replies.rowCount ?? 0, conversations: conversations.rowCount ?? 0, visits: visits.rowCount ?? 0 };
  }
}
