// M20-06: in-app messages through the SDKs. Campaigns › In-app messages keeps, per brand, banners
// and modals (EN/AR/HI text, a button and link, an optional image, a segment or every identified
// person, start and end, promotional or service; Draft → Live ⇄ Paused → Ended). The SDK core
// (website, Node, React Native) asks for the identified person's current messages with the brand's
// write key: only people in the audience who pass the Send Governor and the Compliance guard get
// them, each message at most once; the SDK then reports shown, clicked and dismissed, each counted
// once per message and person and written on the timeline and in the event log.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { parseSdkBody, type SdkMeta, sdkPerson, sdkSource } from '../cdp/sdk-person.js';
import { ComplianceGuardService } from '../compliance/compliance-guard.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';

const LANGUAGES = ['en', 'ar', 'hi'] as const;
type Language = (typeof LANGUAGES)[number];
type Text = { title: string; text: string; button: string | null };
type MessageRow = {
  id: string;
  brand_id: string;
  name: string;
  placement: 'banner' | 'modal';
  category: 'promotional' | 'service';
  content: Partial<Record<Language, Text>>;
  button_url: string | null;
  image_url: string | null;
  segment_id: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  status: 'draft' | 'live' | 'paused' | 'ended';
  given: number;
  shown: number;
  clicked: number;
  dismissed: number;
  created_at: Date;
  updated_at: Date;
};
const ID = /^[A-Za-z0-9_.:@+-]{1,100}$/;
const HTTPS = /^https:\/\/[^\s<>"]+$/;
const MOVES: Record<MessageRow['status'], MessageRow['status'][]> = { draft: ['live', 'ended'], live: ['paused', 'ended'], paused: ['live', 'ended'], ended: [] };
const EVENT_TYPE = { shown: 'message_shown', clicked: 'message_clicked', dismissed: 'message_dismissed' } as const;

export const inAppView = (row: MessageRow) => ({
  id: row.id,
  brandId: row.brand_id,
  name: row.name,
  placement: row.placement,
  category: row.category,
  content: row.content,
  buttonUrl: row.button_url,
  imageUrl: row.image_url,
  segmentId: row.segment_id,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  status: row.status,
  numbers: { given: row.given, shown: row.shown, clicked: row.clicked, dismissed: row.dismissed },
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** The text for this person: their language, else English, else the first one written. */
export function textFor(content: MessageRow['content'], language: string | null | undefined): { language: Language; text: Text } | null {
  const wanted = (LANGUAGES as readonly string[]).includes(language ?? '') ? (language as Language) : null;
  const pick = (wanted && content[wanted] ? wanted : null) ?? (content.en ? 'en' : null) ?? LANGUAGES.find((item) => content[item]) ?? null;
  return pick ? { language: pick, text: content[pick]! } : null;
}

@Injectable()
export class InAppService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
  ) {}

  private visible(company: CompanyContext, brandId: string): boolean {
    return !company.brandIds || company.brandIds.includes(brandId);
  }

  /** GET /v1/inapp/options: the brands and the segments or lists a message can go to. */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows.filter((row) => this.visible(company, row.id));
      const audiences = (await client.query<{ id: string; name: string; kind: string }>(`SELECT id, name, kind FROM segments.segments WHERE status = 'active' ORDER BY name LIMIT 500`)).rows;
      return { brands, audiences };
    });
  }

  /** GET /v1/inapp/messages[?brandId=]. */
  async list(company: CompanyContext, brandId?: string) {
    if (brandId && !isUuid(brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (await client.query<MessageRow>(`SELECT * FROM inapp.messages WHERE ($1::uuid IS NULL OR brand_id = $1) ORDER BY created_at DESC LIMIT 200`, [brandId ?? null])).rows;
      return { items: rows.filter((row) => this.visible(company, row.brand_id)).map(inAppView) };
    });
  }

  private async read(client: pg.PoolClient, company: CompanyContext, body: unknown, partial: MessageRow | null) {
    const input = objectWithOnly(body, ['brandId', 'name', 'placement', 'category', 'content', 'buttonUrl', 'imageUrl', 'segmentId', 'startsAt', 'endsAt']);
    const problems: FieldProblem[] = [];
    const brandId = partial ? partial.brand_id : typeof input.brandId === 'string' && isUuid(input.brandId) ? input.brandId : null;
    if (!brandId) problems.push({ field: 'brandId', code: 'field_required' });
    else if (!partial) {
      const brand = (await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount;
      if (!brand || !this.visible(company, brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    }
    const name = typeof input.name === 'string' ? input.name.trim() : (partial?.name ?? '');
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const placement = (input.placement ?? partial?.placement ?? 'banner') as MessageRow['placement'];
    if (placement !== 'banner' && placement !== 'modal') problems.push({ field: 'placement', code: 'invalid_choice' });
    const category = (input.category ?? partial?.category ?? 'promotional') as MessageRow['category'];
    if (category !== 'promotional' && category !== 'service') problems.push({ field: 'category', code: 'invalid_choice' });
    const content: Partial<Record<Language, Text>> = {};
    const rawContent = input.content === undefined && partial ? partial.content : input.content;
    if (!rawContent || typeof rawContent !== 'object' || Array.isArray(rawContent)) problems.push({ field: 'content', code: 'field_required' });
    else {
      for (const [language, value] of Object.entries(rawContent as Record<string, unknown>)) {
        if (!(LANGUAGES as readonly string[]).includes(language)) {
          problems.push({ field: `content.${language}`, code: 'invalid_choice' });
          continue;
        }
        if (value === null) continue;
        const item = objectWithOnly(value, ['title', 'text', 'button']);
        const title = typeof item.title === 'string' ? item.title.trim() : '';
        const text = typeof item.text === 'string' ? item.text.trim() : '';
        const button = typeof item.button === 'string' && item.button.trim() ? item.button.trim() : null;
        if (!title) problems.push({ field: `content.${language}.title`, code: 'field_required' });
        else if (title.length > 80) problems.push({ field: `content.${language}.title`, code: 'field_too_long' });
        if (!text) problems.push({ field: `content.${language}.text`, code: 'field_required' });
        else if (text.length > 500) problems.push({ field: `content.${language}.text`, code: 'field_too_long' });
        if (button && button.length > 30) problems.push({ field: `content.${language}.button`, code: 'field_too_long' });
        content[language as Language] = { title, text, button };
      }
      if (!Object.keys(content).length) problems.push({ field: 'content.en.title', code: 'field_required' });
    }
    const url = (value: unknown, current: string | null, field: string) => {
      if (value === undefined) return current;
      if (value === null || value === '') return null;
      if (typeof value !== 'string' || !HTTPS.test(value.trim()) || value.length > 500) {
        problems.push({ field, code: 'field_invalid' });
        return null;
      }
      return value.trim();
    };
    const buttonUrl = url(input.buttonUrl, partial?.button_url ?? null, 'buttonUrl');
    const imageUrl = url(input.imageUrl, partial?.image_url ?? null, 'imageUrl');
    if (Object.values(content).some((item) => item.button) && !buttonUrl) problems.push({ field: 'buttonUrl', code: 'field_required' });
    let segmentId = input.segmentId === undefined ? (partial?.segment_id ?? null) : input.segmentId === null || input.segmentId === '' ? null : String(input.segmentId);
    if (segmentId && (!isUuid(segmentId) || !(await client.query(`SELECT 1 FROM segments.segments WHERE id = $1 AND status = 'active'`, [segmentId])).rowCount)) {
      problems.push({ field: 'segmentId', code: 'invalid_choice' });
      segmentId = null;
    }
    const when = (value: unknown, current: Date | null, field: string) => {
      if (value === undefined) return current;
      if (value === null || value === '') return null;
      const date = typeof value === 'string' ? new Date(value) : null;
      if (!date || Number.isNaN(date.getTime())) {
        problems.push({ field, code: 'field_invalid' });
        return null;
      }
      return date;
    };
    const startsAt = when(input.startsAt, partial?.starts_at ?? null, 'startsAt');
    const endsAt = when(input.endsAt, partial?.ends_at ?? null, 'endsAt');
    if (startsAt && endsAt && endsAt <= startsAt) problems.push({ field: 'endsAt', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId: brandId!, name, placement, category, content, buttonUrl, imageUrl, segmentId, startsAt, endsAt };
  }

  /** POST /v1/inapp/messages (content:edit). */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const value = await this.read(client, company, body, null);
      const row = (
        await client.query<MessageRow>(
          `INSERT INTO inapp.messages (brand_id, name, placement, category, content, button_url, image_url, segment_id, starts_at, ends_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
          [value.brandId, value.name, value.placement, value.category, JSON.stringify(value.content), value.buttonUrl, value.imageUrl, value.segmentId, value.startsAt, value.endsAt, company.userId],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'in_app_message', id: row.id, label: row.name }, after: { placement: row.placement, category: row.category, languages: Object.keys(value.content), segmentId: row.segment_id, status: row.status } });
      return inAppView(row);
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<MessageRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<MessageRow>('SELECT * FROM inapp.messages WHERE id = $1', [id])).rows[0];
    if (!row || !this.visible(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** PUT /v1/inapp/messages/:id (content:edit; an ended message is kept as it was). */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (before.status === 'ended') throw new ApiError(409, 'inapp_message_ended');
      const value = await this.read(client, company, body, before);
      const row = (
        await client.query<MessageRow>(
          `UPDATE inapp.messages SET name = $2, placement = $3, category = $4, content = $5, button_url = $6, image_url = $7, segment_id = $8, starts_at = $9, ends_at = $10, updated_at = now()
            WHERE id = $1 RETURNING *`,
          [id, value.name, value.placement, value.category, JSON.stringify(value.content), value.buttonUrl, value.imageUrl, value.segmentId, value.startsAt, value.endsAt],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'in_app_message', id, label: row.name }, before: { name: before.name, placement: before.placement, category: before.category, segmentId: before.segment_id }, after: { name: row.name, placement: row.placement, category: row.category, segmentId: row.segment_id } });
      return inAppView(row);
    });
  }

  /** POST /v1/inapp/messages/:id/status { status: live | paused | ended } (content:edit). */
  async setStatus(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const status = objectWithOnly(body, ['status']).status as MessageRow['status'];
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (!MOVES[before.status].includes(status)) throw new ApiError(409, 'inapp_status_not_allowed');
      const row = (await client.query<MessageRow>('UPDATE inapp.messages SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, status])).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'in_app_message', id, label: row.name }, before: { status: before.status }, after: { status } });
      return inAppView(row);
    });
  }

  /**
   * POST /v1/public/cdp/in-app { writeKey?, userId?, anonymousId?, deviceId?, language? }: the
   * identified person's current messages of the source's brand (at most 3), each given once.
   */
  async fetch(raw: unknown, meta: SdkMeta, now = new Date()) {
    const body = objectWithOnly(parseSdkBody(raw), ['writeKey', 'userId', 'anonymousId', 'deviceId', 'language']);
    const ids = { userId: typeof body.userId === 'string' && ID.test(body.userId) ? body.userId : null, anonymousId: typeof body.anonymousId === 'string' && ID.test(body.anonymousId) ? body.anonymousId : null, deviceId: typeof body.deviceId === 'string' && ID.test(body.deviceId) ? body.deviceId : null };
    const source = await sdkSource(this.database, body, meta, 'in-app', 6000);
    if (!source.brand_id) return { messages: [], reason: 'no_brand' };
    const found = await this.database.inTenant(source.tenant_id, async (client) => {
      const who = await sdkPerson(client, this.config.authSecret, source, ids);
      if (!who.contactId) return null;
      const contact = (await client.query<{ language: string | null }>('SELECT language FROM contacts.contacts WHERE id = $1', [who.contactId])).rows[0];
      const candidates = (
        await client.query<MessageRow>(
          `SELECT m.* FROM inapp.messages m
            WHERE m.brand_id = $1 AND m.status = 'live' AND (m.starts_at IS NULL OR m.starts_at <= $3) AND (m.ends_at IS NULL OR m.ends_at > $3)
              AND NOT EXISTS (SELECT 1 FROM inapp.deliveries d WHERE d.message_id = m.id AND d.contact_id = $2)
              AND (m.segment_id IS NULL OR EXISTS (SELECT 1 FROM segments.memberships s WHERE s.segment_id = m.segment_id AND s.contact_id = $2))
            ORDER BY m.created_at LIMIT 3`,
          [source.brand_id, who.contactId, now],
        )
      ).rows;
      return { contactId: who.contactId, language: (typeof body.language === 'string' ? body.language : null) ?? contact?.language ?? null, candidates };
    });
    if (!found || !found.candidates.length) return { messages: [] };
    const out: Array<Record<string, unknown>> = [];
    for (const message of found.candidates) {
      const chosen = textFor(message.content, found.language);
      if (!chosen) continue;
      const [result] = await this.guard.checkMany(source.tenant_id, { channel: 'inapp', category: message.category, stage: 'send', content: { text: `${chosen.text.title}\n${chosen.text.text}`, language: chosen.language } }, [{ contactId: found.contactId, governorRef: `inapp:${randomUUID()}`, dedupKey: `inapp:${message.id}` }], 'en', now);
      // Held (consent, quiet hours, caps): not given now; asked again at the next fetch.
      if (result!.decision === 'block') continue;
      const delivery = await this.database.inTenant(source.tenant_id, async (client) => {
        const inserted = await client.query<{ id: string }>(`INSERT INTO inapp.deliveries (message_id, contact_id, decision, given_at) VALUES ($1, $2, 'given', $3) ON CONFLICT DO NOTHING RETURNING id`, [message.id, found.contactId, now]);
        if (!inserted.rows[0]) return null;
        await client.query('UPDATE inapp.messages SET given = given + 1 WHERE id = $1', [message.id]);
        return inserted.rows[0].id;
      });
      if (!delivery) continue;
      out.push({
        deliveryId: delivery,
        placement: message.placement,
        language: chosen.language,
        dir: chosen.language === 'ar' ? 'rtl' : 'ltr',
        title: chosen.text.title,
        text: chosen.text.text,
        button: chosen.text.button,
        buttonUrl: chosen.text.button ? message.button_url : null,
        imageUrl: message.image_url,
      });
    }
    return { messages: out };
  }

  /** POST /v1/public/cdp/in-app-event { deliveryId, event: shown | clicked | dismissed }: counted once each. */
  async event(raw: unknown, meta: SdkMeta, now = new Date()) {
    const body = objectWithOnly(parseSdkBody(raw), ['writeKey', 'deliveryId', 'event']);
    const kind = body.event as keyof typeof EVENT_TYPE;
    const problems: FieldProblem[] = [];
    if (typeof body.deliveryId !== 'string' || !isUuid(body.deliveryId)) problems.push({ field: 'deliveryId', code: 'field_required' });
    if (typeof kind !== 'string' || !Object.hasOwn(EVENT_TYPE, kind)) problems.push({ field: 'event', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const source = await sdkSource(this.database, body, meta, 'in-app-event', 20000);
    return this.database.inTenant(source.tenant_id, async (client) => {
      const delivery = (
        await client.query<{ id: string; message_id: string; contact_id: string; brand_id: string; name: string }>(
          `SELECT d.id, d.message_id, d.contact_id, m.brand_id, m.name FROM inapp.deliveries d JOIN inapp.messages m ON m.id = d.message_id WHERE d.id = $1 AND d.decision = 'given'`,
          [body.deliveryId],
        )
      ).rows[0];
      if (!delivery || (source.brand_id && delivery.brand_id !== source.brand_id)) throw ApiError.invalidFields([{ field: 'deliveryId', code: 'invalid_choice' }]);
      const column = `${kind}_at`;
      const changed = await client.query(`UPDATE inapp.deliveries SET ${column} = $2 WHERE id = $1 AND ${column} IS NULL`, [delivery.id, now]);
      if (!changed.rowCount) return { counted: false };
      await client.query(`UPDATE inapp.messages SET ${kind} = ${kind} + 1 WHERE id = $1`, [delivery.message_id]);
      await this.contactEvents.record(client, { contactId: delivery.contact_id, type: EVENT_TYPE[kind], channel: 'inapp', occurredAt: now, source: 'inapp_sdk', summary: { message: delivery.message_id, name: delivery.name.slice(0, 120) } });
      return { counted: true };
    });
  }
}
