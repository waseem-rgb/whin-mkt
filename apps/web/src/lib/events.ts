// M14-01, M14-03: events as the API sends them, and the check-in app's offline logic. The scan,
// queue and sync steps are plain functions (tested in events.test.ts); the IndexedDB store at the
// end only keeps what they return.

export type EventType = 'in_person' | 'online' | 'hybrid';
export type EventStatus = 'draft' | 'published' | 'cancelled';
export type EventState = 'draft' | 'cancelled' | 'not_open_yet' | 'closed' | 'open' | 'waitlist' | 'full';
export type EventLanguage = 'en' | 'ar' | 'hi';
export type EventConsent = 'email' | 'whatsapp' | 'sms';
export type AttendMode = 'in_person' | 'online';

export const EVENT_TYPES: EventType[] = ['in_person', 'online', 'hybrid'];
export const EVENT_LANGUAGES: EventLanguage[] = ['en', 'ar', 'hi'];
export const EVENT_CONSENTS: EventConsent[] = ['email', 'whatsapp', 'sms'];

export type AttendanceCounts = {
  confirmed: number;
  waitlisted: number;
  awaitingEmail: number;
  cancelled: number;
  checkedIn: number;
  walkIns: number;
  inPerson: number;
  online: number;
  inPersonCheckedIn: number;
  overbooked: number;
  capacity: number | null;
  seatsUsed: number;
  placesLeft: number | null;
  lastCheckInAt: string | null;
  /** M14-02: seats held while people pay. M14-04: confirmed people marked as no-shows. */
  awaitingPayment?: number;
  noShows?: number;
};

export type EventSummary = {
  id: string;
  name: string;
  type: EventType;
  status: EventStatus;
  state: EventState;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  languages: EventLanguage[];
  defaultLanguage: EventLanguage;
  title: Partial<Record<EventLanguage, string>>;
  description: Partial<Record<EventLanguage, string>>;
  startsAt: string;
  endsAt: string;
  startsLocal: string;
  endsLocal: string;
  timeZone: string;
  companyTimeZone: string;
  venueName: string | null;
  venueAddress: string | null;
  /** 'hidden' when the person may not edit the event (WD-189: join links stay with the team). */
  joinUrl: string | null;
  capacity: number | null;
  waitlist: boolean;
  registrationOpensLocal: string | null;
  registrationClosesLocal: string | null;
  consents: EventConsent[];
  askPhone: boolean;
  askCompany: boolean;
  publicUrl: string | null;
  publicKey: string;
  counts: AttendanceCounts;
  sample: boolean;
  createdByName: string;
  updatedAt: string;
};

export type EventList = {
  items: EventSummary[];
  kpis: { upcoming: number; registrations: number; waitlisted: number; lastCheckInRate: { event: string; rate: number } | null };
  canCreate: boolean;
};

export type EventDetail = EventSummary & {
  staff: { id: string; name: string }[];
  staffOptions: { id: string; name: string; role: string }[];
  can: { edit: boolean; publish: boolean; cancel: boolean; manageStaff: boolean; checkIn: boolean; seeRegistrants: boolean; overbook: boolean; editTickets?: boolean; refund?: boolean; seeOrders?: boolean; followUpNow?: boolean; markAttendance?: boolean };
  /** M14-04: the follow-up after the event. */
  recordingUrl?: string | null;
  surveyUrl?: string | null;
  followUpEmails?: boolean;
  followUpsDoneAt?: string | null;
  ended?: boolean;
};

// ---- M14-02 tickets, promo codes, orders ------------------------------------------------------

export type TicketKind = 'free' | 'paid';
export type TicketSaleState = 'on_sale' | 'not_yet' | 'ended' | 'sold_out' | 'hidden';
export type TicketType = {
  id: string;
  name: Partial<Record<EventLanguage, string>>;
  description: Partial<Record<EventLanguage, string>>;
  kind: TicketKind;
  price: string;
  currency: string;
  capacity: number | null;
  salesStartLocal: string | null;
  salesEndLocal: string | null;
  position: number;
  status: 'active' | 'hidden';
  sold: number;
  state: TicketSaleState;
};
export type PromoCode = {
  id: string;
  code: string;
  kind: 'percent' | 'fixed';
  value: string;
  ticketTypeIds: string[];
  maxUses: number | null;
  uses: number;
  validFromLocal: string | null;
  validUntilLocal: string | null;
  active: boolean;
};
export type PaymentProvider = 'mock_gateway' | 'finance';
export type EventTickets = {
  currency: string;
  tax: { label: string; rate: string } | null;
  provider: PaymentProvider;
  providerReady: boolean;
  ticketTypes: TicketType[];
  promoCodes: PromoCode[];
  can: { edit: boolean; refund: boolean; seeOrders: boolean; seeRevenue: boolean };
};
export type OrderStatus = 'pending' | 'paid' | 'failed' | 'expired' | 'refunded' | 'partly_refunded';
export type Order = {
  id: string;
  number: string | null;
  status: OrderStatus;
  provider: PaymentProvider;
  registrationId: string;
  registrationStatus: string;
  buyer: string;
  email: string | null;
  ticket: string;
  promoCode: string | null;
  currency: string;
  listPrice: string;
  discount: string;
  total: string;
  refunded: string;
  invoiceNumber: string | null;
  createdAt: string;
  paidAt: string | null;
  refunds: { id: string; amount: string; reason: string; status: string; creditNote: string | null; ticketCancelled: boolean; by: string; at: string }[];
};
export type EventOrders = { provider: PaymentProvider; revenue: { currency: string; paid: string; refunded: string; net: string }[] | null; canRefund: boolean; items: Order[] };
export type PaymentSettings = {
  provider: PaymentProvider;
  providerReady: boolean;
  legalName: string;
  currency: string;
  taxRegistrationLabel: string | null;
  tax: { label: string; rate: string } | null;
  taxNote: string;
  /** CW7: null without events:manage. */
  taxRegistration: string | null;
  address: string | null;
  canEdit: boolean;
};

export const ORDER_TONE: Record<OrderStatus, 'success' | 'warning' | 'neutral' | 'info' | 'error'> = {
  pending: 'info',
  paid: 'success',
  failed: 'error',
  expired: 'neutral',
  refunded: 'neutral',
  partly_refunded: 'warning',
};

/** The number grouping for an amount: lakh for rupees, international otherwise. */
export const groupingOf = (currency: string) => (currency === 'INR' ? 'IN' : 'international');

/** The editable values of a ticket type (strings, as typed). */
export type TicketInput = { name: Partial<Record<EventLanguage, string>>; description: Partial<Record<EventLanguage, string>>; kind: TicketKind; price: string; capacity: string; salesStartLocal: string; salesEndLocal: string; status: 'active' | 'hidden' };

export function ticketInputOf(type: TicketType | null): TicketInput {
  return {
    name: type?.name ?? {},
    description: type?.description ?? {},
    kind: type?.kind ?? 'paid',
    price: type && type.kind === 'paid' ? type.price : '',
    capacity: type?.capacity ? String(type.capacity) : '',
    salesStartLocal: type?.salesStartLocal ?? '',
    salesEndLocal: type?.salesEndLocal ?? '',
    status: type?.status ?? 'active',
  };
}

export function ticketBodyOf(input: TicketInput, position: number) {
  const text = (value: string) => (value.trim() === '' ? null : value.trim());
  return {
    name: input.name,
    description: input.description,
    kind: input.kind,
    price: input.kind === 'paid' ? input.price.trim() : '0',
    capacity: input.capacity.trim() === '' ? null : Number(input.capacity),
    salesStartLocal: text(input.salesStartLocal),
    salesEndLocal: text(input.salesEndLocal),
    position,
    status: input.status,
  };
}

export type PromoInput = { code: string; kind: 'percent' | 'fixed'; value: string; ticketTypeIds: string[]; maxUses: string; validFromLocal: string; validUntilLocal: string; active: boolean };

export function promoInputOf(promo: PromoCode | null): PromoInput {
  return {
    code: promo?.code ?? '',
    kind: promo?.kind ?? 'percent',
    value: promo?.value ?? '',
    ticketTypeIds: promo?.ticketTypeIds ?? [],
    maxUses: promo?.maxUses ? String(promo.maxUses) : '',
    validFromLocal: promo?.validFromLocal ?? '',
    validUntilLocal: promo?.validUntilLocal ?? '',
    active: promo?.active ?? true,
  };
}

export function promoBodyOf(input: PromoInput) {
  const text = (value: string) => (value.trim() === '' ? null : value.trim());
  return {
    code: input.code.trim(),
    kind: input.kind,
    value: input.kind === 'percent' ? Number(input.value) : input.value.trim(),
    ticketTypeIds: input.ticketTypeIds,
    maxUses: input.maxUses.trim() === '' ? null : Number(input.maxUses),
    validFromLocal: text(input.validFromLocal),
    validUntilLocal: text(input.validUntilLocal),
    active: input.active,
  };
}

export type EventOptions = {
  brands: { id: string; name: string; defaultLanguage: EventLanguage }[];
  campaigns: { id: string; name: string; brandId: string | null }[];
  timeZone: string;
  country: string;
};

export type Registration = {
  id: string;
  number: number;
  status: 'awaiting_email' | 'pending_payment' | 'confirmed' | 'waitlisted' | 'cancelled';
  mode: AttendMode;
  source: 'form' | 'walk_in';
  language: EventLanguage;
  name: string;
  email: string | null;
  contactId: string | null;
  registeredAt: string;
  waitlistedAt: string | null;
  promotedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  checkedInAt: string | null;
  checkedInBy: string | null;
  checkedInDevice: string | null;
  overbooked: boolean;
  consents: string[];
  /** M14-02: the ticket's name, the seat hold and the latest order. M14-04: no-show, marked by the team. */
  ticket?: string | null;
  holdExpiresAt?: string | null;
  orderStatus?: OrderStatus | null;
  noShowAt?: string | null;
  attendanceMarked?: boolean;
  lastEmail: { kind: string; status: string; reasons: { code: string; message?: string }[]; at: string } | null;
};

export type Attendance = {
  eventId: string;
  counts: AttendanceCounts;
  recent: { name: string | null; at: string; walkIn: boolean; device: string | null }[];
  arrivals: { at: string; count: number }[];
  at: string;
};

/** The editable values of the event form (local times in the event's own zone). */
export type EventInput = {
  brandId: string;
  campaignId: string | null;
  name: string;
  type: EventType;
  languages: EventLanguage[];
  defaultLanguage: EventLanguage;
  title: Partial<Record<EventLanguage, string>>;
  description: Partial<Record<EventLanguage, string>>;
  startsLocal: string;
  endsLocal: string;
  timeZone: string;
  venueName: string;
  venueAddress: string;
  joinUrl: string;
  capacity: string;
  waitlist: boolean;
  registrationOpensLocal: string;
  registrationClosesLocal: string;
  consents: EventConsent[];
  askPhone: boolean;
  askCompany: boolean;
};

export function inputOf(event: EventSummary): EventInput {
  return {
    brandId: event.brand.id,
    campaignId: event.campaign?.id ?? null,
    name: event.name,
    type: event.type,
    languages: event.languages,
    defaultLanguage: event.defaultLanguage,
    title: event.title,
    description: event.description,
    startsLocal: event.startsLocal,
    endsLocal: event.endsLocal,
    timeZone: event.timeZone,
    venueName: event.venueName ?? '',
    venueAddress: event.venueAddress ?? '',
    joinUrl: event.joinUrl === 'hidden' ? '' : (event.joinUrl ?? ''),
    capacity: event.capacity === null ? '' : String(event.capacity),
    waitlist: event.waitlist,
    registrationOpensLocal: event.registrationOpensLocal ?? '',
    registrationClosesLocal: event.registrationClosesLocal ?? '',
    consents: event.consents,
    askPhone: event.askPhone,
    askCompany: event.askCompany,
  };
}

/** What the API takes: empty boxes become null; an online event has no venue, an in-person one no link. */
export function bodyOf(input: EventInput) {
  const text = (value: string) => (value.trim() === '' ? null : value.trim());
  return {
    ...input,
    venueName: input.type === 'online' ? null : text(input.venueName),
    venueAddress: input.type === 'online' ? null : text(input.venueAddress),
    joinUrl: input.type === 'in_person' ? null : text(input.joinUrl),
    capacity: input.capacity.trim() === '' ? null : Number(input.capacity),
    registrationOpensLocal: text(input.registrationOpensLocal),
    registrationClosesLocal: text(input.registrationClosesLocal),
  };
}

export const STATE_TONE: Record<EventState, 'success' | 'warning' | 'neutral' | 'info' | 'error'> = {
  draft: 'neutral',
  cancelled: 'neutral',
  not_open_yet: 'info',
  closed: 'neutral',
  open: 'success',
  waitlist: 'warning',
  full: 'error',
};

// ---- Public pages ----------------------------------------------------------------------------

export type PublicEventPage = {
  key: string;
  title: string;
  description: string;
  type: EventType;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  when: string;
  venueName: string | null;
  venueAddress: string | null;
  brand: string;
  language: EventLanguage;
  languages: EventLanguage[];
  direction: 'ltr' | 'rtl';
  state: EventState;
  placesLeft: number | null;
  form: import('./forms').PublicForm;
  /** M14-02: the tickets on offer (none: free registration as before) and whether a code can be typed. */
  ticketTypes?: { id: string; name: string; description: string; kind: TicketKind; price: string; currency: string; state: TicketSaleState }[];
  hasPromo?: boolean;
};

export type RegisterAnswer = { status: 'confirmed' | 'waitlisted' | 'pending_payment' | 'check_email'; token: string | null; checkoutUrl?: string | null };

/** A key the browser makes once per registration attempt, so a double click or retry is one registration. */
export function newIdempotencyKey(random: () => string = () => crypto.randomUUID()): string {
  return `reg-${random().replace(/[^A-Za-z0-9_-]/g, '')}`.slice(0, 64);
}

export type PublicTicket = {
  language: EventLanguage;
  languages: EventLanguage[];
  direction: 'ltr' | 'rtl';
  brand: string;
  title: string;
  type: EventType;
  when: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  venueName: string | null;
  venueAddress: string | null;
  eventCancelled: boolean;
  status: 'confirmed' | 'waitlisted' | 'pending_payment' | 'cancelled';
  mode: AttendMode;
  firstName: string;
  qr: { svg: string; code: string } | null;
  joinUrl: string | null;
  checkedInAt: string | null;
  calendar: { google: string; outlook: string; ics: string } | null;
  canCancel: boolean;
  eventUrl: string;
  /** M14-02 */
  ticket?: { name: string; kind: string | null } | null;
  holdExpiresAt?: string | null;
  canPay?: boolean;
  order?: { status: OrderStatus; total: string; refunded: string; currency: string } | null;
  receiptUrl?: string | null;
};

/** The mock gateway's hosted checkout and the mock WHIN-Finance pay page (local only). */
export type MockCheckout = { status: 'open' | 'succeeded' | 'failed' | 'pending'; orderStatus: OrderStatus; amount: string; currency: string; description: string; language: EventLanguage; returnUrl: string };
export type MockFinancePay = { status: OrderStatus; amount: string; currency: string; description: string; invoiceNumber: string | null; language: EventLanguage; returnUrl: string };

/** An SVG as an <img> source (the QR is drawn by the API; no script, no outside request). */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

// ---- Check-in (M14-03) -----------------------------------------------------------------------

/** What a check-in device keeps of each ticket (WD-192): the code's hash, a short name, the mode, confirmed or waiting. */
export type RosterTicket = { h: string; n: string; m: AttendMode; s: 'c' | 'w'; at: string | null };

export type Roster = {
  event: { id: string; name: string; title: string; type: EventType; status: EventStatus; startsAt: string; endsAt: string; timeZone: string; brand: string; consents: EventConsent[]; consentTexts: Record<string, string> };
  tickets: RosterTicket[];
  counts: AttendanceCounts;
  can: { walkIn: boolean; overbook: boolean };
  at: string;
};

/** A scan waiting to reach the server. */
export type QueuedScan = { id: string; hash: string; at: string };

export type ScanOutcome = 'checked_in' | 'already' | 'unknown' | 'not_confirmed';

export type SyncResult = { id: string; outcome: ScanOutcome; name: string | null; at: string | null; device: string | null; mode: string | null };

/** The device's state: the roster (by hash), the scans not yet sent and the ones the server overruled. */
export type CheckInState = {
  tickets: Record<string, RosterTicket>;
  queue: QueuedScan[];
  /** Scans this device showed as "checked in" that another device had already done first (WD-193). */
  conflicts: { id: string; name: string | null; at: string | null; device: string | null }[];
};

export const QR_PREFIX = 'WHIN-T1:';
const CODE = /^[A-Za-z0-9_-]{22}$/;
export const SYNC_BATCH = 500;

/** A scanned QR or a typed code: the 22-character code, else null. Spaces typed between groups are ignored. */
export function readTicketText(value: string): string | null {
  let text = value.trim();
  if (text.toUpperCase().startsWith(QR_PREFIX)) text = text.slice(QR_PREFIX.length);
  text = text.replace(/\s+/g, '');
  return CODE.test(text) ? text : null;
}

/** The SHA-256 (hex) of a code: what the roster holds (the code itself is never stored). */
export async function hashTicket(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function stateFromRoster(roster: Roster, queue: QueuedScan[] = [], conflicts: CheckInState['conflicts'] = []): CheckInState {
  const tickets: Record<string, RosterTicket> = {};
  for (const ticket of roster.tickets) tickets[ticket.h] = ticket;
  // Scans not yet sent stay checked in on this device even after a fresh roster.
  for (const scan of queue) if (tickets[scan.hash] && !tickets[scan.hash]!.at) tickets[scan.hash] = { ...tickets[scan.hash]!, at: scan.at };
  return { tickets, queue, conflicts };
}

export type LocalScan = { outcome: ScanOutcome; name: string | null; mode: AttendMode | null; at: string | null; queued: QueuedScan | null };

/**
 * A scan on this device, online or not: the answer at once from the roster. A new check-in is
 * queued for the server; a ticket already checked in here (or in the roster) says so; a waiting or
 * unknown ticket is refused. The server has the last word when the queue is sent (first scan wins).
 */
export function scanTicket(state: CheckInState, hash: string, now: Date, newId: () => string): { state: CheckInState; result: LocalScan } {
  const ticket = state.tickets[hash];
  if (!ticket) return { state, result: { outcome: 'unknown', name: null, mode: null, at: null, queued: null } };
  if (ticket.s !== 'c') return { state, result: { outcome: 'not_confirmed', name: ticket.n, mode: ticket.m, at: null, queued: null } };
  if (ticket.at) return { state, result: { outcome: 'already', name: ticket.n, mode: ticket.m, at: ticket.at, queued: null } };
  const queued: QueuedScan = { id: newId(), hash, at: now.toISOString() };
  return {
    state: { ...state, tickets: { ...state.tickets, [hash]: { ...ticket, at: queued.at } }, queue: [...state.queue, queued] },
    result: { outcome: 'checked_in', name: ticket.n, mode: ticket.m, at: queued.at, queued },
  };
}

/** The next batch to send (oldest first). */
export function nextBatch(state: CheckInState): QueuedScan[] {
  return state.queue.slice(0, SYNC_BATCH);
}

/**
 * The server's answers to a batch: the answered scans leave the queue; a scan another device had
 * already done becomes a conflict (shown as "already checked in"), with the server's time.
 */
export function applySync(state: CheckInState, sent: QueuedScan[], results: SyncResult[], ownDevice: string): CheckInState {
  const answered = new Map(results.map((result) => [result.id, result]));
  const tickets = { ...state.tickets };
  const conflicts = [...state.conflicts];
  for (const scan of sent) {
    const result = answered.get(scan.id);
    if (!result) continue;
    const ticket = tickets[scan.hash];
    if (result.outcome === 'already') {
      if (ticket) tickets[scan.hash] = { ...ticket, at: result.at ?? ticket.at };
      // Checked in earlier by this same device (another scan of ours got there first): not a conflict.
      if (result.device !== ownDevice) conflicts.push({ id: scan.id, name: result.name ?? ticket?.n ?? null, at: result.at, device: result.device });
    } else if (result.outcome === 'checked_in') {
      if (ticket) tickets[scan.hash] = { ...ticket, at: result.at ?? scan.at };
    } else if (ticket) {
      // Cancelled or moved to the waitlist since the roster was taken.
      tickets[scan.hash] = { ...ticket, at: null, s: result.outcome === 'not_confirmed' ? 'w' : ticket.s };
      conflicts.push({ id: scan.id, name: result.name ?? ticket.n, at: null, device: null });
    }
  }
  return { tickets, queue: state.queue.filter((scan) => !answered.has(scan.id)), conflicts: conflicts.slice(-50) };
}

/** Counts this device can show offline (the server's counts replace them when online). */
export function localCounts(state: CheckInState) {
  const tickets = Object.values(state.tickets).filter((ticket) => ticket.s === 'c');
  return { expected: tickets.length, checkedIn: tickets.filter((ticket) => ticket.at).length, waiting: state.queue.length };
}

/** A device name for the audit (no personal data): kept per browser. */
export function deviceName(random: () => string): string {
  return `device-${random().replace(/[^A-Za-z0-9]/g, '').slice(0, 8)}`;
}

// ---- The offline store (IndexedDB) -----------------------------------------------------------

export type CheckInStore = {
  load(eventId: string): Promise<{ roster: Roster | null; queue: QueuedScan[] }>;
  saveRoster(eventId: string, roster: Roster): Promise<void>;
  saveQueue(eventId: string, queue: QueuedScan[]): Promise<void>;
  clear(eventId: string): Promise<void>;
};

/** For tests and browsers without IndexedDB (private windows): memory only. */
export function memoryStore(): CheckInStore {
  const data = new Map<string, { roster: Roster | null; queue: QueuedScan[] }>();
  const of = (id: string) => data.get(id) ?? { roster: null, queue: [] };
  return {
    load: async (id) => structuredClone(of(id)),
    saveRoster: async (id, roster) => void data.set(id, { ...of(id), roster: structuredClone(roster) }),
    saveQueue: async (id, queue) => void data.set(id, { ...of(id), queue: structuredClone(queue) }),
    clear: async (id) => void data.delete(id),
  };
}

const DB_NAME = 'whin-checkin';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** The browser's IndexedDB: one record per event (its roster) and one per event (its queue). */
export function indexedDbStore(factory: IDBFactory = indexedDB): CheckInStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('rosters');
        req.result.createObjectStore('queues');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  async function run<T>(store: 'rosters' | 'queues', mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    try {
      return await request(work(db.transaction(store, mode).objectStore(store)));
    } finally {
      db.close();
    }
  }
  return {
    async load(id) {
      const roster = ((await run('rosters', 'readonly', (s) => s.get(id))) as Roster | undefined) ?? null;
      const queue = ((await run('queues', 'readonly', (s) => s.get(id))) as QueuedScan[] | undefined) ?? [];
      return { roster, queue };
    },
    saveRoster: async (id, roster) => void (await run('rosters', 'readwrite', (s) => s.put(roster, id))),
    saveQueue: async (id, queue) => void (await run('queues', 'readwrite', (s) => s.put(queue, id))),
    async clear(id) {
      await run('rosters', 'readwrite', (s) => s.delete(id));
      await run('queues', 'readwrite', (s) => s.delete(id));
    },
  };
}

/** CW1: a kept guest list is dropped this long after its event ended. */
export const KEEP_ROSTER_AFTER_END_MS = 24 * 3_600_000;

/** CW1: whether a kept roster's event ended long enough ago to forget it. */
export function rosterExpired(roster: Pick<Roster, 'event'>, now: Date): boolean {
  const end = new Date(roster.event.endsAt).getTime();
  return Number.isFinite(end) && now.getTime() >= end + KEEP_ROSTER_AFTER_END_MS;
}

/** CW1: the answers after which this device must forget an event's guest list (signed out, not staff, gone). */
export const FORGET_ROSTER_STATUSES = [401, 403, 404];

/** CW1: on sign-out (and company switch) every kept guest list and queue on this device goes. */
export async function forgetCheckInData(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): Promise<void> {
  if (!factory) return;
  await new Promise<void>((resolve) => {
    const req = factory.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

/** A code as part of a message key ("in_person" → "in-person"). */
export const keyOf = (code: string) => code.replaceAll('_', '-');
