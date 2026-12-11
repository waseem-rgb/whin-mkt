// M22: what each local mock provider holds when it is connected, and the sample activity the "Add
// sample activity" button makes (a new record plus, for connectors with webhooks, the signed event
// the provider would send). Every person is made up (example.test addresses, +91 98xxx numbers),
// except that the first two people reuse two of the company's own contacts' emails, so matching an
// existing person can be seen on this machine.
import { createHash } from 'node:crypto';

export type MockRecord = { object: string; id: string; data: Record<string, unknown> };
/** A webhook the mock provider sends: its body and its event id / topic headers (signature added later). */
export type MockWebhook = { topic: string; body: Record<string, unknown> | unknown[]; headers: Record<string, string> };
export type Person = { first: string; last: string; email: string; phone: string; city: string; country: string; company: string };

// Names no seed or test uses, so a connector's made-up people never show up in other tests' searches.
const FIRST = ['Advait', 'Amara', 'Rehan', 'Inaya', 'Zayd', 'Anaya', 'Nirav', 'Rumi', 'Hiba', 'Kavish', 'Rania', 'Darsh'];
const LAST = ['Hashmi', 'Naqvi', 'Tamimi', 'Varghese', 'Zaidi', 'Mirza', 'Jaber', 'Aziz', 'Lobo', 'Kamath', 'Sodhi', 'Wadia'];
const CITIES: [string, string][] = [['Mumbai', 'IN'], ['Bengaluru', 'IN'], ['Dubai', 'AE'], ['Pune', 'IN'], ['Abu Dhabi', 'AE'], ['Delhi', 'IN']];
const COMPANIES = ['Lotus Traders', 'Gulf Interiors', 'Sunrise Foods', 'Blue Palm LLC', 'Indigo Textiles', 'Cedar Homes'];

/** A stable small number from text (the same company and provider always get the same people). */
export function seedOf(...parts: string[]): number {
  return createHash('sha256').update(parts.join('|')).digest().readUInt32BE(0);
}

export function mockPeople(seed: number, count: number, reuseEmails: string[] = []): Person[] {
  return Array.from({ length: count }, (_, index) => {
    const n = seed + index * 7;
    const first = FIRST[n % FIRST.length]!;
    const last = LAST[Math.floor(n / 8) % LAST.length]!;
    const [city, country] = CITIES[Math.floor(n / 32) % CITIES.length]!;
    const email = reuseEmails[index] ?? `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, '') + `.${(n % 900) + 100}@example.test`;
    const phone = country === 'AE' ? `+97150${String(1000000 + (n % 8999999)).slice(0, 7)}` : `+9198${String(10000000 + (n % 89999999)).slice(0, 8)}`;
    return { first, last, email, phone, city, country, company: COMPANIES[Math.floor(n / 128) % COMPANIES.length]! };
  });
}

/** A person as a provider's person object holds them, keyed like the catalogue's field paths. */
export function personAs(provider: string, person: Person): Record<string, unknown> {
  switch (provider) {
    case 'salesforce':
      return { Email: person.email, Phone: person.phone, FirstName: person.first, LastName: person.last, Account: { Name: person.company }, MailingCity: person.city, MailingCountry: person.country, Title: 'Buyer' };
    case 'zoho_crm':
      return { Email: person.email, Phone: person.phone, First_Name: person.first, Last_Name: person.last, Account_Name: person.company, Mailing_City: person.city, Mailing_Country: person.country, Title: 'Buyer' };
    case 'hubspot':
      return { email: person.email, phone: person.phone, firstname: person.first, lastname: person.last, company: person.company, city: person.city, country: person.country, jobtitle: 'Buyer' };
    case 'shopify':
      return { email: person.email, phone: person.phone, first_name: person.first, last_name: person.last, default_address: { city: person.city, country_code: person.country, company: person.company } };
    case 'woocommerce':
      return { email: person.email, first_name: person.first, last_name: person.last, billing: { phone: person.phone, company: person.company, city: person.city, country: person.country } };
    case 'magento':
      return { email: person.email, telephone: person.phone, firstname: person.first, lastname: person.last, company: person.company, city: person.city, country_id: person.country };
    default:
      return { email: person.email, phone: person.phone, name: `${person.first} ${person.last}` };
  }
}

/** The records a mock provider starts with. Later stories add their providers' objects here. */
export function mockSeed(provider: string, seed: number, reuseEmails: string[], now: Date, currency: string): MockRecord[] {
  const people = mockPeople(seed, 6, reuseEmails);
  const builder = SEEDERS[provider];
  return builder ? builder({ provider, people, seed, now, currency }) : [];
}

export type SeedInput = { provider: string; people: Person[]; seed: number; now: Date; currency: string };
type Seeder = (input: SeedInput) => MockRecord[];

/** CRM mocks: people, their companies, and a few deal stage changes. */
function crmSeed({ provider, people, seed, now }: SeedInput): MockRecord[] {
  const records: MockRecord[] = people.map((person, index) => ({ object: 'contacts', id: `${provider.slice(0, 2)}c_${seed % 10000}_${index + 1}`, data: personAs(provider, person) }));
  const companies = [...new Set(people.map((person) => person.company))];
  const companyObject = provider === 'hubspot' ? 'companies' : 'accounts';
  companies.forEach((name, index) => records.push({ object: companyObject, id: `${provider.slice(0, 2)}a_${seed % 10000}_${index + 1}`, data: { name, domain: `${name.toLowerCase().replace(/[^a-z]/g, '')}.example.test` } }));
  const stageObject = provider === 'salesforce' ? 'opportunity_stages' : 'deal_stages';
  const stages = ['qualification', 'proposal', 'negotiation', 'closed_won'];
  people.slice(0, 3).forEach((person, index) => {
    records.push({
      object: stageObject,
      id: `${provider.slice(0, 2)}d_${seed % 10000}_${index + 1}`,
      data: { contactId: records[index]!.id, contactEmail: person.email, dealName: `${person.company} order`, stage: stages[index % stages.length], amount: String(25000 * (index + 1)) + '.00', changedAt: new Date(now.getTime() - (3 - index) * 86_400_000).toISOString() },
    });
  });
  return records;
}

export const SEEDERS: Record<string, Seeder> = {
  hubspot: crmSeed,
  salesforce: crmSeed,
  zoho_crm: crmSeed,
};

/**
 * Salesforce and Zoho CRM send their changes through a small relay (an Apex trigger / a Zoho
 * workflow webhook) in the WHINORA envelope: `{ id, type, createdAt, data: { id } }`, signed with
 * the connection's secret (whinora-signature). The receiver reads the record itself.
 */
function envelopeActivity(provider: string, prefix: string): ActivityBuilder {
  return ({ seed, now, count }) => {
    const person = mockPeople(seed + 1000 + count * 13, 1)[0]!;
    const id = `${prefix}c_new_${seed % 10000}_${count}`;
    return {
      records: [{ object: 'contacts', id, data: personAs(provider, person) }],
      webhook: { topic: 'contact.created', body: { id: `evt_${prefix}_${seed % 10000}_${count}`, type: 'contact.created', createdAt: now.toISOString(), data: { id } }, headers: {} },
    };
  };
}

/** "Add sample activity": one new record (a new person for CRMs) and the webhook the provider sends. */
export type ActivityInput = { provider: string; seed: number; now: Date; currency: string; count: number };
type ActivityBuilder = (input: ActivityInput) => { records: MockRecord[]; webhook: MockWebhook | null };

export const ACTIVITY: Record<string, ActivityBuilder> = {
  salesforce: (input) => envelopeActivity('salesforce', 'sa')(input),
  zoho_crm: (input) => envelopeActivity('zoho_crm', 'zo')(input),
  hubspot: ({ seed, now, count }) => {
    const person = mockPeople(seed + 1000 + count * 13, 1)[0]!;
    const id = `hsc_new_${seed % 10000}_${count}`;
    const record: MockRecord = { object: 'contacts', id, data: personAs('hubspot', person) };
    // HubSpot sends a list of events that name the object; the receiver reads the object itself.
    const eventId = Number(BigInt(seed) * 1000n + BigInt(count));
    return {
      records: [record],
      webhook: { topic: 'contact.creation', body: [{ eventId, subscriptionType: 'contact.creation', objectId: id, occurredAt: now.getTime() }], headers: {} },
    };
  },
};
