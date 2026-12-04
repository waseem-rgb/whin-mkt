// M08-06: ad lead form connectors behind one interface, with no database (unit-tested in
// ad-lead-providers.test.ts). Each platform's own webhook scheme is implemented exactly:
//  - Meta Lead Ads: POST with X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body);
//    GET handshake hub.mode=subscribe + hub.verify_token → echo hub.challenge. The webhook names
//    the lead (leadgen_id, form, ad, ad set); the lead itself is read from the Graph API format.
//  - Google Ads lead form extensions: POST JSON carrying the whole lead and `google_key` (the key
//    typed in Google Ads), compared in constant time.
//  - LinkedIn Lead Sync: POST with X-LI-Signature = "hmacsha256=" + HMAC-SHA256(client secret, raw
//    body); GET validation ?challengeCode= → { challengeCode, challengeResponse = HMAC(secret, code) }.
// Mock connections use the same signatures with secrets made here; the simulated platform also
// puts the lead inside the webhook (`mock_lead`), because there is no Graph / LinkedIn API on this
// computer. A live connection never reads an inline lead and never calls a platform (WD-80).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const AD_PLATFORMS = ['meta', 'google', 'linkedin'] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];
export const AD_SOURCE: Record<AdPlatform, 'ad_meta' | 'ad_google' | 'ad_linkedin'> = { meta: 'ad_meta', google: 'ad_google', linkedin: 'ad_linkedin' };
const UTM: Record<AdPlatform, { utm_source: string; utm_medium: string }> = {
  meta: { utm_source: 'facebook', utm_medium: 'paid_social' },
  google: { utm_source: 'google', utm_medium: 'cpc' },
  linkedin: { utm_source: 'linkedin', utm_medium: 'paid_social' },
};

/** The lead fields an ad form answer can fill (a subset of the lead webhook's). */
export const AD_LEAD_FIELDS = ['name', 'firstName', 'lastName', 'email', 'phone', 'whatsapp', 'city', 'company', 'need', 'budget', 'urgency', 'message'] as const;
export type AdLeadField = (typeof AD_LEAD_FIELDS)[number];

export type AdRef = {
  platform: AdPlatform;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  adId: string | null;
  adName: string | null;
  formId: string | null;
  formName: string | null;
};

export type AdConsentAnswer = { key: string; text: string; checked: boolean };

/** A lead as every platform's answer is read into. */
export type AdLead = {
  platformLeadId: string;
  createdAt: string | null;
  ad: AdRef;
  /** The form's answers by the platform's field name (values, personal data). */
  fields: Record<string, string>;
  /** The consent questions on the form, with the words shown and whether the person ticked them. */
  consents: AdConsentAnswer[];
  isTest: boolean;
};

/** What a webhook names: the lead id, and the lead itself when the platform sends it (Google, the mock). */
export type AdLeadNotice = { platformLeadId: string; lead: AdLead | null };

export type WebhookInput = { headers: Record<string, string | undefined>; rawBody: string };
export type Verify = { ok: true } | { ok: false; reason: 'malformed' | 'mismatch' };
export type Handshake = { type: 'text' | 'json'; body: string } | null;

export interface AdLeadProvider {
  readonly platform: AdPlatform;
  /** The platform's fields and the lead field each fills by default. */
  readonly defaultMapping: Partial<Record<AdLeadField, string>>;
  verify(request: WebhookInput, secret: string): Verify;
  /** The GET subscription check (Meta, LinkedIn); null refuses it. */
  handshake(query: Record<string, unknown>, keys: { secret: string; verifyToken: string | null }): Handshake;
  /** The leads a webhook names. `mock`: inline leads are read (the simulated platform only). */
  parse(rawBody: string, mock: boolean): AdLeadNotice[];
  /** The mock platform: a signed webhook for a lead, exactly as the platform would post it. */
  signedDelivery(lead: AdLead, secret: string): WebhookInput;
  /** The mock platform: a sample lead (fake .example address and number). */
  sampleLead(suffix: string, now: Date): AdLead;
}

const cut = (value: unknown, max = 200): string | null => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) || null : null);
const hmacHex = (secret: string, text: string) => createHmac('sha256', secret).update(text, 'utf8').digest('hex');
function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
const header = (request: WebhookInput, name: string) => request.headers[name] ?? request.headers[name.toLowerCase()];
const iso = (value: unknown): string | null => {
  if (typeof value === 'number') return new Date(value > 1e12 ? value : value * 1000).toISOString();
  if (typeof value === 'string' && value) {
    const at = /^\d+$/.test(value) ? new Date(Number(value) * (value.length > 11 ? 1 : 1000)) : new Date(value);
    return Number.isNaN(at.getTime()) ? null : at.toISOString();
  }
  return null;
};
const YES = new Set(['1', 'true', 'yes', 'y', 'checked', 'agree', 'i agree', 'نعم', 'हाँ', 'हां']);
export const isYes = (value: unknown) => value === true || (typeof value === 'string' && YES.has(value.trim().toLowerCase()));

/** The answers the mock platform gives every sample lead (fake person, .example address). */
function samplePerson(suffix: string) {
  // Hash the suffix: callers pass base-36 ids, and reading them as hex made many ids share one number (or NaN).
  const n = parseInt(createHash('sha256').update(suffix).digest('hex').slice(0, 12), 16) % 10_000_000;
  return { name: `Sample Lead ${suffix}`, email: `ad.lead.${suffix}@example.in`, phone: `+91700${String(n).padStart(7, '0')}`, city: 'Pune', need: 'Sofa set for a new flat', budget: '₹50,000' };
}

// ------------------------------------------------------------------ Meta Lead Ads

/** A lead in the Graph API's format (GET /<leadgen id>) with its form's consent wording. */
export function readMetaLead(raw: Record<string, unknown>, form?: Record<string, unknown> | null): AdLead | null {
  const id = cut(raw.id);
  if (!id) return null;
  const fields: Record<string, string> = {};
  for (const item of (Array.isArray(raw.field_data) ? raw.field_data : []) as { name?: unknown; values?: unknown }[]) {
    const name = cut(item?.name, 100);
    const value = Array.isArray(item?.values) ? cut(item.values[0], 1000) : cut(item?.values, 1000);
    if (name && value) fields[name] = value;
  }
  const legal = (form?.legal_content ?? raw.legal_content) as { custom_disclaimer?: { checkboxes?: { key?: unknown; text?: unknown }[] } } | undefined;
  const texts = new Map((legal?.custom_disclaimer?.checkboxes ?? []).map((box) => [String(box.key ?? ''), cut(box.text, 800) ?? '']));
  const consents: AdConsentAnswer[] = ((Array.isArray(raw.custom_disclaimer_responses) ? raw.custom_disclaimer_responses : []) as { checkbox_key?: unknown; is_checked?: unknown }[])
    .map((item) => ({ key: cut(item.checkbox_key, 100) ?? '', text: texts.get(String(item.checkbox_key ?? '')) ?? '', checked: isYes(String(item.is_checked ?? '')) }))
    .filter((item) => item.key);
  return {
    platformLeadId: id,
    createdAt: iso(raw.created_time),
    ad: {
      platform: 'meta',
      campaignId: cut(raw.campaign_id, 100),
      campaignName: cut(raw.campaign_name, 200),
      adsetId: cut(raw.adset_id, 100),
      adsetName: cut(raw.adset_name, 200),
      adId: cut(raw.ad_id, 100),
      adName: cut(raw.ad_name, 200),
      formId: cut(raw.form_id, 100),
      formName: cut(form?.name ?? raw.form_name, 200),
    },
    fields,
    consents,
    isTest: raw.is_test === true || raw.is_organic === true,
  };
}

export const metaProvider: AdLeadProvider = {
  platform: 'meta',
  defaultMapping: { name: 'full_name', email: 'email', phone: 'phone_number', city: 'city', need: 'what_are_you_looking_for', budget: 'budget' },
  verify(request, secret) {
    const given = header(request, 'x-hub-signature-256') ?? '';
    if (!/^sha256=[0-9a-f]{64}$/i.test(given)) return { ok: false, reason: 'malformed' };
    return sameText(given.slice(7).toLowerCase(), hmacHex(secret, request.rawBody)) ? { ok: true } : { ok: false, reason: 'mismatch' };
  },
  handshake(query, keys) {
    if (query['hub.mode'] !== 'subscribe' || typeof query['hub.challenge'] !== 'string' || !keys.verifyToken) return null;
    const token = typeof query['hub.verify_token'] === 'string' ? query['hub.verify_token'] : '';
    return sameText(token, keys.verifyToken) ? { type: 'text', body: query['hub.challenge'].slice(0, 200) } : null;
  },
  parse(rawBody, mock) {
    const parsed = parseJson(rawBody) as { object?: unknown; entry?: unknown } | null;
    if (!parsed || parsed.object !== 'page' || !Array.isArray(parsed.entry)) return [];
    const out: AdLeadNotice[] = [];
    for (const entry of parsed.entry as { changes?: unknown }[]) {
      for (const change of (Array.isArray(entry?.changes) ? entry.changes : []) as { field?: unknown; value?: Record<string, unknown> }[]) {
        if (change?.field !== 'leadgen' || !change.value) continue;
        const id = cut(change.value.leadgen_id);
        if (!id) continue;
        const inline = mock && change.value.mock_lead && typeof change.value.mock_lead === 'object' ? (change.value.mock_lead as Record<string, unknown>) : null;
        out.push({ platformLeadId: id, lead: inline ? readMetaLead({ ...inline, id }, inline.form as Record<string, unknown> | undefined) : null });
      }
    }
    return out;
  },
  signedDelivery(lead, secret) {
    const graph = {
      id: lead.platformLeadId,
      created_time: lead.createdAt,
      campaign_id: lead.ad.campaignId,
      campaign_name: lead.ad.campaignName,
      adset_id: lead.ad.adsetId,
      adset_name: lead.ad.adsetName,
      ad_id: lead.ad.adId,
      ad_name: lead.ad.adName,
      form_id: lead.ad.formId,
      field_data: Object.entries(lead.fields).map(([name, value]) => ({ name, values: [value] })),
      custom_disclaimer_responses: lead.consents.map((item) => ({ checkbox_key: item.key, is_checked: item.checked ? '1' : '' })),
      is_test: lead.isTest,
      form: { name: lead.ad.formName, legal_content: { custom_disclaimer: { checkboxes: lead.consents.map((item) => ({ key: item.key, text: item.text })) } } },
    };
    const created = Math.floor(new Date(lead.createdAt ?? Date.now()).getTime() / 1000);
    const body = JSON.stringify({
      object: 'page',
      entry: [{ id: 'mock-page', time: created, changes: [{ field: 'leadgen', value: { leadgen_id: lead.platformLeadId, page_id: 'mock-page', form_id: lead.ad.formId, ad_id: lead.ad.adId, adgroup_id: lead.ad.adsetId, created_time: created, mock_lead: graph } }] }],
    });
    return { headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${hmacHex(secret, body)}` }, rawBody: body };
  },
  sampleLead(suffix, now) {
    const person = samplePerson(suffix);
    return {
      platformLeadId: `mock-meta-${suffix}`,
      createdAt: now.toISOString(),
      ad: { platform: 'meta', campaignId: '120200000000001', campaignName: 'Diwali offer', adsetId: '120200000000011', adsetName: 'Pune · home owners 28-50', adId: '120200000000111', adName: 'Diwali decor carousel', formId: '880000000000001', formName: 'Diwali home makeover enquiry' },
      fields: { full_name: person.name, email: person.email, phone_number: person.phone, city: person.city, what_are_you_looking_for: person.need, budget: person.budget },
      consents: [
        { key: 'consent_email', text: 'Yes, Lotus Home may email me offers and updates.', checked: true },
        { key: 'consent_whatsapp', text: 'Yes, Lotus Home may send me offers on WhatsApp.', checked: false },
      ],
      isTest: true,
    };
  },
};

// ------------------------------------------------------------------ Google Ads lead forms

export function readGoogleLead(raw: Record<string, unknown>, consentKeys: string[] = []): AdLead | null {
  const id = cut(raw.lead_id);
  if (!id) return null;
  const fields: Record<string, string> = {};
  const consents: AdConsentAnswer[] = [];
  for (const item of (Array.isArray(raw.user_column_data) ? raw.user_column_data : []) as { column_id?: unknown; column_name?: unknown; string_value?: unknown }[]) {
    const key = cut(item?.column_id, 100);
    const value = cut(item?.string_value, 1000);
    if (!key) continue;
    // A custom question named in the consent mapping is a consent answer: its words are the question.
    if (consentKeys.includes(key)) consents.push({ key, text: cut(item.column_name, 800) ?? '', checked: isYes(value ?? '') });
    else if (value) fields[key] = value;
  }
  return {
    platformLeadId: id,
    createdAt: iso(raw.submit_time) ?? null,
    ad: { platform: 'google', campaignId: cut(raw.campaign_id, 100), campaignName: cut(raw.campaign_name, 200), adsetId: cut(raw.adgroup_id, 100), adsetName: null, adId: cut(raw.creative_id, 100), adName: null, formId: cut(raw.form_id, 100), formName: cut(raw.form_name, 200) },
    fields,
    consents,
    isTest: raw.is_test === true,
  };
}

export const googleProvider: AdLeadProvider & { readWith(rawBody: string, consentKeys: string[]): AdLeadNotice[] } = {
  platform: 'google',
  defaultMapping: { name: 'FULL_NAME', email: 'EMAIL', phone: 'PHONE_NUMBER', city: 'CITY', company: 'COMPANY_NAME', need: 'WHAT_ARE_YOU_LOOKING_FOR' },
  verify(request, secret) {
    const parsed = parseJson(request.rawBody) as { google_key?: unknown } | null;
    if (!parsed || typeof parsed.google_key !== 'string') return { ok: false, reason: 'malformed' };
    return sameText(parsed.google_key, secret) ? { ok: true } : { ok: false, reason: 'mismatch' };
  },
  handshake: () => null,
  parse(rawBody) {
    return this.readWith(rawBody, []);
  },
  readWith(rawBody, consentKeys) {
    const parsed = parseJson(rawBody) as Record<string, unknown> | null;
    const lead = parsed && typeof parsed === 'object' ? readGoogleLead(parsed, consentKeys) : null;
    return lead ? [{ platformLeadId: lead.platformLeadId, lead }] : [];
  },
  signedDelivery(lead, secret) {
    const body = JSON.stringify({
      lead_id: lead.platformLeadId,
      api_version: '1.0',
      form_id: Number(lead.ad.formId) || lead.ad.formId,
      campaign_id: Number(lead.ad.campaignId) || lead.ad.campaignId,
      campaign_name: lead.ad.campaignName,
      adgroup_id: Number(lead.ad.adsetId) || lead.ad.adsetId,
      creative_id: Number(lead.ad.adId) || lead.ad.adId,
      form_name: lead.ad.formName,
      google_key: secret,
      is_test: lead.isTest,
      gcl_id: 'mock-gclid',
      user_column_data: [
        ...Object.entries(lead.fields).map(([column_id, string_value]) => ({ column_id, column_name: column_id, string_value })),
        ...lead.consents.map((item) => ({ column_id: item.key, column_name: item.text, string_value: item.checked ? 'Yes' : 'No' })),
      ],
    });
    return { headers: { 'content-type': 'application/json' }, rawBody: body };
  },
  sampleLead(suffix, now) {
    const person = samplePerson(suffix);
    return {
      platformLeadId: `mock-google-${suffix}`,
      createdAt: now.toISOString(),
      ad: { platform: 'google', campaignId: '20000000001', campaignName: 'Diwali offer', adsetId: '150000000001', adsetName: null, adId: '600000000001', adName: null, formId: '40000000001', formName: 'Home makeover enquiry' },
      fields: { FULL_NAME: person.name, EMAIL: person.email, PHONE_NUMBER: person.phone, CITY: person.city, WHAT_ARE_YOU_LOOKING_FOR: person.need },
      consents: [{ key: 'CONSENT_EMAIL', text: 'May we email you offers and updates?', checked: true }],
      isTest: true,
    };
  },
};

// ------------------------------------------------------------------ LinkedIn Lead Gen Forms

/** A lead in LinkedIn's leadFormResponses format, read with its form's question and consent words. */
export function readLinkedInLead(raw: Record<string, unknown>): AdLead | null {
  const id = cut(raw.id);
  if (!id) return null;
  const response = (raw.formResponse ?? {}) as { answers?: unknown; consentResponses?: unknown };
  const fields: Record<string, string> = {};
  for (const answer of (Array.isArray(response.answers) ? response.answers : []) as { questionId?: unknown; answerDetails?: { textQuestionAnswer?: { answer?: unknown } } }[]) {
    const key = cut(answer?.questionId, 100);
    const value = cut(answer?.answerDetails?.textQuestionAnswer?.answer, 1000);
    if (key && value) fields[key] = value;
  }
  const form = (raw.form ?? {}) as { name?: unknown; consents?: { id?: unknown; text?: unknown }[] };
  const texts = new Map((Array.isArray(form.consents) ? form.consents : []).map((item) => [String(item.id ?? ''), cut(item.text, 800) ?? '']));
  const consents = ((Array.isArray(response.consentResponses) ? response.consentResponses : []) as { consentId?: unknown; accepted?: unknown }[])
    .map((item) => ({ key: cut(item.consentId, 100) ?? '', text: texts.get(String(item.consentId ?? '')) ?? '', checked: item.accepted === true }))
    .filter((item) => item.key);
  const meta = ((raw.leadMetadata as { sponsoredLeadMetadata?: Record<string, unknown> } | undefined)?.sponsoredLeadMetadata ?? {}) as Record<string, unknown>;
  const urnId = (value: unknown) => cut(typeof value === 'string' ? value.split(':').pop() : value, 100);
  return {
    platformLeadId: id,
    createdAt: iso(raw.submittedAt),
    ad: {
      platform: 'linkedin',
      campaignId: urnId(meta.campaign),
      campaignName: cut(meta.campaignName, 200),
      adsetId: urnId(meta.campaignGroup),
      adsetName: cut(meta.campaignGroupName, 200),
      adId: urnId(meta.creative),
      adName: null,
      formId: urnId(raw.leadGenForm) ?? cut(/leadGenForm:(\d+)/.exec(String(raw.versionedLeadGenFormUrn ?? ''))?.[1], 100),
      formName: cut(form.name, 200),
    },
    fields,
    consents,
    isTest: raw.testLead === true,
  };
}

export const linkedInProvider: AdLeadProvider = {
  platform: 'linkedin',
  defaultMapping: { firstName: 'firstName', lastName: 'lastName', email: 'emailAddress', phone: 'phoneNumber', company: 'companyName', city: 'city', need: 'need' },
  verify(request, secret) {
    const given = header(request, 'x-li-signature') ?? '';
    if (!/^hmacsha256=[0-9a-f]{64}$/i.test(given)) return { ok: false, reason: 'malformed' };
    return sameText(given.slice(11).toLowerCase(), hmacHex(secret, request.rawBody)) ? { ok: true } : { ok: false, reason: 'mismatch' };
  },
  handshake(query, keys) {
    const code = typeof query.challengeCode === 'string' ? query.challengeCode.slice(0, 200) : '';
    if (!code) return null;
    return { type: 'json', body: JSON.stringify({ challengeCode: code, challengeResponse: hmacHex(keys.secret, code) }) };
  },
  parse(rawBody, mock) {
    const parsed = parseJson(rawBody) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return [];
    const list = (Array.isArray(parsed.elements) ? parsed.elements : [parsed]) as Record<string, unknown>[];
    const out: AdLeadNotice[] = [];
    for (const item of list) {
      if (!item || (item.type !== 'LEAD_ACTION' && item.leadAction === undefined) || (item.leadAction && item.leadAction !== 'CREATED')) continue;
      const id = cut(typeof item.leadGenFormResponse === 'string' ? item.leadGenFormResponse.split(':').pop() : null);
      if (!id) continue;
      const inline = mock && item.mockLead && typeof item.mockLead === 'object' ? (item.mockLead as Record<string, unknown>) : null;
      out.push({ platformLeadId: id, lead: inline ? readLinkedInLead({ ...inline, id }) : null });
    }
    return out;
  },
  signedDelivery(lead, secret) {
    const raw = {
      id: lead.platformLeadId,
      submittedAt: new Date(lead.createdAt ?? Date.now()).getTime(),
      testLead: lead.isTest,
      versionedLeadGenFormUrn: `urn:li:versionedLeadGenForm:(urn:li:leadGenForm:${lead.ad.formId},1)`,
      leadGenForm: `urn:li:leadGenForm:${lead.ad.formId}`,
      formResponse: {
        answers: Object.entries(lead.fields).map(([questionId, answer]) => ({ questionId, answerDetails: { textQuestionAnswer: { answer } } })),
        consentResponses: lead.consents.map((item) => ({ consentId: item.key, accepted: item.checked })),
      },
      leadMetadata: { sponsoredLeadMetadata: { campaign: `urn:li:sponsoredCampaign:${lead.ad.campaignId}`, campaignName: lead.ad.campaignName, campaignGroup: lead.ad.adsetId ? `urn:li:sponsoredCampaignGroup:${lead.ad.adsetId}` : undefined, campaignGroupName: lead.ad.adsetName, creative: lead.ad.adId ? `urn:li:sponsoredCreative:${lead.ad.adId}` : undefined } },
      form: { name: lead.ad.formName, consents: lead.consents.map((item) => ({ id: item.key, text: item.text })) },
    };
    const body = JSON.stringify({ type: 'LEAD_ACTION', leadAction: 'CREATED', leadGenFormResponse: `urn:li:leadGenFormResponse:${lead.platformLeadId}`, leadGenForm: raw.leadGenForm, occuredAt: raw.submittedAt, mockLead: raw });
    return { headers: { 'content-type': 'application/json', 'x-li-signature': `hmacsha256=${hmacHex(secret, body)}` }, rawBody: body };
  },
  sampleLead(suffix, now) {
    const person = samplePerson(suffix);
    return {
      platformLeadId: `mock-linkedin-${suffix}`,
      createdAt: now.toISOString(),
      ad: { platform: 'linkedin', campaignId: '300000001', campaignName: 'Office interiors', adsetId: '600000001', adsetName: 'Facility managers India', adId: '900000001', adName: null, formId: '7000001', formName: 'Office makeover enquiry' },
      fields: { firstName: 'Sample', lastName: `Lead ${suffix}`, emailAddress: person.email, phoneNumber: person.phone, companyName: 'Sample Works Pvt Ltd', city: person.city },
      consents: [{ key: 'consent-1', text: 'I agree that Lotus Home may email me about its products.', checked: true }],
      isTest: true,
    };
  },
};

export const AD_PROVIDERS: Record<AdPlatform, AdLeadProvider> = { meta: metaProvider, google: googleProvider, linkedin: linkedInProvider };

/** The notices of a webhook body for this connection (Google needs the consent questions to read its columns). */
export function noticesOf(platform: AdPlatform, rawBody: string, mock: boolean, consentKeys: string[]): AdLeadNotice[] {
  return platform === 'google' ? googleProvider.readWith(rawBody, consentKeys) : AD_PROVIDERS[platform].parse(rawBody, mock);
}

/** The secrets a new mock connection gets (a live one types its platform's own). */
export function newSecrets(platform: AdPlatform): { secret: string; verifyToken: string | null } {
  const secret = platform === 'google' ? `gk_${randomBytes(18).toString('base64url')}` : randomBytes(24).toString('hex');
  return { secret, verifyToken: platform === 'meta' ? `vt_${randomBytes(12).toString('base64url')}` : null };
}

/** The mapped lead: each lead field from its platform field; the answers no field takes go to "message". */
export function applyMapping(lead: AdLead, mapping: Partial<Record<AdLeadField, string>>): Partial<Record<AdLeadField, string>> {
  const out: Partial<Record<AdLeadField, string>> = {};
  const used = new Set<string>();
  for (const field of AD_LEAD_FIELDS) {
    const name = mapping[field];
    if (name && lead.fields[name] !== undefined) {
      out[field] = lead.fields[name];
      used.add(name);
    }
  }
  const rest = Object.entries(lead.fields).filter(([name]) => !used.has(name));
  if (rest.length && !out.message) out.message = rest.map(([name, value]) => `${name}: ${value}`).join('\n').slice(0, 1000);
  return out;
}

/** The UTM tags a platform lead carries (the campaign name finds the WHIN campaign by its UTM). */
export function utmOf(lead: AdLead): Record<string, string> {
  const campaign = (lead.ad.campaignName ?? '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 100);
  return { ...UTM[lead.ad.platform], ...(campaign ? { utm_campaign: campaign } : {}) };
}

/** The ad attribution kept on the lead (ids and names only). */
export function adRefOf(lead: AdLead): Record<string, string> {
  return Object.fromEntries(Object.entries(lead.ad).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''));
}
