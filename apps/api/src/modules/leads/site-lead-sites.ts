// M08-07: the catalogue of lead sites (directories, B2B marketplaces, property portals) and how a
// lead is read from each. No database; unit-tested. Nothing here calls a site: every site is a
// candidate "to confirm with the owner" (docs/integrations/providers-and-lead-sources.md), and the
// lead notification emails below are made-up samples in each site's own layout (fake names,
// .example addresses, 98765 001xx numbers). Three ways in, one shape out (SiteLead):
//  - a signed webhook (JSON in our documented shape, or an inbound email forwarded as JSON);
//  - email parsing: the site's notification email forwarded to the connection's address, read by
//    the site's parser (labelled lines, in the site's own words);
//  - CSV: the site's export with a column mapping saved per connection.
// Consent: only a line the site labels "Consent" with the words it showed the person, and only for
// the channels those words name (WD-85); otherwise the lead is "service reply only".
import { createHash } from 'node:crypto';
import type { LedgerPurpose } from '../contacts/contact-input.js';

export const SITE_CODES = ['indiamart', 'justdial', 'sulekha', 'acres99', 'magicbricks', 'housing', 'bayut', 'propertyfinder', 'dubizzle', 'other'] as const;
export type SiteCode = (typeof SITE_CODES)[number];
export const SITE_METHODS = ['email', 'webhook', 'csv'] as const;
export type SiteMethod = (typeof SITE_METHODS)[number];
/** The lead fields a site lead can fill (also the CSV mapping targets). */
export const SITE_FIELDS = ['enquiryId', 'name', 'email', 'phone', 'whatsapp', 'city', 'company', 'listing', 'need', 'budget', 'urgency', 'message', 'consent'] as const;
export type SiteField = (typeof SITE_FIELDS)[number];

/** One enquiry as every way in reads it. */
export type SiteLead = {
  enquiryId: string;
  fields: Partial<Record<Exclude<SiteField, 'enquiryId' | 'consent'>, string>>;
  /** The site's own consent words and the channels they name (empty: no consent stated). */
  consent: { wording: string; purposes: LedgerPurpose[] } | null;
};

export type SiteEmail = { from: string; subject: string; text: string };

type SiteDef = {
  code: SiteCode;
  label: string;
  country: 'IN' | 'AE' | 'any';
  kind: 'b2b' | 'local_services' | 'property' | 'classifieds' | 'other';
  /** The lead source code a lead from this site carries (the inbox filter, ROI rows). */
  source: string;
  /** The labels the site's notification email uses for each field (lower case, no colon). */
  labels: Partial<Record<SiteField, string[]>>;
  sample: (suffix: string) => SiteEmail;
};

const COMMON: Partial<Record<SiteField, string[]>> = {
  name: ['name', 'full name', 'customer name', 'buyer name'],
  email: ['email', 'e-mail', 'email id'],
  phone: ['phone', 'mobile', 'mobile no', 'phone number', 'contact'],
  city: ['city', 'location'],
  message: ['message', 'comments'],
  listing: ['product', 'listing', 'property', 'service'],
  need: ['requirement'],
  budget: ['budget'],
  enquiryId: ['enquiry id', 'lead id'],
  consent: ['consent'],
};

/** Six digits from the sample's suffix (fake numbers in ranges no other sample uses: 99110 xxxxxx in India, 058 1xxxxxx in the UAE). */
const six = (suffix: string) => String([...suffix].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 1_000_000, 7)).padStart(6, '0');
const num = (suffix: string) => `9911${six(suffix)}`;
const uae = (suffix: string) => `+971581${six(suffix)}`;

export const SITES: Record<SiteCode, SiteDef> = {
  indiamart: {
    code: 'indiamart',
    label: 'IndiaMART',
    country: 'IN',
    kind: 'b2b',
    source: 'site_indiamart',
    labels: { name: ['buyer name', 'sender name'], phone: ['mobile', 'buyer mobile'], email: ['email'], city: ['city'], company: ['company', 'buyer company'], listing: ['product', 'product name'], need: ['requirement', 'requirement details'], budget: ['order value', 'approx order value'], urgency: ['when required'], enquiryId: ['enquiry id', 'query id'] },
    sample: (s) => ({
      from: 'buyleads@indiamart.example',
      subject: `Enquiry for Teak Wood Sofa Set from Anil Kumar (${s})`,
      text: `Dear Seller,\nYou have received an enquiry on IndiaMART.\n\nProduct: Teak Wood Sofa Set\nBuyer Name: Anil Kumar\nBuyer Company: Kumar Interiors\nMobile: +91-${num(s)}\nEmail: anil.kumar.${s}@example.in\nCity: Pune, Maharashtra\nRequirement: Need a 5-seater teak sofa set for a new office lounge.\nApprox Order Value: Rs. 60,000 to 80,000\nWhen Required: Within 2 weeks\nEnquiry ID: IM-${s}\n\nThis is a sample notification for testing.`,
    }),
  },
  justdial: {
    code: 'justdial',
    label: 'JustDial',
    country: 'IN',
    kind: 'local_services',
    source: 'site_justdial',
    labels: { name: ['customer name', 'caller name'], phone: ['mobile no', 'mobile'], city: ['area', 'city'], listing: ['category'], need: ['requirement', 'search'], enquiryId: ['lead id', 'reference no'] },
    sample: (s) => ({
      from: 'leads@justdial.example',
      subject: `New JD lead: Furniture Dealers (${s})`,
      text: `Hello Business Partner,\nA customer searched for you on JustDial.\nCustomer Name: Meera Iyer\nMobile No: ${num(s)}\nArea: Kothrud, Pune\nCategory: Furniture Dealers\nRequirement: Dining table for 6\nLead ID: JD-${s}`,
    }),
  },
  sulekha: {
    code: 'sulekha',
    label: 'Sulekha',
    country: 'IN',
    kind: 'local_services',
    source: 'site_sulekha',
    labels: { name: ['name'], phone: ['phone'], email: ['email'], city: ['locality', 'city'], listing: ['service'], need: ['requirement'], urgency: ['start date'], enquiryId: ['lead no'] },
    sample: (s) => ({
      from: 'need@sulekha.example',
      subject: `Sulekha: new requirement for Interior Designers (${s})`,
      text: `Name: Farhan Shaikh\nPhone: +91 ${num(s)}\nEmail: farhan.${s}@example.in\nLocality: Baner, Pune\nService: Interior Designers\nRequirement: 2BHK full interior\nStart Date: Next month\nLead No: SU-${s}`,
    }),
  },
  acres99: {
    code: 'acres99',
    label: '99acres',
    country: 'IN',
    kind: 'property',
    source: 'site_ninetynineacres',
    labels: { name: ['name'], phone: ['contact', 'mobile'], email: ['email'], listing: ['property', 'property id'], budget: ['budget'], city: ['city'], message: ['message'], enquiryId: ['query id'] },
    sample: (s) => ({
      from: 'response@99acres.example',
      subject: `99acres response for your property (${s})`,
      text: `Name: Kavita Rao\nContact: ${num(s)}\nEmail: kavita.rao.${s}@example.in\nProperty: 3 BHK, Wakad, Pune (Z-1001)\nBudget: 95 Lac\nCity: Pune\nMessage: Is the price negotiable?\nQuery ID: 99A-${s}`,
    }),
  },
  magicbricks: {
    code: 'magicbricks',
    label: 'MagicBricks',
    country: 'IN',
    kind: 'property',
    source: 'site_magicbricks',
    labels: { name: ['buyer'], phone: ['mobile'], email: ['email'], listing: ['project', 'property'], message: ['message'], city: ['city'], enquiryId: ['enquiry ref'] },
    sample: (s) => ({
      from: 'enquiry@magicbricks.example',
      subject: `MagicBricks enquiry: Lotus Greens (${s})`,
      text: `Buyer: Sandeep Kulkarni\nMobile: +91${num(s)}\nEmail: sandeep.k.${s}@example.in\nProject: Lotus Greens, Hinjewadi\nCity: Pune\nMessage: Please share the floor plan.\nEnquiry Ref: MB-${s}`,
    }),
  },
  housing: {
    code: 'housing',
    label: 'Housing.com',
    country: 'IN',
    kind: 'property',
    source: 'site_housing',
    labels: { name: ['lead name'], phone: ['phone number'], email: ['email'], listing: ['listing'], city: ['locality'], enquiryId: ['lead id'] },
    sample: (s) => ({
      from: 'leads@housing.example',
      subject: `You have a new lead on Housing.com (${s})`,
      text: `Lead name: Pooja Menon\nPhone number: ${num(s)}\nEmail: pooja.m.${s}@example.in\nListing: 2 BHK flat for rent, Aundh\nLocality: Aundh, Pune\nLead ID: HC-${s}`,
    }),
  },
  bayut: {
    code: 'bayut',
    label: 'Bayut',
    country: 'AE',
    kind: 'property',
    source: 'site_bayut',
    labels: { name: ['name'], phone: ['phone'], email: ['email'], listing: ['listing title', 'property reference'], message: ['message'], city: ['location'], enquiryId: ['lead id'], consent: ['consent'] },
    sample: (s) => ({
      from: 'leads@bayut.example',
      subject: `New lead for your listing on Bayut (${s})`,
      text: `Name: Omar Haddad\nPhone: ${uae(s)}\nEmail: omar.h.${s}@example.ae\nListing title: 2 BR apartment, Dubai Marina\nProperty reference: BY-REF-1001\nLocation: Dubai\nMessage: Is it available from January?\nConsent: The enquirer agreed to be contacted by email about this property.\nLead ID: BY-${s}`,
    }),
  },
  propertyfinder: {
    code: 'propertyfinder',
    label: 'Property Finder',
    country: 'AE',
    kind: 'property',
    source: 'site_propertyfinder',
    labels: { name: ['client name'], phone: ['mobile'], email: ['email'], listing: ['property', 'reference'], message: ['message'], city: ['location'], enquiryId: ['lead reference'] },
    sample: (s) => ({
      from: 'leads@propertyfinder.example',
      subject: `Property Finder lead (${s})`,
      text: `Client name: Layla Mansour\nMobile: ${uae(s)}\nEmail: layla.${s}@example.ae\nProperty: Villa, Arabian Ranches\nLocation: Dubai\nMessage: Please call after 5 pm.\nLead reference: PF-${s}`,
    }),
  },
  dubizzle: {
    code: 'dubizzle',
    label: 'Dubizzle',
    country: 'AE',
    kind: 'classifieds',
    source: 'site_dubizzle',
    labels: { name: ['sender name'], phone: ['sender phone'], email: ['sender email'], listing: ['ad'], message: ['message'], enquiryId: ['message id'] },
    sample: (s) => ({
      from: 'reply@dubizzle.example',
      subject: `Someone replied to your ad on dubizzle (${s})`,
      text: `Sender name: Yusuf Rahman\nSender phone: ${uae(s)}\nSender email: yusuf.${s}@example.ae\nAd: Studio for rent, JLT\nMessage: Can I see it this weekend?\nMessage ID: DZ-${s}`,
    }),
  },
  other: {
    code: 'other',
    label: 'Other directory',
    country: 'any',
    kind: 'other',
    source: 'directory',
    labels: {},
    sample: (s) => ({
      from: 'leads@directory.example',
      subject: `New enquiry (${s})`,
      text: `Name: Test Person\nPhone: +91 ${num(s)}\nEmail: test.${s}@example.in\nProduct: Sample listing\nMessage: Please call me.\nEnquiry ID: OT-${s}`,
    }),
  },
};

/** Every source code a site lead can carry. */
export const SITE_SOURCES = SITE_CODES.map((code) => SITES[code].source);

const fold = (text: string) => text.trim().toLowerCase().replace(/[\s_]+/g, ' ');
const cut = (value: string | undefined, max: number) => (value ? value.trim().slice(0, max) || undefined : undefined);

/** "email", "WhatsApp", "SMS", "call" named in the site's consent words. */
export function purposesIn(words: string): LedgerPurpose[] {
  const text = words.toLowerCase();
  const out: LedgerPurpose[] = [];
  if (/\be-?mail\b/.test(text)) out.push('email');
  if (/\bwhats ?app\b/.test(text)) out.push('whatsapp');
  if (/\bsms\b|\btext message/.test(text)) out.push('sms');
  if (/\bcall(s|ed)?\b|\bphone call/.test(text)) out.push('calls');
  return out;
}

/** The consent the site states: its words, and the channels they name. A "no" is never consent. */
export function readConsent(words: string | undefined): SiteLead['consent'] {
  const wording = cut(words, 800);
  if (!wording || /\b(not|no|declined|refused|did not)\b/i.test(wording)) return null;
  const purposes = purposesIn(wording);
  return purposes.length ? { wording, purposes } : null;
}

/** A stable id for an enquiry the site gave no id for (the same email twice is the same lead). */
export function fingerprint(parts: string[]): string {
  return `fp-${createHash('sha256').update(parts.map(fold).join('|')).digest('hex').slice(0, 24)}`;
}

/** Reads a lead notification email with the site's parser. Null: not a lead we can read. */
export function parseSiteEmail(site: SiteCode, email: SiteEmail): SiteLead | null {
  const def = SITES[site];
  const labels: Partial<Record<SiteField, string[]>> = { ...COMMON };
  for (const [field, list] of Object.entries(def.labels) as [SiteField, string[]][]) labels[field] = [...list, ...(COMMON[field] ?? [])];
  const found: Partial<Record<SiteField, string>> = {};
  for (const line of email.text.slice(0, 20_000).split(/\r?\n/).slice(0, 200)) {
    const match = /^\s*([A-Za-z][A-Za-z .\-/]{0,40}?)\s*[:：]\s*(.+)$/.exec(line);
    if (!match) continue;
    const label = fold(match[1]!);
    const field = (Object.entries(labels) as [SiteField, string[]][]).find(([, list]) => list.includes(label))?.[0];
    if (field && !found[field]) found[field] = match[2]!.trim();
  }
  if (!found.email && !found.phone && !found.whatsapp) return null;
  const fields: SiteLead['fields'] = {};
  for (const field of SITE_FIELDS) {
    if (field === 'enquiryId' || field === 'consent') continue;
    const value = cut(found[field], field === 'message' || field === 'need' ? 1000 : 200);
    if (value) fields[field] = value;
  }
  return {
    enquiryId: cut(found.enquiryId, 200)?.replace(/[^A-Za-z0-9._:-]/g, '') || fingerprint([site, email.subject, found.email ?? '', found.phone ?? '', found.listing ?? '']),
    fields,
    consent: readConsent(found.consent),
  };
}

/** A webhook payload in our documented shape ({ enquiryId, name, email, phone, listing, …, consent: { wording } }). */
export function parseSitePayload(site: SiteCode, payload: Record<string, unknown>): SiteLead | null {
  if (payload.type === 'email') {
    const email = { from: String(payload.from ?? '').slice(0, 200), subject: String(payload.subject ?? '').slice(0, 300), text: String(payload.text ?? '').slice(0, 20_000) };
    return parseSiteEmail(site, email);
  }
  const text = (value: unknown, max: number) => (typeof value === 'string' || typeof value === 'number' ? cut(String(value), max) : undefined);
  const fields: SiteLead['fields'] = {};
  for (const field of SITE_FIELDS) {
    if (field === 'enquiryId' || field === 'consent') continue;
    const value = text(payload[field], field === 'message' || field === 'need' ? 1000 : 200);
    if (value) fields[field] = value;
  }
  if (!fields.email && !fields.phone && !fields.whatsapp) return null;
  const consent = payload.consent && typeof payload.consent === 'object' ? text((payload.consent as Record<string, unknown>).wording, 800) : text(payload.consent, 800);
  const id = text(payload.enquiryId ?? payload.id, 200)?.replace(/[^A-Za-z0-9._:-]/g, '');
  return { enquiryId: id || fingerprint([site, fields.email ?? '', fields.phone ?? '', fields.listing ?? '', fields.message ?? '']), fields, consent: readConsent(consent) };
}

/** One CSV row read with the connection's mapping (column heading per field). */
export function parseSiteRow(site: SiteCode, cell: (field: SiteField) => string | undefined, rowNumber: number, fileName: string): SiteLead | null {
  const fields: SiteLead['fields'] = {};
  for (const field of SITE_FIELDS) {
    if (field === 'enquiryId' || field === 'consent') continue;
    const value = cut(cell(field), field === 'message' || field === 'need' ? 1000 : 200);
    if (value) fields[field] = value;
  }
  if (!fields.email && !fields.phone && !fields.whatsapp) return null;
  const id = cut(cell('enquiryId'), 200)?.replace(/[^A-Za-z0-9._:-]/g, '');
  return { enquiryId: id || fingerprint([site, fields.email ?? '', fields.phone ?? '', fields.listing ?? '', fileName, String(rowNumber)]), fields, consent: readConsent(cell('consent')) };
}
