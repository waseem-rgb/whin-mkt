// M22: what the connector screens read from /v1/connectors, and the message keys of the catalogue's
// fixed words (categories, statuses, objects, fields, reasons), written out so every key exists.
import type { MessageKey } from '@/i18n/catalogue';

export type ConnectorStatus = 'not_connected' | 'connecting' | 'connected' | 'failed';
export type Counts = Record<string, Record<string, number>>;
export type Connector = {
  provider: string;
  name: string;
  category: string;
  auth: 'oauth' | 'keys';
  ready: boolean;
  status: ConnectorStatus;
  statusReason: string | null;
  mode: 'mock' | 'live';
  accountLabel: string | null;
  credentialLast4: string | null;
  settings: Record<string, string>;
  connectedAt: string | null;
  lastSyncedAt: string | null;
  syncEveryMinutes: number | null;
  totalCounts: Counts;
  webhook: boolean;
  webhookUrl: string | null;
  hasWebhookSecret: boolean;
  liveLocation: string;
  objects: { key: string; kind: string; direction: 'in' | 'out'; mappable: boolean }[];
  credentialFields: { key: string; secret: boolean; required: boolean; kind: string }[];
};
export type SyncRun = { id: string; trigger: string; status: string; tries: number; counts: Counts; errorCode: string | null; requestedBy: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null };
export type WebhookEvent = { eventId: string; topic: string; status: string; counts: Counts; receivedAt: string };
export type ConnectorDetail = Connector & {
  runs: SyncRun[];
  webhookEvents: WebhookEvent[];
  mapping: Record<string, Record<string, string | null>>;
  targets: { key: string; label: string | null }[];
  mockFailures: { remaining: number; kind: string } | null;
  can: { manage: boolean };
};

/** Loads the connector again (a panel calls it after a change). */
export type Reload = () => Promise<void>;

export const CATEGORY_ORDER = ['crm', 'store', 'payments', 'support', 'analytics', 'warehouse', 'collaboration'] as const;

export const CATEGORY_KEYS: Record<string, MessageKey> = {
  crm: 'hub.category.crm',
  store: 'hub.category.store',
  payments: 'hub.category.payments',
  support: 'hub.category.support',
  analytics: 'hub.category.analytics',
  warehouse: 'hub.category.warehouse',
  collaboration: 'hub.category.collaboration',
};

export const STATUS_KEYS: Record<ConnectorStatus, MessageKey> = {
  not_connected: 'hub.status.notConnected',
  connecting: 'hub.status.connecting',
  connected: 'hub.status.connected',
  failed: 'hub.status.failed',
};
export const STATUS_TONES = { not_connected: 'neutral', connecting: 'info', connected: 'success', failed: 'error' } as const;

export const OBJECT_KEYS: Record<string, MessageKey> = {
  contacts: 'hub.object.contacts',
  accounts: 'hub.object.companies',
  companies: 'hub.object.companies',
  opportunity_stages: 'hub.object.dealStages',
  deal_stages: 'hub.object.dealStages',
  contacts_out: 'hub.object.contactsOut',
  customers: 'hub.object.customers',
  orders: 'hub.object.orders',
  refunds: 'hub.object.refunds',
  checkouts: 'hub.object.checkouts',
  payments: 'hub.object.payments',
  tickets: 'hub.object.tickets',
  conversions: 'hub.object.conversions',
  daily: 'hub.object.daily',
  export: 'hub.object.export',
  segment: 'hub.object.events',
  slack: 'hub.object.messages',
  teams: 'hub.object.messages',
  models: 'hub.warehouse.models',
  audiences: 'hub.warehouse.audiences',
};

export const REASON_KEYS: Record<string, MessageKey> = {
  credential_rejected: 'hub.reason.credentialRejected',
  permission_missing: 'hub.reason.permissionMissing',
  not_reachable: 'hub.reason.notReachable',
  rate_limited: 'hub.reason.rateLimited',
  temporary_failure: 'hub.reason.temporaryFailure',
  live_not_ready: 'hub.reason.liveNotReady',
  region_not_allowed: 'hub.reason.regionNotAllowed',
  secret_unreadable: 'hub.reason.secretUnreadable',
  token_refresh_failed: 'hub.reason.tokenRefreshFailed',
  not_configured: 'hub.reason.notConfigured',
};

export const FIELD_KEYS: Record<string, MessageKey> = {
  shopDomain: 'hub.field.shopDomain',
  storeUrl: 'hub.field.storeUrl',
  consumerKey: 'hub.field.consumerKey',
  consumerSecret: 'hub.field.consumerSecret',
  accessToken: 'hub.field.accessToken',
  keyId: 'hub.field.keyId',
  keySecret: 'hub.field.keySecret',
  secretKey: 'hub.field.secretKey',
  subdomain: 'hub.field.subdomain',
  domain: 'hub.field.domain',
  apiKey: 'hub.field.apiKey',
  measurementId: 'hub.field.measurementId',
  propertyId: 'hub.field.propertyId',
  account: 'hub.field.account',
  user: 'hub.field.user',
  privateKey: 'hub.field.privateKey',
  projectId: 'hub.field.projectId',
  serviceAccountJson: 'hub.field.serviceAccountJson',
  host: 'hub.field.host',
  token: 'hub.field.token',
  sharedSecret: 'hub.field.sharedSecret',
};

export const TARGET_KEYS: Record<string, MessageKey> = {
  email: 'hub.target.email',
  phone: 'hub.target.phone',
  first_name: 'hub.target.firstName',
  last_name: 'hub.target.lastName',
  full_name: 'hub.target.fullName',
  company_name: 'hub.target.companyName',
  city: 'hub.target.city',
  country: 'hub.target.country',
};

export const TRIGGER_KEYS: Record<string, MessageKey> = { manual: 'hub.trigger.manual', schedule: 'hub.trigger.schedule', connect: 'hub.trigger.connect' };
export const RUN_STATUS_KEYS: Record<string, MessageKey> = {
  waiting: 'hub.run.waiting',
  running: 'hub.run.running',
  retrying: 'hub.run.retrying',
  done: 'hub.run.done',
  failed: 'hub.run.failed',
  processed: 'hub.event.processed',
  ignored: 'hub.event.ignored',
};
export const RUN_TONES: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'error'> = {
  waiting: 'neutral',
  running: 'info',
  retrying: 'warning',
  done: 'success',
  processed: 'success',
  ignored: 'neutral',
  failed: 'error',
};

export const COUNT_KEYS: Record<string, MessageKey> = {
  received: 'hub.count.received',
  created: 'hub.count.created',
  matched: 'hub.count.matched',
  updated: 'hub.count.updated',
  skipped: 'hub.count.skipped',
  erased: 'hub.count.erased',
  sent: 'hub.count.sent',
  recorded: 'hub.count.recorded',
  duplicates: 'hub.count.duplicates',
  unmatched: 'hub.count.unmatched',
  kept: 'hub.count.kept',
  unchanged: 'hub.count.unchanged',
  added: 'hub.count.added',
  removed: 'hub.count.removed',
  ignored: 'hub.count.ignored',
  refused: 'hub.count.refused',
  linked: 'hub.count.linked',
  approved: 'hub.count.approved',
  rejected: 'hub.count.rejected',
};

export const LOCATION_KEYS: Record<string, MessageKey> = {
  india: 'hub.location.india',
  uae: 'hub.location.uae',
  eu: 'hub.location.eu',
  us: 'hub.location.us',
  unknown: 'hub.location.unknown',
  this_server: 'hub.location.thisServer',
};

/** "contacts: 6 received · 4 created" in the reader's language. */
export function countsText(t: (key: MessageKey, values?: Record<string, string | number>) => string, counts: Counts): string {
  return Object.entries(counts)
    .map(([object, values]) => {
      const parts = Object.entries(values)
        .filter(([name, value]) => value > 0 && COUNT_KEYS[name])
        .map(([name, value]) => t(COUNT_KEYS[name]!, { count: value }));
      const label = OBJECT_KEYS[object] ? t(OBJECT_KEYS[object]!) : object;
      return parts.length ? `${label}: ${parts.join(' · ')}` : `${label}: ${t('hub.count.none')}`;
    })
    .join(' — ');
}

// ------------------------------------------------------------------ M22-05: support tickets

export type TicketStatus = 'open' | 'pending' | 'solved' | 'closed';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type ContactTickets = {
  connected: boolean;
  items: { provider: string; providerName: string; id: string; subject: string; status: TicketStatus; priority: TicketPriority | null; openedAt: string; updatedAt: string }[];
  solvedLast90Days: number;
};

export const TICKET_STATUS_KEYS: Record<TicketStatus, MessageKey> = {
  open: 'hub.tickets.status.open',
  pending: 'hub.tickets.status.pending',
  solved: 'hub.tickets.status.solved',
  closed: 'hub.tickets.status.closed',
};
export const TICKET_TONES: Record<TicketStatus, 'neutral' | 'info' | 'success' | 'warning'> = { open: 'info', pending: 'warning', solved: 'success', closed: 'neutral' };
export const PRIORITY_KEYS: Record<TicketPriority, MessageKey> = {
  low: 'hub.tickets.priority.low',
  normal: 'hub.tickets.priority.normal',
  high: 'hub.tickets.priority.high',
  urgent: 'hub.tickets.priority.urgent',
};

// ------------------------------------------------------------------ M22-06: GA4 daily numbers

export type Ga4Day = { date: string; sessions: number; users: number; conversions: number; revenue: string | null };

// ------------------------------------------------------------------ M22-07: warehouses

export type MatchOn = 'email' | 'phone' | 'user_id';
export const FILTER_OPERATORS = ['=', '!=', '>', '>=', '<', '<='] as const;
export type WarehouseFilter = { column: string; operator: (typeof FILTER_OPERATORS)[number]; value: string | number | boolean };
type WarehouseRunInfo = { id: string; name: string; query: string; table: string | null; filter: WarehouseFilter | null; matchOn: MatchOn; keyColumn: string; everyMinutes: number | null; status: 'active' | 'paused'; lastRunAt: string | null; lastCounts: Record<string, number>; lastError: string | null; createdByName: string | null };
export type WarehouseModel = WarehouseRunInfo & { fieldMap: Record<string, string> };
export type WarehouseAudience = WarehouseRunInfo & { listId: string | null; listName: string | null };
export type WarehouseOverview = { tables: { name: string; columns: string[]; rows: number }[]; models: WarehouseModel[]; audiences: WarehouseAudience[] };

export const MATCH_KEYS: Record<MatchOn, MessageKey> = {
  email: 'hub.warehouse.match.email',
  phone: 'hub.warehouse.match.phone',
  user_id: 'hub.warehouse.match.userId',
};

// ------------------------------------------------------------------ M22-08: Slack and Teams

export type ChatSettings = { channel: string | null; approvals: boolean; syncFailures: boolean; insights: boolean };
/** chatUserId is null for other people's links (only one's own is shown). */
export type ChatLink = { id: string; userName: string; chatUserId: string | null; linkedAt: string; mine: boolean };
export type ChatMessage = { id: string; kind: 'approval' | 'sync_failed' | 'insight' | 'reply'; channel: string | null; to: string | null; text: string; at: string; actions: { decision: 'approve' | 'reject'; token: string }[] };
export type ChatView = { settings: ChatSettings; links: ChatLink[]; linked: boolean; messages: ChatMessage[] };

// ------------------------------------------------------------------ M22-09: public API keys

export type ApiScope = 'contacts:read' | 'contacts:write' | 'events:write' | 'segments:read' | 'campaigns:read';
export const API_SCOPE_KEYS: Record<ApiScope, MessageKey> = {
  'contacts:read': 'hub.api.scope.contactsRead',
  'contacts:write': 'hub.api.scope.contactsWrite',
  'events:write': 'hub.api.scope.eventsWrite',
  'segments:read': 'hub.api.scope.segmentsRead',
  'campaigns:read': 'hub.api.scope.campaignsRead',
};
export type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  perMinute: number;
  owner: { id: string; name: string };
  status: 'active' | 'expired' | 'revoked';
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  calls: number;
  revokedAt: string | null;
  revokedBy: string | null;
};
export type ApiKeysAnswer = { items: ApiKey[]; scopes: ApiScope[] };

// ------------------------------------------------------------------ M22-10: marketplace

export type MarketplaceItem = {
  kind: 'connector' | 'app';
  id: string;
  name: string;
  category: string;
  publisher: string;
  reads: string[];
  writes: string[];
  location: string;
  status: 'installed' | 'available' | 'coming_soon';
  scopes: ApiScope[];
  installedAt: string | null;
  installedBy: string | null;
};
