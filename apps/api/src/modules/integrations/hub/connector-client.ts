// M22-01: how the engine talks to a provider. The mock reads and writes the provider's records in
// integrations.hub_mock_objects (this machine only); the live client calls the provider over HTTPS
// with the sealed token, through the URL policy. Live pulls wait for the owner's sandbox accounts
// (WD-259): the live client tests the credential and refreshes tokens; pulling answers live_not_ready.
import type pg from 'pg';
import type { HeaderReader } from './signatures.js';
import { checkAddress, type UrlPolicyOptions } from '../url-policy.js';

export type RemoteRecord = { id: string; data: Record<string, unknown>; updatedAt: string };
export type PullPage = { items: RemoteRecord[]; nextCursor: string | null; hasMore: boolean };

/** Why a call failed. `temporary` failures are tried again by the job queue; the others stop. */
export const HUB_REASONS = ['credential_rejected', 'permission_missing', 'not_reachable', 'rate_limited', 'temporary_failure', 'live_not_ready', 'region_not_allowed', 'secret_unreadable', 'token_refresh_failed', 'not_configured'] as const;
export type HubReason = (typeof HUB_REASONS)[number];
const TEMPORARY: readonly HubReason[] = ['not_reachable', 'rate_limited', 'temporary_failure'];

export class ConnectorError extends Error {
  constructor(readonly reason: HubReason) {
    super(reason);
  }
  get temporary(): boolean {
    return TEMPORARY.includes(this.reason);
  }
}

export interface ConnectorClient {
  test(): Promise<{ account: string }>;
  pull(object: string, cursor: string | null, limit: number): Promise<PullPage>;
  get(object: string, id: string): Promise<RemoteRecord | null>;
  /** Out: records sent to the provider (WHIN-MKT contacts, conversions, warehouse rows). */
  push(object: string, records: RemoteRecord[]): Promise<number>;
}

/** The local mock provider: its records live in hub_mock_objects, inside the company's transaction. */
export class MockClient implements ConnectorClient {
  constructor(
    private readonly client: pg.PoolClient,
    private readonly provider: string,
    private readonly accountLabel: string,
  ) {}

  async test(): Promise<{ account: string }> {
    return { account: this.accountLabel };
  }

  async pull(object: string, cursor: string | null, limit: number): Promise<PullPage> {
    const after = cursor && /^\d+$/.test(cursor) ? cursor : '0';
    const { rows } = await this.client.query<{ external_id: string; data: Record<string, unknown>; seq: string; updated_at: Date }>(
      `SELECT external_id, data, seq, updated_at FROM integrations.hub_mock_objects WHERE provider = $1 AND object = $2 AND seq > $3::bigint ORDER BY seq LIMIT $4`,
      [this.provider, object, after, limit + 1],
    );
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => ({ id: row.external_id, data: row.data, updatedAt: row.updated_at.toISOString() })),
      nextCursor: page.length ? page[page.length - 1]!.seq : cursor,
      hasMore: rows.length > limit,
    };
  }

  async get(object: string, id: string): Promise<RemoteRecord | null> {
    const { rows } = await this.client.query<{ data: Record<string, unknown>; updated_at: Date }>(
      'SELECT data, updated_at FROM integrations.hub_mock_objects WHERE provider = $1 AND object = $2 AND external_id = $3',
      [this.provider, object, id],
    );
    return rows[0] ? { id, data: rows[0].data, updatedAt: rows[0].updated_at.toISOString() } : null;
  }

  /** Like a CRM update: the fields sent replace those fields; a record that would not change is left alone. */
  async push(object: string, records: RemoteRecord[]): Promise<number> {
    if (!records.length) return 0;
    const result = await this.client.query(
      `INSERT INTO integrations.hub_mock_objects AS o (provider, object, external_id, data, updated_at)
       SELECT $1, $2, x.id, x.data, now() FROM jsonb_to_recordset($3::jsonb) AS x(id text, data jsonb)
       ON CONFLICT (tenant_id, provider, object, external_id) DO UPDATE SET data = o.data || EXCLUDED.data, seq = nextval('integrations.hub_mock_objects_seq_seq'), updated_at = now()
       WHERE (o.data || EXCLUDED.data) IS DISTINCT FROM o.data`,
      [this.provider, object, JSON.stringify(records.map((record) => ({ id: record.id, data: record.data })))],
    );
    return result.rowCount ?? 0;
  }
}

/** Where the live client checks a credential (a cheap "who am I" call), per provider. */
const LIVE_TEST: Record<string, string> = {
  hubspot: 'https://api.hubapi.com/account-info/v3/details',
  salesforce: 'https://login.salesforce.com/services/oauth2/userinfo',
  zoho_crm: 'https://www.zohoapis.in/crm/v6/org',
  stripe: 'https://api.stripe.com/v1/balance',
  razorpay: 'https://api.razorpay.com/v1/payments?count=1',
  intercom: 'https://api.intercom.io/me',
  slack: 'https://slack.com/api/auth.test',
};

/**
 * The live provider. Only the credential test is wired (and untested here: no sandbox accounts, WD-259);
 * pulls and pushes answer live_not_ready so a live connection never pretends to sync.
 */
export class LiveClient implements ConnectorClient {
  constructor(
    private readonly provider: string,
    private readonly secrets: Record<string, string>,
    private readonly policy: UrlPolicyOptions,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async test(): Promise<{ account: string }> {
    const url = LIVE_TEST[this.provider];
    if (!url) throw new ConnectorError('live_not_ready');
    try {
      await checkAddress(url, this.policy);
    } catch {
      throw new ConnectorError('not_reachable');
    }
    const token = this.secrets.accessToken ?? this.secrets.secretKey ?? this.secrets.apiKey ?? this.secrets.token ?? '';
    let response: Response;
    try {
      response = await this.fetcher(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000), redirect: 'error' });
    } catch {
      throw new ConnectorError('not_reachable');
    }
    if (response.status === 401) throw new ConnectorError('credential_rejected');
    if (response.status === 403) throw new ConnectorError('permission_missing');
    if (response.status === 429) throw new ConnectorError('rate_limited');
    if (!response.ok) throw new ConnectorError('temporary_failure');
    return { account: this.provider };
  }

  async pull(): Promise<PullPage> {
    throw new ConnectorError('live_not_ready');
  }

  async get(): Promise<RemoteRecord | null> {
    throw new ConnectorError('live_not_ready');
  }

  async push(): Promise<number> {
    throw new ConnectorError('live_not_ready');
  }
}

/** A provider webhook, read into records (the engine applies them like a sync page). */
export type WebhookItem = { object: string; id: string; data?: Record<string, unknown> };
export type ParsedWebhook = { eventId: string | null; topic: string; items: WebhookItem[] };
export type WebhookParser = (body: unknown, header: HeaderReader) => ParsedWebhook | null;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const idText = (value: unknown): string | null => (typeof value === 'string' && /^[A-Za-z0-9_.:@-]{1,200}$/.test(value) ? value : typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : null);

/**
 * The WHINORA envelope (Salesforce and Zoho CRM relays): `{ id, type: "<thing>.<what>", createdAt,
 * data: { id } }`. The thing names the object (contact, account, deal); others are kept as ignored.
 */
function envelope(objects: Record<string, string>): WebhookParser {
  return (body) => {
    if (!isObject(body) || typeof body.type !== 'string' || !/^[a-z_]{1,40}\.[a-z_]{1,40}$/.test(body.type)) return null;
    const eventId = idText(body.id);
    if (!eventId || !isObject(body.data)) return null;
    const id = idText(body.data.id);
    if (!id) return null;
    const object = objects[body.type.split('.')[0]!];
    return { eventId, topic: body.type, items: object ? [{ object, id }] : [] };
  };
}

const STORE_TOPICS: Record<string, string> = { orders: 'orders', order: 'orders', refunds: 'refunds', refund: 'refunds', checkouts: 'checkouts', customers: 'customers', customer: 'customers' };

/** Shopify and WooCommerce: the record itself, its topic in a header ("orders/create", "order.created"). */
function storeTopic(topicHeader: string, split: RegExp): WebhookParser {
  return (body, header) => {
    const topic = header(topicHeader);
    if (!isObject(body) || !topic || !/^[a-z_]{1,40}[./][a-z_]{1,40}$/.test(topic)) return null;
    const id = idText(body.id);
    if (!id) return null;
    const object = STORE_TOPICS[topic.split(split)[0]!];
    return { eventId: null, topic, items: object ? [{ object, id, data: body }] : [] };
  };
}

/** Each provider's webhook reader. Later stories add theirs. */
export const WEBHOOK_PARSERS: Record<string, WebhookParser> = {
  shopify: storeTopic('x-shopify-topic', /\//),
  woocommerce: storeTopic('x-wc-webhook-topic', /\./),
  freshdesk: envelope({ ticket: 'tickets' }),
  // Zendesk event webhooks: `{ type: "zen:event-type:ticket.<what>", id, detail: { id, … } }`.
  zendesk: (body) => {
    if (!isObject(body) || typeof body.type !== 'string' || !isObject(body.detail)) return null;
    const id = idText(body.detail.id);
    if (!id) return null;
    return { eventId: idText(body.id), topic: body.type.slice(0, 80), items: body.type.includes(':ticket.') ? [{ object: 'tickets', id }] : [] };
  },
  // Intercom: `{ type: "notification_event", topic: "ticket.created", id, data: { item: { type, id } } }`.
  intercom: (body) => {
    if (!isObject(body) || typeof body.topic !== 'string' || !isObject(body.data) || !isObject(body.data.item)) return null;
    const id = idText(body.data.item.id);
    if (!id) return null;
    return { eventId: idText(body.id), topic: body.topic.slice(0, 80), items: body.topic.startsWith('ticket.') ? [{ object: 'tickets', id }] : [] };
  },
  // Razorpay: `{ event: "payment.captured", payload: { payment: { entity } } }` (refund.* the same).
  razorpay: (body) => {
    if (!isObject(body) || typeof body.event !== 'string' || !isObject(body.payload)) return null;
    const [thing] = body.event.split('.');
    const holder = thing === 'payment' || thing === 'refund' ? body.payload[thing!] : null;
    const entity = isObject(holder) && isObject(holder.entity) ? holder.entity : null;
    const id = entity ? idText(entity.id) : null;
    if (!entity || !id) return { eventId: null, topic: body.event.slice(0, 80), items: [] };
    return { eventId: null, topic: body.event.slice(0, 80), items: [{ object: thing === 'payment' ? 'payments' : 'refunds', id, data: entity }] };
  },
  // Stripe: `{ id: "evt_…", type: "payment_intent.succeeded", data: { object } }` (refund.* the same).
  stripe: (body) => {
    if (!isObject(body) || typeof body.type !== 'string' || !isObject(body.data) || !isObject(body.data.object)) return null;
    const eventId = idText(body.id);
    const object = body.data.object;
    const id = idText(object.id);
    const kind = body.type.startsWith('payment_intent.') ? 'payments' : body.type.startsWith('refund.') || body.type === 'charge.refund.updated' ? 'refunds' : null;
    return { eventId, topic: body.type.slice(0, 80), items: kind && id ? [{ object: kind, id, data: object }] : [] };
  },
  // Magento (Adobe Commerce webhooks): `{ event: "observer.<name>", data: { entity_id, … } }`.
  magento: (body) => {
    if (!isObject(body) || typeof body.event !== 'string' || body.event.length > 120 || !isObject(body.data)) return null;
    const id = idText(body.data.entity_id);
    if (!id) return null;
    const name = body.event;
    const object = /sales_order_place/.test(name) ? 'orders' : /creditmemo/.test(name) ? 'refunds' : /quote/.test(name) ? 'checkouts' : /customer/.test(name) ? 'customers' : null;
    return { eventId: null, topic: name.slice(0, 80), items: object ? [{ object, id, data: body.data }] : [] };
  },
  salesforce: envelope({ contact: 'contacts', account: 'accounts', deal: 'opportunity_stages' }),
  zoho_crm: envelope({ contact: 'contacts', account: 'accounts', deal: 'deal_stages' }),
  // HubSpot: a list of up to 100 events naming objects (contact.creation, contact.propertyChange…).
  hubspot: (body) => {
    if (!Array.isArray(body) || !body.length || body.length > 100) return null;
    const items: WebhookItem[] = [];
    for (const event of body) {
      if (!isObject(event) || typeof event.subscriptionType !== 'string') return null;
      const id = idText(event.objectId);
      if (!id) return null;
      if (event.subscriptionType.startsWith('contact.')) items.push({ object: 'contacts', id });
      else if (event.subscriptionType.startsWith('company.')) items.push({ object: 'companies', id });
      else if (event.subscriptionType.startsWith('deal.')) items.push({ object: 'deal_stages', id });
    }
    const first = body[0] as Record<string, unknown>;
    return { eventId: idText(first.eventId), topic: String(first.subscriptionType).slice(0, 80), items };
  },
};

export { isObject, idText };
