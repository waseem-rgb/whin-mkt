// M22-01: the one catalogue of connectors. Each entry says what the connector is, how it signs in
// (OAuth or keys), what it brings in and sends out, which provider fields fill which WHIN-MKT
// fields by default, how its webhooks are signed and where the provider processes data (M19-07).
// Screens, the marketplace (M22-10) and the sync engine all read this list; nothing else names a
// provider. A connector is `ready` once its story built its mock (and its live adapter shell).
import type { ProcessingLocation } from '../../tenant/data-region.js';
import type { SignatureScheme } from './signatures.js';

export const CATEGORIES = ['crm', 'store', 'payments', 'support', 'analytics', 'warehouse', 'collaboration'] as const;
export type Category = (typeof CATEGORIES)[number];

/** WHIN-MKT fields a person object may fill (custom fields as "custom:<key>"). */
export const PERSON_TARGETS = ['email', 'phone', 'first_name', 'last_name', 'full_name', 'company_name', 'city', 'country'] as const;
export type PersonTarget = (typeof PERSON_TARGETS)[number] | `custom:${string}`;

/** What the engine does with an object's records (a handler per kind, hub-records.service.ts). */
export type ObjectKind = 'person' | 'company' | 'deal_stage' | 'order' | 'refund' | 'checkout' | 'payment' | 'ticket' | 'analytics_daily' | 'contact_out' | 'conversion_out' | 'warehouse_export';

export type FieldDef = { key: string; target: PersonTarget | null };
export type ObjectDef = {
  key: string;
  kind: ObjectKind;
  direction: 'in' | 'out';
  /** Person objects: provider fields and their default WHIN-MKT field (the mapping screen). */
  fields?: FieldDef[];
};

/** A value the admin types to connect a key-based connector (secret ones are sealed). */
export type CredentialField = { key: string; secret: boolean; required: boolean; kind?: 'text' | 'url' | 'json' };

export type ProviderDef = {
  id: string;
  name: string;
  category: Category;
  auth: 'oauth' | 'keys';
  /** Keys connectors: the values asked for; OAuth connectors may also ask for settings (subdomain…). */
  credentials: CredentialField[];
  objects: ObjectDef[];
  /** How its webhooks are signed (null: it sends none). */
  webhook: SignatureScheme | null;
  /** Where the live provider processes data (the mock: this server). */
  location: ProcessingLocation;
  /** The live OAuth endpoints (used only in live mode, with the owner's app credentials). */
  oauth?: { authorizeUrl: string; tokenUrl: string; scopes: string[] };
  /** Built (mock + live shell) and offered; otherwise listed as coming soon. */
  ready: boolean;
};

const person = (map: Record<string, PersonTarget | null>): FieldDef[] => Object.entries(map).map(([key, target]) => ({ key, target }));

export const PROVIDERS: readonly ProviderDef[] = [
  // ------------------------------------------------------------------ CRM (M22-02)
  {
    id: 'salesforce',
    name: 'Salesforce',
    category: 'crm',
    auth: 'oauth',
    credentials: [],
    objects: [
      { key: 'contacts', kind: 'person', direction: 'in', fields: person({ Email: 'email', Phone: 'phone', FirstName: 'first_name', LastName: 'last_name', 'Account.Name': 'company_name', MailingCity: 'city', MailingCountry: 'country', Title: null }) },
      { key: 'accounts', kind: 'company', direction: 'in' },
      { key: 'opportunity_stages', kind: 'deal_stage', direction: 'in' },
      { key: 'contacts_out', kind: 'contact_out', direction: 'out' },
    ],
    webhook: 'whinora',
    location: 'us',
    oauth: { authorizeUrl: 'https://login.salesforce.com/services/oauth2/authorize', tokenUrl: 'https://login.salesforce.com/services/oauth2/token', scopes: ['api', 'refresh_token'] },
    ready: false,
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    category: 'crm',
    auth: 'oauth',
    credentials: [],
    objects: [
      { key: 'contacts', kind: 'person', direction: 'in', fields: person({ email: 'email', phone: 'phone', firstname: 'first_name', lastname: 'last_name', company: 'company_name', city: 'city', country: 'country', jobtitle: null }) },
      { key: 'companies', kind: 'company', direction: 'in' },
      { key: 'deal_stages', kind: 'deal_stage', direction: 'in' },
      { key: 'contacts_out', kind: 'contact_out', direction: 'out' },
    ],
    webhook: 'hubspot',
    location: 'us',
    oauth: { authorizeUrl: 'https://app.hubspot.com/oauth/authorize', tokenUrl: 'https://api.hubapi.com/oauth/v1/token', scopes: ['crm.objects.contacts.read', 'crm.objects.contacts.write', 'crm.objects.companies.read', 'crm.objects.deals.read'] },
    ready: true,
  },
  {
    id: 'zoho_crm',
    name: 'Zoho CRM',
    category: 'crm',
    auth: 'oauth',
    credentials: [],
    objects: [
      { key: 'contacts', kind: 'person', direction: 'in', fields: person({ Email: 'email', Phone: 'phone', First_Name: 'first_name', Last_Name: 'last_name', Account_Name: 'company_name', Mailing_City: 'city', Mailing_Country: 'country', Title: null }) },
      { key: 'accounts', kind: 'company', direction: 'in' },
      { key: 'deal_stages', kind: 'deal_stage', direction: 'in' },
      { key: 'contacts_out', kind: 'contact_out', direction: 'out' },
    ],
    webhook: 'whinora',
    // Zoho keeps an account in the data centre it was opened in (zoho.in, zoho.com, zoho.eu…): unknown until told.
    location: 'unknown',
    oauth: { authorizeUrl: 'https://accounts.zoho.in/oauth/v2/auth', tokenUrl: 'https://accounts.zoho.in/oauth/v2/token', scopes: ['ZohoCRM.modules.ALL'] },
    ready: false,
  },
  // ------------------------------------------------------------------ Store (M22-03)
  {
    id: 'shopify',
    name: 'Shopify',
    category: 'store',
    auth: 'oauth',
    credentials: [{ key: 'shopDomain', secret: false, required: true, kind: 'text' }],
    objects: [
      { key: 'customers', kind: 'person', direction: 'in', fields: person({ email: 'email', phone: 'phone', first_name: 'first_name', last_name: 'last_name', 'default_address.city': 'city', 'default_address.country_code': 'country', 'default_address.company': 'company_name' }) },
      { key: 'orders', kind: 'order', direction: 'in' },
      { key: 'refunds', kind: 'refund', direction: 'in' },
      { key: 'checkouts', kind: 'checkout', direction: 'in' },
    ],
    webhook: 'shopify',
    location: 'us',
    oauth: { authorizeUrl: 'https://{shopDomain}/admin/oauth/authorize', tokenUrl: 'https://{shopDomain}/admin/oauth/access_token', scopes: ['read_customers', 'read_orders', 'read_checkouts'] },
    ready: false,
  },
  {
    id: 'woocommerce',
    name: 'WooCommerce',
    category: 'store',
    auth: 'keys',
    credentials: [
      { key: 'storeUrl', secret: false, required: true, kind: 'url' },
      { key: 'consumerKey', secret: true, required: true },
      { key: 'consumerSecret', secret: true, required: true },
    ],
    objects: [
      { key: 'customers', kind: 'person', direction: 'in', fields: person({ email: 'email', 'billing.phone': 'phone', first_name: 'first_name', last_name: 'last_name', 'billing.company': 'company_name', 'billing.city': 'city', 'billing.country': 'country' }) },
      { key: 'orders', kind: 'order', direction: 'in' },
      { key: 'refunds', kind: 'refund', direction: 'in' },
      { key: 'checkouts', kind: 'checkout', direction: 'in' },
    ],
    webhook: 'woocommerce',
    location: 'unknown',
    ready: false,
  },
  {
    id: 'magento',
    name: 'Magento (Adobe Commerce)',
    category: 'store',
    auth: 'keys',
    credentials: [
      { key: 'storeUrl', secret: false, required: true, kind: 'url' },
      { key: 'accessToken', secret: true, required: true },
    ],
    objects: [
      { key: 'customers', kind: 'person', direction: 'in', fields: person({ email: 'email', telephone: 'phone', firstname: 'first_name', lastname: 'last_name', company: 'company_name', city: 'city', country_id: 'country' }) },
      { key: 'orders', kind: 'order', direction: 'in' },
      { key: 'refunds', kind: 'refund', direction: 'in' },
      { key: 'checkouts', kind: 'checkout', direction: 'in' },
    ],
    webhook: 'magento',
    location: 'unknown',
    ready: false,
  },
  // ------------------------------------------------------------------ Payments (M22-04)
  {
    id: 'razorpay',
    name: 'Razorpay',
    category: 'payments',
    auth: 'keys',
    credentials: [
      { key: 'keyId', secret: false, required: true },
      { key: 'keySecret', secret: true, required: true },
    ],
    objects: [
      { key: 'payments', kind: 'payment', direction: 'in' },
      { key: 'refunds', kind: 'refund', direction: 'in' },
    ],
    webhook: 'razorpay',
    location: 'india',
    ready: false,
  },
  {
    id: 'stripe',
    name: 'Stripe',
    category: 'payments',
    auth: 'keys',
    credentials: [{ key: 'secretKey', secret: true, required: true }],
    objects: [
      { key: 'payments', kind: 'payment', direction: 'in' },
      { key: 'refunds', kind: 'refund', direction: 'in' },
    ],
    webhook: 'stripe',
    location: 'us',
    ready: false,
  },
  // ------------------------------------------------------------------ Support (M22-05)
  {
    id: 'zendesk',
    name: 'Zendesk',
    category: 'support',
    auth: 'oauth',
    credentials: [{ key: 'subdomain', secret: false, required: true }],
    objects: [{ key: 'tickets', kind: 'ticket', direction: 'in' }],
    webhook: 'zendesk',
    location: 'us',
    oauth: { authorizeUrl: 'https://{subdomain}.zendesk.com/oauth/authorizations/new', tokenUrl: 'https://{subdomain}.zendesk.com/oauth/tokens', scopes: ['read'] },
    ready: false,
  },
  {
    id: 'freshdesk',
    name: 'Freshdesk',
    category: 'support',
    auth: 'keys',
    credentials: [
      { key: 'domain', secret: false, required: true },
      { key: 'apiKey', secret: true, required: true },
    ],
    objects: [{ key: 'tickets', kind: 'ticket', direction: 'in' }],
    webhook: 'whinora',
    location: 'unknown',
    ready: false,
  },
  {
    id: 'intercom',
    name: 'Intercom',
    category: 'support',
    auth: 'oauth',
    credentials: [],
    objects: [{ key: 'tickets', kind: 'ticket', direction: 'in' }],
    webhook: 'intercom',
    location: 'us',
    oauth: { authorizeUrl: 'https://app.intercom.com/oauth', tokenUrl: 'https://api.intercom.io/auth/eagle/token', scopes: [] },
    ready: false,
  },
  // ------------------------------------------------------------------ Analytics (M22-06)
  {
    id: 'ga4',
    name: 'Google Analytics 4',
    category: 'analytics',
    auth: 'oauth',
    credentials: [
      { key: 'measurementId', secret: false, required: true },
      { key: 'propertyId', secret: false, required: true },
    ],
    objects: [
      { key: 'conversions', kind: 'conversion_out', direction: 'out' },
      { key: 'daily', kind: 'analytics_daily', direction: 'in' },
    ],
    webhook: null,
    location: 'us',
    oauth: { authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', scopes: ['https://www.googleapis.com/auth/analytics.readonly'] },
    ready: false,
  },
  {
    id: 'segment',
    name: 'Segment',
    category: 'analytics',
    auth: 'keys',
    credentials: [],
    objects: [],
    webhook: 'segment',
    location: 'us',
    ready: false,
  },
  // ------------------------------------------------------------------ Warehouse (M22-07)
  {
    id: 'snowflake',
    name: 'Snowflake',
    category: 'warehouse',
    auth: 'keys',
    credentials: [
      { key: 'account', secret: false, required: true },
      { key: 'user', secret: false, required: true },
      { key: 'privateKey', secret: true, required: true },
    ],
    objects: [{ key: 'export', kind: 'warehouse_export', direction: 'out' }],
    webhook: null,
    location: 'unknown',
    ready: false,
  },
  {
    id: 'bigquery',
    name: 'Google BigQuery',
    category: 'warehouse',
    auth: 'keys',
    credentials: [
      { key: 'projectId', secret: false, required: true },
      { key: 'serviceAccountJson', secret: true, required: true, kind: 'json' },
    ],
    objects: [{ key: 'export', kind: 'warehouse_export', direction: 'out' }],
    webhook: null,
    location: 'unknown',
    ready: false,
  },
  {
    id: 'databricks',
    name: 'Databricks',
    category: 'warehouse',
    auth: 'keys',
    credentials: [
      { key: 'host', secret: false, required: true, kind: 'url' },
      { key: 'token', secret: true, required: true },
    ],
    objects: [{ key: 'export', kind: 'warehouse_export', direction: 'out' }],
    webhook: null,
    location: 'unknown',
    ready: false,
  },
  // ------------------------------------------------------------------ Slack and Teams (M22-08)
  {
    id: 'slack',
    name: 'Slack',
    category: 'collaboration',
    auth: 'oauth',
    credentials: [],
    objects: [],
    webhook: 'slack',
    location: 'us',
    oauth: { authorizeUrl: 'https://slack.com/oauth/v2/authorize', tokenUrl: 'https://slack.com/api/oauth.v2.access', scopes: ['chat:write', 'commands', 'channels:read'] },
    ready: false,
  },
  {
    id: 'teams',
    name: 'Microsoft Teams',
    category: 'collaboration',
    auth: 'oauth',
    credentials: [],
    objects: [],
    webhook: 'teams',
    location: 'unknown',
    oauth: { authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scopes: ['ChannelMessage.Send', 'offline_access'] },
    ready: false,
  },
];

const BY_ID = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

export function providerOf(id: unknown): ProviderDef | undefined {
  return typeof id === 'string' ? BY_ID.get(id) : undefined;
}

/** The person object of a connector (the one the mapping screen shows first), if it has one. */
export function mappableObjects(provider: ProviderDef): ObjectDef[] {
  return provider.objects.filter((object) => object.fields?.length);
}

/** The catalogue's default mapping of a connector: { object: { field: target } }. */
export function defaultMapping(provider: ProviderDef): Record<string, Record<string, string | null>> {
  return Object.fromEntries(mappableObjects(provider).map((object) => [object.key, Object.fromEntries(object.fields!.map((field) => [field.key, field.target]))]));
}

/** Where a connector processes data: the mock on this server, live as the catalogue says. */
export function connectorLocation(provider: ProviderDef, mode: 'mock' | 'live'): ProcessingLocation {
  return mode === 'mock' ? 'this_server' : provider.location;
}
