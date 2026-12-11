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

// ------------------------------------------------------------------ stores (M22-03) and payments (M22-04)

const PRODUCTS = ['Linen shirt', 'Brass lamp', 'Saffron tea set', 'Cotton saree', 'Oud candle', 'Teak tray'];
const PRICES = ['2499.00', '1850.00', '999.00', '4200.00', '650.00', '1375.50'];
const iso = (now: Date, daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
const unixOf = (now: Date, daysAgo: number) => Math.floor((now.getTime() - daysAgo * 86_400_000) / 1000);
const toMinor = (price: string) => Math.round(Number(price) * 100);

type StoreOrder = { n: number; person: Person; personId: string; price: string; product: string; cancelled: boolean; daysAgo: number };

function orderAs(provider: string, order: StoreOrder, currency: string): Record<string, unknown> {
  // M24-02: every second order used a coupon (discount sensitivity reads it).
  const deal = order.n % 2 === 0;
  return { ...orderShape(provider, order, currency), ...dealAs(provider, deal) };
}

function dealAs(provider: string, deal: boolean): Record<string, unknown> {
  switch (provider) {
    case 'shopify':
      return { total_discounts: deal ? '100.00' : '0.00', discount_codes: deal ? [{ code: 'WELCOME10' }] : [] };
    case 'woocommerce':
      return { discount_total: deal ? '100.00' : '0.00', coupon_lines: deal ? [{ code: 'welcome10' }] : [] };
    default:
      return { discount_amount: deal ? -100 : 0, coupon_code: deal ? 'WELCOME10' : null };
  }
}

function orderShape(provider: string, order: StoreOrder, currency: string): Record<string, unknown> {
  switch (provider) {
    case 'shopify':
      return { name: `#${1000 + order.n}`, email: order.person.email, phone: order.person.phone, customer: { id: order.personId, first_name: order.person.first, last_name: order.person.last }, total_price: order.price, currency, created_at: '', line_items: [{ title: order.product, quantity: 1 }], cancelled_at: order.cancelled ? 'yes' : null };
    case 'woocommerce':
      return { number: String(1000 + order.n), customer_id: order.personId, billing: { email: order.person.email, phone: order.person.phone, first_name: order.person.first, last_name: order.person.last }, total: order.price, currency, date_created_gmt: '', line_items: [{ name: order.product, quantity: 1 }], status: order.cancelled ? 'cancelled' : 'processing' };
    default:
      return { increment_id: String(100000100 + order.n), customer_id: order.personId, customer_email: order.person.email, customer_firstname: order.person.first, customer_lastname: order.person.last, billing_address: { telephone: order.person.phone }, grand_total: Number(order.price), order_currency_code: currency, created_at: '', items: [{ name: order.product, qty_ordered: 1 }], status: order.cancelled ? 'canceled' : 'processing' };
  }
}

const STORE_OBJECTS = { customers: 'customers', orders: 'orders', refunds: 'refunds', checkouts: 'checkouts' };

/** Store mocks: six customers, five orders (one cancelled), a part refund, two left checkouts and one finished. */
function storeSeed({ provider, people, seed, now, currency }: SeedInput): MockRecord[] {
  const p = provider.slice(0, 2);
  const tag = seed % 10000;
  const records: MockRecord[] = people.map((person, index) => ({ object: STORE_OBJECTS.customers, id: `${p}cu_${tag}_${index + 1}`, data: personAs(provider, person) }));
  const orders: StoreOrder[] = [0, 1, 2, 3, 0].map((who, index) => ({ n: index + 1, person: people[who]!, personId: `${p}cu_${tag}_${who + 1}`, price: PRICES[index]!, product: PRODUCTS[index]!, cancelled: index === 3, daysAgo: 10 - index * 2 }));
  for (const order of orders) {
    const data = orderAs(provider, order, currency);
    for (const key of ['created_at', 'date_created_gmt']) if (key in data) data[key] = iso(now, order.daysAgo);
    records.push({ object: STORE_OBJECTS.orders, id: `${p}o_${tag}_${order.n}`, data });
  }
  const refundOf = `${p}o_${tag}_1`;
  records.push({
    object: STORE_OBJECTS.refunds,
    id: `${p}r_${tag}_1`,
    data:
      provider === 'shopify'
        ? { order_id: refundOf, created_at: iso(now, 1), transactions: [{ amount: '500.00', currency }] }
        : provider === 'woocommerce'
          ? { order_id: refundOf, amount: '-500.00', currency, date_created_gmt: iso(now, 1) }
          : { order_id: refundOf, grand_total: 500, order_currency_code: currency, created_at: iso(now, 1) },
  });
  [1, 4, 2].forEach((who, index) => {
    const person = people[who]!;
    const completed = index === 2;
    const data =
      provider === 'shopify'
        ? { email: person.email, phone: person.phone, customer: { id: `${p}cu_${tag}_${who + 1}`, first_name: person.first, last_name: person.last }, total_price: PRICES[5 - index], currency, updated_at: iso(now, 0.2), line_items: [{ title: PRODUCTS[5 - index] }], completed_at: completed ? iso(now, 0.1) : null }
        : provider === 'woocommerce'
          ? { email: person.email, first_name: person.first, last_name: person.last, cart_total: PRICES[5 - index], currency, time: iso(now, 0.2), cart_contents: [{ name: PRODUCTS[5 - index] }], order_status: completed ? 'completed' : 'abandoned' }
          : { customer_id: `${p}cu_${tag}_${who + 1}`, customer_email: person.email, customer_firstname: person.first, customer_lastname: person.last, grand_total: Number(PRICES[5 - index]), quote_currency_code: currency, updated_at: iso(now, 0.2), items_count: 1, is_active: !completed };
    records.push({ object: STORE_OBJECTS.checkouts, id: `${p}k_${tag}_${index + 1}`, data });
  });
  return records;
}

/** A new order by a new customer, and the provider's webhook for it. */
function storeActivity(provider: string): ActivityBuilder {
  return ({ seed, now, currency, count }) => {
    const person = mockPeople(seed + 2000 + count * 17, 1)[0]!;
    const p = provider.slice(0, 2);
    const tag = seed % 10000;
    const order: StoreOrder = { n: 500 + count, person, personId: `${p}cu_new_${tag}_${count}`, price: PRICES[count % PRICES.length]!, product: PRODUCTS[count % PRODUCTS.length]!, cancelled: false, daysAgo: 0 };
    const data = orderAs(provider, order, currency);
    for (const key of ['created_at', 'date_created_gmt']) if (key in data) data[key] = now.toISOString();
    const id = `${p}o_new_${tag}_${count}`;
    const deliveryId = `${p}-${tag}-${count}-${now.getTime()}`;
    const webhook: MockWebhook =
      provider === 'shopify'
        ? { topic: 'orders/create', body: { id, ...data }, headers: { 'x-shopify-topic': 'orders/create', 'x-shopify-webhook-id': deliveryId } }
        : provider === 'woocommerce'
          ? { topic: 'order.created', body: { id, ...data }, headers: { 'x-wc-webhook-topic': 'order.created', 'x-wc-webhook-delivery-id': deliveryId } }
          : { topic: 'observer.sales_order_place_after', body: { event: 'observer.sales_order_place_after', data: { entity_id: id, ...data } }, headers: { 'x-magento-event-id': deliveryId } };
    return { records: [{ object: 'orders', id, data }], webhook };
  };
}

/** Payment mocks: two paid (the second for store order #1002 / 1002 / 100000102), one failed, one pending, a part refund. */
function paymentSeed({ provider, people, seed, now, currency }: SeedInput): MockRecord[] {
  const tag = seed % 10000;
  const lower = currency.toLowerCase();
  const plan: { who: number; price: string; status: 'paid' | 'failed' | 'pending'; order: string | null }[] = [
    { who: 0, price: '1499.00', status: 'paid', order: null },
    { who: 1, price: PRICES[1]!, status: 'paid', order: provider === 'razorpay' ? '#1002' : '1002' },
    { who: 0, price: '799.00', status: 'failed', order: null },
    { who: 3, price: '320.00', status: 'pending', order: null },
  ];
  const records: MockRecord[] = plan.map((one, index) => {
    const person = people[one.who]!;
    const amount = toMinor(one.price);
    if (provider === 'razorpay') {
      return {
        object: 'payments',
        id: `pay_${tag}${index + 1}`,
        data: { entity: 'payment', amount, currency, status: one.status === 'paid' ? 'captured' : one.status === 'failed' ? 'failed' : 'authorized', email: person.email, contact: person.phone, method: 'upi', notes: one.order ? { store_order_id: one.order } : {}, created_at: unixOf(now, 5 - index), ...(one.status === 'failed' && { error_code: 'BAD_REQUEST_ERROR', error_reason: 'payment_declined' }) },
      };
    }
    return {
      object: 'payments',
      id: `pi_${tag}${index + 1}`,
      data: { object: 'payment_intent', amount, amount_received: one.status === 'paid' ? amount : 0, currency: lower, status: one.status === 'paid' ? 'succeeded' : one.status === 'failed' ? 'requires_payment_method' : 'processing', receipt_email: person.email, customer: `cus_${tag}${one.who + 1}`, metadata: one.order ? { store_order_id: one.order } : {}, payment_method_types: ['card'], created: unixOf(now, 5 - index), ...(one.status === 'failed' && { last_payment_error: { code: 'card_declined', decline_code: 'insufficient_funds' } }) },
    };
  });
  records.push(
    provider === 'razorpay'
      ? { object: 'refunds', id: `rfnd_${tag}1`, data: { entity: 'refund', payment_id: `pay_${tag}1`, amount: 50000, currency, created_at: unixOf(now, 1) } }
      : { object: 'refunds', id: `re_${tag}1`, data: { object: 'refund', payment_intent: `pi_${tag}1`, amount: 50000, currency: lower, created: unixOf(now, 1) } },
  );
  return records;
}

/** A new successful payment by a new person, and the provider's webhook for it. */
function paymentActivity(provider: string): ActivityBuilder {
  return ({ seed, now, currency, count }) => {
    const person = mockPeople(seed + 3000 + count * 19, 1)[0]!;
    const tag = seed % 10000;
    const amount = toMinor(PRICES[count % PRICES.length]!);
    if (provider === 'razorpay') {
      const id = `pay_new${tag}${count}`;
      const entity = { id, entity: 'payment', amount, currency, status: 'captured', email: person.email, contact: person.phone, method: 'card', notes: {}, created_at: Math.floor(now.getTime() / 1000) };
      return { records: [{ object: 'payments', id, data: entity }] as MockRecord[], webhook: { topic: 'payment.captured', body: { entity: 'event', event: 'payment.captured', payload: { payment: { entity } }, created_at: entity.created_at }, headers: { 'x-razorpay-event-id': `evt_rp_${tag}_${count}_${now.getTime()}` } } as MockWebhook };
    }
    const id = `pi_new${tag}${count}`;
    const object = { id, object: 'payment_intent', amount, amount_received: amount, currency: currency.toLowerCase(), status: 'succeeded', receipt_email: person.email, customer: null, metadata: {}, payment_method_types: ['card'], created: Math.floor(now.getTime() / 1000) };
    return { records: [{ object: 'payments', id, data: object }] as MockRecord[], webhook: { topic: 'payment_intent.succeeded', body: { id: `evt_${tag}_${count}_${now.getTime()}`, object: 'event', type: 'payment_intent.succeeded', data: { object } }, headers: {} } as MockWebhook };
  };
}

// ------------------------------------------------------------------ support (M22-05)

const SUBJECTS = ['Where is my order?', 'Wrong size delivered', 'Refund not received yet', 'How do I change my address?', 'Invoice copy needed', 'Item arrived damaged'];
type TicketPlan = { who: number; status: 'open' | 'pending' | 'solved' | 'closed'; subject: string; priority: 'low' | 'normal' | 'high' | 'urgent'; daysAgo: number };

function ticketAs(provider: string, plan: TicketPlan, person: Person, now: Date): Record<string, unknown> {
  const opened = new Date(now.getTime() - plan.daysAgo * 86_400_000);
  const updated = new Date(now.getTime() - Math.max(plan.daysAgo - 1, 0) * 86_400_000);
  switch (provider) {
    case 'zendesk':
      return { subject: plan.subject, status: plan.status === 'open' ? 'open' : plan.status, priority: plan.priority, requester_id: requesterId(person.email), requester: { email: person.email, name: `${person.first} ${person.last}` }, via: { channel: 'email' }, created_at: opened.toISOString(), updated_at: updated.toISOString() };
    case 'freshdesk':
      return { subject: plan.subject, requester_id: requesterId(person.email), status: { open: 2, pending: 3, solved: 4, closed: 5 }[plan.status], priority: PRIORITY_CODES[plan.priority], requester: { email: person.email, name: `${person.first} ${person.last}` }, created_at: opened.toISOString(), updated_at: updated.toISOString() };
    default:
      return { type: 'ticket', ticket_attributes: { _default_title_: plan.subject }, ticket_state: plan.status === 'open' ? 'submitted' : plan.status === 'pending' ? 'waiting_on_customer' : 'resolved', contacts: { type: 'contact.list', contacts: [{ type: 'contact', id: requesterId(person.email), email: person.email }] }, created_at: Math.floor(opened.getTime() / 1000), updated_at: Math.floor(updated.getTime() / 1000) };
  }
}

/** A help desk's own stable id for a requester (the same person always gets the same id). */
function requesterId(email: string): string {
  let hash = 0;
  for (const char of email) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return String(hash);
}

const PRIORITY_CODES = { low: 1, normal: 2, high: 3, urgent: 4 } as const;

/** Support mocks: five tickets of four people (two open, one waiting, one solved, one closed) and one of a stranger. */
function supportSeed({ provider, people, seed, now }: SeedInput): MockRecord[] {
  const tag = seed % 10000;
  const plans: TicketPlan[] = [
    { who: 0, status: 'open', subject: SUBJECTS[0]!, priority: 'high', daysAgo: 2 },
    { who: 0, status: 'solved', subject: SUBJECTS[2]!, priority: 'normal', daysAgo: 20 },
    { who: 1, status: 'pending', subject: SUBJECTS[1]!, priority: 'normal', daysAgo: 4 },
    { who: 2, status: 'closed', subject: SUBJECTS[3]!, priority: 'low', daysAgo: 40 },
    { who: 3, status: 'open', subject: SUBJECTS[4]!, priority: 'urgent', daysAgo: 1 },
  ];
  const records = plans.map((plan, index) => ({ object: 'tickets', id: `${provider.slice(0, 2)}t_${tag}_${index + 1}`, data: ticketAs(provider, plan, people[plan.who]!, now) }));
  // Someone this company does not know: never made into a person.
  const stranger = mockPeople(seed + 777, 1)[0]!;
  records.push({ object: 'tickets', id: `${provider.slice(0, 2)}t_${tag}_9`, data: ticketAs(provider, { who: 0, status: 'open', subject: SUBJECTS[5]!, priority: 'normal', daysAgo: 1 }, stranger, now) });
  return records;
}

/** A new open ticket from the company's first known person, and the provider's webhook for it. */
function supportActivity(provider: string): ActivityBuilder {
  return ({ seed, now, count, reuseEmails }) => {
    const person = mockPeople(seed, 1, reuseEmails)[0]!;
    const tag = seed % 10000;
    const id = `${provider.slice(0, 2)}t_new_${tag}_${count}`;
    const data = ticketAs(provider, { who: 0, status: 'open', subject: SUBJECTS[(count + 5) % SUBJECTS.length]!, priority: 'normal', daysAgo: 0 }, person, now);
    const eventId = `evt_${provider.slice(0, 2)}_${tag}_${count}_${now.getTime()}`;
    const webhook: MockWebhook =
      provider === 'zendesk'
        ? { topic: 'zen:event-type:ticket.created', body: { type: 'zen:event-type:ticket.created', id: eventId, time: now.toISOString(), detail: { id } }, headers: {} }
        : provider === 'freshdesk'
          ? { topic: 'ticket.created', body: { id: eventId, type: 'ticket.created', createdAt: now.toISOString(), data: { id } }, headers: {} }
          : { topic: 'ticket.created', body: { type: 'notification_event', id: eventId, topic: 'ticket.created', created_at: Math.floor(now.getTime() / 1000), data: { item: { type: 'ticket', id } } }, headers: {} };
    return { records: [{ object: 'tickets', id, data }], webhook };
  };
}

// ------------------------------------------------------------------ analytics (M22-06)

/** GA4 mock: the last 14 days of a property's numbers (today excluded). */
function ga4Seed({ seed, now }: SeedInput): MockRecord[] {
  return Array.from({ length: 14 }, (_, index) => {
    const day = new Date(now.getTime() - (index + 1) * 86_400_000).toISOString().slice(0, 10);
    const n = seed + index * 31;
    const sessions = 400 + (n % 350);
    return { object: 'daily', id: day, data: { sessions, totalUsers: Math.round(sessions * 0.8), conversions: 5 + (n % 20), totalRevenue: `${(15000 + (n % 9000)).toFixed(2)}` } };
  });
}

/** Segment: two events from a site (an identify of the company's first person, with analytics allowed, and a page view). */
function segmentActivity({ seed, now, count, reuseEmails }: ActivityInput): { records: MockRecord[]; webhook: MockWebhook | null } {
  const tag = seed % 10000;
  const email = reuseEmails[0] ?? `segment.${tag}@example.test`;
  const consent = { categoryPreferences: { Analytics: true, Advertising: false } };
  const userId = `seg_user_${tag}`;
  const batch = [
    { type: 'identify', messageId: `seg-${tag}-${count}-1`, userId, anonymousId: `seg-anon-${tag}`, traits: { email }, timestamp: now.toISOString(), context: { consent } },
    { type: 'page', name: 'Pricing', messageId: `seg-${tag}-${count}-2`, userId, anonymousId: `seg-anon-${tag}`, properties: { path: '/pricing' }, timestamp: now.toISOString(), context: { consent } },
  ];
  return { records: [], webhook: { topic: 'batch', body: { batch }, headers: {} } };
}

// ------------------------------------------------------------------ warehouses (M22-07)

/** Warehouse mocks: a computed-traits table for the company's two first people and four others. */
function warehouseSeed({ people, seed }: SeedInput): MockRecord[] {
  const categories = ['home', 'fashion', 'food', 'gifts'];
  return people.map((person, index) => {
    const n = seed + index * 13;
    return {
      object: 'table:customer_traits',
      id: `row_${index + 1}`,
      data: { email: person.email, phone: person.phone, user_id: null, lifetime_value: 5000 + (n % 45000), churn_risk: [0.82, 0.15, 0.64, 0.3, 0.9, 0.05][index] ?? 0.5, orders_count: 1 + (n % 12), favourite_category: categories[n % categories.length] },
    };
  });
}

export const SEEDERS: Record<string, Seeder> = {
  hubspot: crmSeed,
  salesforce: crmSeed,
  zoho_crm: crmSeed,
  shopify: storeSeed,
  woocommerce: storeSeed,
  magento: storeSeed,
  razorpay: paymentSeed,
  stripe: paymentSeed,
  zendesk: supportSeed,
  freshdesk: supportSeed,
  intercom: supportSeed,
  ga4: ga4Seed,
  snowflake: warehouseSeed,
  bigquery: warehouseSeed,
  databricks: warehouseSeed,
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
/** `reuseEmails`: the company's first two contacts' emails (as the seed uses them). */
export type ActivityInput = { provider: string; seed: number; now: Date; currency: string; count: number; reuseEmails: string[] };
type ActivityBuilder = (input: ActivityInput) => { records: MockRecord[]; webhook: MockWebhook | null };

export const ACTIVITY: Record<string, ActivityBuilder> = {
  salesforce: (input) => envelopeActivity('salesforce', 'sa')(input),
  zoho_crm: (input) => envelopeActivity('zoho_crm', 'zo')(input),
  shopify: (input) => storeActivity('shopify')(input),
  woocommerce: (input) => storeActivity('woocommerce')(input),
  magento: (input) => storeActivity('magento')(input),
  razorpay: (input) => paymentActivity('razorpay')(input),
  stripe: (input) => paymentActivity('stripe')(input),
  zendesk: (input) => supportActivity('zendesk')(input),
  freshdesk: (input) => supportActivity('freshdesk')(input),
  intercom: (input) => supportActivity('intercom')(input),
  segment: segmentActivity,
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
