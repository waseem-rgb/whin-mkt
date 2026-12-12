// M26-06: live email content (WD-356, WD-390). A live item (countdown, stock or weather) is placed in an
// email as {{live_<key>}}; each message gets its own signed, expiring picture address (it names the
// message, not the person), and the picture is drawn when
// the email is opened: the time left now, the product's stock now, the weather for the person's city
// today (PRACTICE weather: seasonal values, no paid service). People without profiling consent see
// the item's own city, not theirs.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { checkLimits, firstInWindow } from '../identity/request-limits.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { MOVES, type Status, visibleBrand } from './blocks.service.js';
import { countdownFace, NEUTRAL, drawFace, type LiveFace, LIVE_KINDS, type LiveKind, liveMarker, liveSignature, readLive, signLive, stockFace, weatherFace } from './live-rules.js';
import { loadPerson } from './person-context.js';
import { KEY, type Language, LANGUAGES, textIn } from './personal-rules.js';
import { PRACTICE_CITIES, PracticeWeather, type WeatherSource } from './weather.js';

type Caption = { text: string };

/** Public picture limits: per address and per live item, a minute (email image proxies share addresses). */
export const LIVE_PER_IP = 300;
export const LIVE_PER_ITEM = 6000;
/** An open of one message's picture is counted at most once in this many seconds. */
export const OPEN_COUNT_SECONDS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type LiveRow = {
  id: string;
  brand_id: string;
  key: string;
  name: string;
  kind: LiveKind;
  ends_at: Date | null;
  product_id: string | null;
  low_at: number;
  city: string | null;
  caption: Partial<Record<Language, Caption>>;
  status: Status;
  opens: number;
  last_opened_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const liveView = (row: LiveRow, product: { name: string; stock: number | null } | null) => ({
  id: row.id,
  brandId: row.brand_id,
  key: row.key,
  variable: `{{live_${row.key}}}`,
  name: row.name,
  kind: row.kind,
  endsAt: row.ends_at,
  productId: row.product_id,
  product,
  lowAt: row.low_at,
  city: row.city,
  caption: row.caption,
  status: row.status,
  opens: row.opens,
  lastOpenedAt: row.last_opened_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

@Injectable()
export class LiveService {
  private readonly weather: WeatherSource = new PracticeWeather();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async product(client: pg.PoolClient, id: string | null) {
    if (!id) return null;
    const row = (await client.query<{ name: string; stock: number | null }>('SELECT name, stock FROM personal.products WHERE id = $1', [id])).rows[0];
    return row ?? null;
  }

  /** GET /v1/personal/live: the live items (not archived), the practice cities. */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (await client.query<LiveRow>(`SELECT * FROM personal.live_items WHERE status <> 'archived' ORDER BY created_at DESC LIMIT 200`)).rows.filter((row) => visibleBrand(company, row.brand_id));
      const items = [];
      for (const row of rows) items.push(liveView(row, await this.product(client, row.product_id)));
      return { items, cities: PRACTICE_CITIES, practiceWeather: this.weather.practice };
    });
  }

  private async read(client: pg.PoolClient, company: CompanyContext, body: unknown, partial: LiveRow | null) {
    const input = objectWithOnly(body, ['brandId', 'key', 'name', 'kind', 'endsAt', 'productId', 'lowAt', 'city', 'caption']);
    const problems: FieldProblem[] = [];
    const brandId = partial ? partial.brand_id : typeof input.brandId === 'string' && isUuid(input.brandId) ? input.brandId : null;
    if (!brandId) problems.push({ field: 'brandId', code: 'field_required' });
    else if (!partial && (!visibleBrand(company, brandId) || !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount)) problems.push({ field: 'brandId', code: 'invalid_choice' });
    const key = partial ? partial.key : typeof input.key === 'string' ? input.key.trim() : '';
    if (!partial && (!key || !KEY.test(key))) problems.push({ field: 'key', code: key ? 'field_invalid' : 'field_required' });
    const name = typeof input.name === 'string' ? input.name.trim() : (partial?.name ?? '');
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const kind = (partial ? partial.kind : input.kind) as LiveKind;
    if (!(LIVE_KINDS as readonly string[]).includes(kind)) problems.push({ field: 'kind', code: kind ? 'invalid_choice' : 'field_required' });
    let endsAt = partial?.ends_at ?? null;
    if (input.endsAt !== undefined) {
      const date = typeof input.endsAt === 'string' ? new Date(input.endsAt) : null;
      if (!date || Number.isNaN(date.getTime())) problems.push({ field: 'endsAt', code: 'field_invalid' });
      else endsAt = date;
    }
    if (kind === 'countdown' && !endsAt) problems.push({ field: 'endsAt', code: 'field_required' });
    let productId = partial?.product_id ?? null;
    if (input.productId !== undefined) {
      productId = typeof input.productId === 'string' && isUuid(input.productId) ? input.productId : null;
      if (productId && !(await client.query('SELECT 1 FROM personal.products WHERE id = $1 AND active', [productId])).rowCount) productId = null;
      if (!productId) problems.push({ field: 'productId', code: 'invalid_choice' });
    }
    if (kind === 'stock' && !productId && input.productId === undefined) problems.push({ field: 'productId', code: 'field_required' });
    let lowAt = partial?.low_at ?? 10;
    if (input.lowAt !== undefined) {
      if (typeof input.lowAt !== 'number' || !Number.isInteger(input.lowAt) || input.lowAt < 0 || input.lowAt > 10000) problems.push({ field: 'lowAt', code: 'field_invalid' });
      else lowAt = input.lowAt;
    }
    let city = partial?.city ?? null;
    if (input.city !== undefined) {
      city = typeof input.city === 'string' && input.city.trim() ? input.city.trim() : null;
      if (city && !PRACTICE_CITIES.some((item) => item.toLowerCase() === city!.toLowerCase())) problems.push({ field: 'city', code: 'invalid_choice' });
    }
    if (kind === 'weather' && !city) problems.push({ field: 'city', code: 'field_required' });
    let caption = partial?.caption ?? {};
    if (input.caption !== undefined) {
      caption = {};
      const raw = input.caption && typeof input.caption === 'object' ? (input.caption as Record<string, unknown>) : {};
      for (const [language, value] of Object.entries(raw)) {
        if (!(LANGUAGES as readonly string[]).includes(language)) problems.push({ field: `caption.${language}`, code: 'invalid_choice' });
        else if (typeof value !== 'string' || value.trim().length > 120) problems.push({ field: `caption.${language}`, code: 'field_invalid' });
        else if (value.trim()) caption[language as Language] = { text: value.trim() };
      }
    }
    if (!Object.keys(caption).length) problems.push({ field: 'caption.en', code: 'field_required' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId: brandId!, key, name, kind, endsAt, productId, lowAt, city, caption };
  }

  /** POST /v1/personal/live (content:edit). */
  async create(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const value = await this.read(client, company, body, null);
      if ((await client.query('SELECT 1 FROM personal.live_items WHERE brand_id = $1 AND key = $2', [value.brandId, value.key])).rowCount) throw new ApiError(409, 'personal_key_taken');
      const row = (
        await client.query<LiveRow>(
          `INSERT INTO personal.live_items (brand_id, key, name, kind, ends_at, product_id, low_at, city, caption, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [value.brandId, value.key, value.name, value.kind, value.endsAt, value.productId, value.lowAt, value.city, JSON.stringify(value.caption), company.userId],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'live_item', id: row.id, label: row.name }, after: { key: row.key, kind: row.kind, endsAt: row.ends_at, productId: row.product_id, city: row.city, status: row.status } });
      return liveView(row, await this.product(client, row.product_id));
    });
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<LiveRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<LiveRow>('SELECT * FROM personal.live_items WHERE id = $1', [id])).rows[0];
    if (!row || !visibleBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** PUT /v1/personal/live/:id (content:edit). */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (before.status === 'archived') throw new ApiError(409, 'personal_archived');
      const value = await this.read(client, company, body, before);
      const row = (
        await client.query<LiveRow>(`UPDATE personal.live_items SET name = $2, ends_at = $3, product_id = $4, low_at = $5, city = $6, caption = $7, updated_at = now() WHERE id = $1 RETURNING *`, [
          id,
          value.name,
          value.endsAt,
          value.productId,
          value.lowAt,
          value.city,
          JSON.stringify(value.caption),
        ])
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'live_item', id, label: row.name },
        before: { name: before.name, endsAt: before.ends_at, productId: before.product_id, lowAt: before.low_at, city: before.city },
        after: { name: row.name, endsAt: row.ends_at, productId: row.product_id, lowAt: row.low_at, city: row.city },
      });
      return liveView(row, await this.product(client, row.product_id));
    });
  }

  /** POST /v1/personal/live/:id/status { status } (content:edit). */
  async setStatus(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const status = objectWithOnly(body, ['status']).status as Status;
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (!MOVES[before.status].includes(status)) throw new ApiError(409, 'personal_status_not_allowed');
      const row = (await client.query<LiveRow>('UPDATE personal.live_items SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, status])).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'live_item', id, label: row.name }, before: { status: before.status }, after: { status } });
      return liveView(row, await this.product(client, row.product_id));
    });
  }

  /** What the picture shows now for this item and person. */
  private async face(client: pg.PoolClient, row: LiveRow, contactId: string | null, now: Date): Promise<LiveFace> {
    if (row.kind === 'countdown') return countdownFace(row.ends_at ?? now, now);
    if (row.kind === 'stock') return stockFace((await this.product(client, row.product_id))?.stock ?? null, row.low_at);
    const person = contactId ? await loadPerson(client, contactId) : null;
    const own = person?.profiling && person.city ? this.weather.weather(person.city, now) : null;
    return weatherFace(own ?? this.weather.weather(row.city ?? '', now));
  }

  /** GET /v1/personal/live/:id/picture (campaigns:view): the picture as it would look now (no person). */
  async preview(company: CompanyContext, id: string, now = new Date()): Promise<Buffer> {
    return this.database.inTenant(company.tenantId, async (client) => drawFace(await this.face(client, await this.row(client, company, id), null, now)));
  }

  /**
   * Send time: the {{live_<key>}} markers of the recipients (finished into pictures by finishLive). The
   * recipient ref is the email message id: the token names the message, never the person.
   */
  async valuesForSend(client: pg.PoolClient, tenantId: string, brandId: string, keys: string[], recipients: { contactId: string | null; ref: string }[], language: Language, now = new Date()): Promise<Map<string, Record<string, string>>> {
    const out = new Map<string, Record<string, string>>();
    const rows = (await client.query<LiveRow>(`SELECT * FROM personal.live_items WHERE brand_id = $1 AND key = ANY($2::text[]) AND status = 'live'`, [brandId, keys])).rows;
    if (!rows.length) return out;
    for (const recipient of recipients) {
      const values: Record<string, string> = {};
      const messageId = UUID.test(recipient.ref) ? recipient.ref : null;
      for (const row of rows) {
        const caption = textIn(row.caption, language);
        const token = signLive(this.config.authSecret, { tenantId, itemId: row.id, messageId, language }, now);
        values[`live_${row.key}`] = liveMarker(token, caption?.text.text ?? row.name);
      }
      out.set(recipient.ref, values);
    }
    return out;
  }

  /**
   * GET /v1/public/live/:token.png: the picture at open time (never cached). Limited per address and per
   * item; 404 when the token does not verify or the item is gone; a neutral picture when the item is
   * paused or archived or the token's last day has passed. An open is counted at most once a minute per
   * message. The person (for their city) is found from the message, on the server.
   */
  async picture(token: string, clientIp: string | null, now = new Date()): Promise<Buffer> {
    await checkLimits(this.database.pool, [{ key: `live:ip:${clientIp || 'unknown'}`, max: LIVE_PER_IP, seconds: 60 }]);
    const parts = readLive(this.config.authSecret, token);
    if (!parts) throw ApiError.notFound();
    await checkLimits(this.database.pool, [{ key: `live:item:${parts.itemId}`, max: LIVE_PER_ITEM, seconds: 60 }]);
    return this.database.inTenant(parts.tenantId, async (client) => {
      const row = (await client.query<LiveRow>('SELECT * FROM personal.live_items WHERE id = $1', [parts.itemId])).rows[0];
      if (!row) throw ApiError.notFound();
      // Paused, archived or past its last day: a neutral picture (the email was sent; it must not break).
      if (row.status !== 'live' || now >= parts.expiresAt) return drawFace(NEUTRAL);
      if (await firstInWindow(this.database.pool, `live-open:${liveSignature(token)}`, OPEN_COUNT_SECONDS)) {
        await client.query('UPDATE personal.live_items SET opens = opens + 1, last_opened_at = $2 WHERE id = $1', [row.id, now]);
      }
      const contactId = parts.messageId ? ((await client.query<{ contact_id: string | null }>('SELECT contact_id FROM email.send_messages WHERE id = $1', [parts.messageId])).rows[0]?.contact_id ?? null) : null;
      return drawFace(await this.face(client, row, contactId, now));
    });
  }
}
