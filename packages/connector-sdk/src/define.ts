// M22-10: the shape of a WHIN-MKT connector, for partners. A connector says what it is (catalogue
// entry), how a company connects it (OAuth or keys), what it brings in and sends out (objects), which
// of its fields fill which WHIN-MKT fields by default, how to read a page of records (pull) and how
// to check its webhooks (verifyWebhook). defineConnector checks all of it once, when it is loaded.

export const CATEGORIES = ['crm', 'store', 'payments', 'support', 'analytics', 'warehouse', 'collaboration'] as const;
export type Category = (typeof CATEGORIES)[number];

/** What the WHIN-MKT sync engine does with an object's records. */
export const OBJECT_KINDS = ['person', 'company', 'deal_stage', 'order', 'refund', 'checkout', 'payment', 'ticket', 'analytics_daily', 'contact_out', 'conversion_out', 'warehouse_export'] as const;
export type ObjectKind = (typeof OBJECT_KINDS)[number];

/** WHIN-MKT fields a person object may fill (custom fields as "custom:<key>"). */
export const PERSON_TARGETS = ['email', 'phone', 'first_name', 'last_name', 'full_name', 'company_name', 'city', 'country'] as const;
export type PersonTarget = (typeof PERSON_TARGETS)[number] | `custom:${string}`;

/** Where the provider processes data (shown to the company before it connects). */
export const LOCATIONS = ['india', 'uae', 'eu', 'us', 'unknown'] as const;
export type Location = (typeof LOCATIONS)[number];

export type ObjectDef = { key: string; kind: ObjectKind; direction: 'in' | 'out' };
export type CredentialField = { key: string; secret: boolean; required: boolean; kind?: 'text' | 'url' | 'json' };
export type RemoteRecord = { id: string; data: Record<string, unknown>; updatedAt?: string };
export type PullInput = { object: string; cursor: string | null; limit: number; credentials: Record<string, string> };
export type PullResult = { records: RemoteRecord[]; cursor: string | null };
export type WebhookInput = { body: string; headers: Record<string, string>; secret: string; method: string; url: string; now: Date };
export type Verdict = { ok: true } | { ok: false; reason: 'malformed' | 'mismatch' | 'too_old' };

export type ConnectorDefinition = {
  id: string;
  name: string;
  category: Category;
  auth: 'oauth' | 'keys';
  credentials: CredentialField[];
  objects: ObjectDef[];
  /** { object: { provider field: WHIN-MKT field or null } } for person objects. */
  defaultMapping: Record<string, Record<string, PersonTarget | null>>;
  location: Location;
  oauth?: { authorizeUrl: string; tokenUrl: string; scopes: string[] };
  /** A page of an "in" object's records after the cursor, and the next cursor (null: no more). */
  pull: (input: PullInput) => Promise<PullResult>;
  /** Checks a webhook's signature (constant-time compare, a time window where the scheme has one). */
  verifyWebhook?: (input: WebhookInput) => Verdict;
};

export class ConnectorDefinitionError extends Error {
  constructor(readonly problems: string[]) {
    super(`Connector definition is not valid: ${problems.join('; ')}`);
  }
}

/** Problems in a definition (empty when it is valid). */
export function problemsOf(definition: ConnectorDefinition): string[] {
  const problems: string[] = [];
  const d = definition as Partial<ConnectorDefinition>;
  if (typeof d.id !== 'string' || !/^[a-z][a-z0-9_]{1,39}$/.test(d.id)) problems.push('id: lower-case letters, digits and "_", 2 to 40, starting with a letter');
  if (typeof d.name !== 'string' || !d.name.trim() || d.name.length > 60) problems.push('name: 1 to 60 characters');
  if (!(CATEGORIES as readonly unknown[]).includes(d.category)) problems.push(`category: one of ${CATEGORIES.join(', ')}`);
  if (d.auth !== 'oauth' && d.auth !== 'keys') problems.push('auth: "oauth" or "keys"');
  if (!(LOCATIONS as readonly unknown[]).includes(d.location)) problems.push(`location: one of ${LOCATIONS.join(', ')}`);
  if (!Array.isArray(d.credentials)) problems.push('credentials: a list');
  else {
    const keys = new Set<string>();
    for (const field of d.credentials) {
      if (!field || typeof field.key !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(field.key)) problems.push('credentials: each needs a key');
      else if (keys.has(field.key)) problems.push(`credentials: "${field.key}" twice`);
      else keys.add(field.key);
    }
    // A keys connector that calls the provider needs something to call it with (a webhook-only one, like Segment, needs only its webhook secret).
    if (d.auth === 'keys' && Array.isArray(d.objects) && d.objects.length > 0 && !d.credentials.some((field) => field.required)) problems.push('credentials: a keys connector needs at least one required value');
  }
  if (d.auth === 'oauth' && d.oauth) {
    for (const url of [d.oauth.authorizeUrl, d.oauth.tokenUrl]) if (typeof url !== 'string' || !url.startsWith('https://')) problems.push('oauth: the addresses must be https');
  }
  const objects = Array.isArray(d.objects) ? d.objects : [];
  if (!Array.isArray(d.objects)) problems.push('objects: a list');
  // A connector brings or sends records, or at least takes signed webhooks (Segment, Slack).
  else if (!objects.length && typeof d.verifyWebhook !== 'function') problems.push('objects: at least one, or a verifyWebhook');
  const objectKeys = new Set<string>();
  for (const object of objects) {
    if (!object || typeof object.key !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(object.key)) problems.push('objects: each needs a key');
    else if (objectKeys.has(object.key)) problems.push(`objects: "${object.key}" twice`);
    else objectKeys.add(object.key);
    if (!(OBJECT_KINDS as readonly unknown[]).includes(object?.kind)) problems.push(`objects: "${object?.key}" has an unknown kind`);
    if (object?.direction !== 'in' && object?.direction !== 'out') problems.push(`objects: "${object?.key}" direction is "in" or "out"`);
  }
  for (const [key, fields] of Object.entries(d.defaultMapping ?? {})) {
    const object = objects.find((one) => one.key === key);
    if (!object) problems.push(`defaultMapping: "${key}" is not an object`);
    else if (object.kind !== 'person') problems.push(`defaultMapping: "${key}" is not a person object`);
    const targets = Object.values(fields ?? {}).filter((target): target is PersonTarget => target !== null);
    for (const target of targets) if (!(PERSON_TARGETS as readonly string[]).includes(target) && !/^custom:[a-z][a-z0-9_]{0,39}$/.test(target)) problems.push(`defaultMapping: "${target}" is not a WHIN-MKT field`);
    if (new Set(targets).size !== targets.length) problems.push(`defaultMapping: "${key}" fills one field twice`);
    if (object?.kind === 'person' && !targets.includes('email') && !targets.includes('phone')) problems.push(`defaultMapping: "${key}" needs an email or a phone`);
  }
  if (typeof d.pull !== 'function') problems.push('pull: a function');
  if (d.verifyWebhook !== undefined && typeof d.verifyWebhook !== 'function') problems.push('verifyWebhook: a function');
  return problems;
}

/** Checks a connector once, when it is loaded; throws ConnectorDefinitionError listing every problem. */
export function defineConnector(definition: ConnectorDefinition): Readonly<ConnectorDefinition> {
  const problems = problemsOf(definition);
  if (problems.length) throw new ConnectorDefinitionError(problems);
  return Object.freeze({ ...definition });
}
