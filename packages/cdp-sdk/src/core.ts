// WHIN-MKT CDP SDK core (M21-02). One file, no imports: the same code runs in the browser (served
// by the web app as /sdk/whin-cdp.js), in Node 18+ (servers) and under the React Native wrapper.
//
// - track / identify / page / screen / reset / consent / flush / shutdown;
// - a queue that sends in batches (up to 100 events, or every 2 s), retries network errors, 429 and
//   5xx with back-off, keeps at most 1,000 events and never drops one silently (onError);
// - consent by default: until consent({ analytics: true }) nothing identifying is sent (each event
//   gets a one-off id, so the company still sees counts) and nothing is stored; marketing consent
//   is needed before a user id or traits are sent; the browser's Global Privacy Control stops all
//   sending (WD-248, WD-250).

export const SDK_VERSION = '1.0.0';
export const LIMITS = { batchEvents: 100, bodyBytes: 500 * 1024, eventBytes: 32 * 1024, maxQueue: 1000 } as const;

export type Platform = 'server' | 'javascript' | 'ios' | 'android' | 'flutter' | 'react_native';
export type Consent = { analytics: boolean; marketing: boolean };
export type Properties = Record<string, unknown>;
export type Traits = { email?: string; phone?: string; firstName?: string; lastName?: string; name?: string; company?: string; city?: string };

/** Where the SDK keeps the anonymous id, user id and consent (localStorage, AsyncStorage, a file…). */
export interface KeyValueStorage {
  get(key: string): string | null | Promise<string | null>;
  set(key: string, value: string): void | Promise<void>;
  remove(key: string): void | Promise<void>;
}

export type TransportRequest = { url: string; body: string; headers: Record<string, string> };
/** M20-06: `body` is read for the calls that answer with data (in-app messages; M26-04 personalise). */
export type TransportResponse = { status: number; body?: string };
export type Transport = (request: TransportRequest) => Promise<TransportResponse>;
/** M20-06: one in-app message for the person (text already in their language). */
export type InAppMessage = { deliveryId: string; placement: 'banner' | 'modal'; language: 'en' | 'ar' | 'hi'; dir: 'ltr' | 'rtl'; title: string; text: string; button: string | null; buttonUrl: string | null; imageUrl: string | null };

/** M26-04: what to show on a page for this person (texts already in their language). */
export type PersonalisedText = { placementId: string; language: 'en' | 'ar' | 'hi'; dir: 'ltr' | 'rtl'; title: string; text: string; button: string | null; url: string | null; imageUrl: string | null };
export type Personalisation = { banners: PersonalisedText[]; products: string[]; popup: PersonalisedText | null; decisionIds: string[] };

export type SdkError =
  | { type: 'dropped'; reason: 'queue_full' | 'too_large' | 'rejected' | 'retries_exhausted' | 'privacy_signal'; count: number; status?: number }
  | { type: 'network'; message: string; attempt: number };

export type ClientOptions = {
  writeKey: string;
  /** The batch address, e.g. https://mkt.example.com/api/v1/public/cdp/batch */
  endpoint: string;
  platform?: Platform;
  /** Send the key as "Authorization: Bearer" (servers) instead of in the body (browsers: no preflight). */
  keyInHeader?: boolean;
  flushAt?: number;
  flushIntervalMs?: number;
  maxQueue?: number;
  maxRetries?: number;
  storage?: KeyValueStorage;
  transport?: Transport;
  onError?: (error: SdkError) => void;
  /** True when the browser or device asks not to be tracked (Global Privacy Control). */
  privacySignal?: () => boolean;
  /** The page path for page() calls in a browser. */
  currentPath?: () => string | undefined;
  app?: { name?: string; version?: string };
  deviceId?: string;
  /** Test seams. */
  now?: () => Date;
  randomId?: () => string;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

type QueuedEvent = Record<string, unknown> & { messageId: string };

/**
 * Per call (mostly servers, which speak about many people): whose event it is and the consent the
 * person gave. A server call without consent sends no flags: WHIN-MKT then uses the person's own
 * consent records (WD-248).
 */
export type CallOptions = { userId?: string; anonymousId?: string; consent?: Partial<Consent>; timestamp?: Date };

const KEYS = { anonymousId: 'whin_cdp_anonymous_id', userId: 'whin_cdp_user_id', consent: 'whin_cdp_consent' } as const;

function defaultRandomId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi?.getRandomValues) cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < 16; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const defaultTransport: Transport = async (request) => {
  const response = await fetch(request.url, { method: 'POST', body: request.body, headers: request.headers, keepalive: request.body.length < 60_000 });
  return { status: response.status, body: request.url.endsWith('/in-app') || request.url.endsWith('/personalise') ? await response.text() : undefined };
};

/** A memory store (nothing kept between runs). */
export function memoryStorage(): KeyValueStorage {
  const values = new Map<string, string>();
  return { get: (key) => values.get(key) ?? null, set: (key, value) => void values.set(key, value), remove: (key) => void values.delete(key) };
}

/** The browser's localStorage, used only after analytics consent (falls back to memory). */
export function browserStorage(): KeyValueStorage {
  try {
    const store = (globalThis as { localStorage?: Storage }).localStorage;
    if (!store) return memoryStorage();
    return { get: (key) => store.getItem(key), set: (key, value) => store.setItem(key, value), remove: (key) => store.removeItem(key) };
  } catch {
    return memoryStorage();
  }
}

const byteLength = (text: string) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length * 3);

export class CdpClient {
  private readonly options: Required<Pick<ClientOptions, 'flushAt' | 'flushIntervalMs' | 'maxQueue' | 'maxRetries'>> & ClientOptions;
  private queue: QueuedEvent[] = [];
  private timer: unknown = null;
  private sending: Promise<void> | null = null;
  private attempt = 0;
  private retryAt = 0;
  private consentState: Consent = { analytics: false, marketing: false };
  private anonymousId: string | null = null;
  private userId: string | null = null;
  private readonly ready: Promise<void>;
  private closed = false;

  constructor(options: ClientOptions) {
    if (!options.writeKey || !options.endpoint) throw new Error('whin-cdp: writeKey and endpoint are required');
    this.options = {
      flushAt: Math.min(Math.max(options.flushAt ?? 20, 1), LIMITS.batchEvents),
      flushIntervalMs: options.flushIntervalMs ?? 2000,
      maxQueue: Math.min(options.maxQueue ?? LIMITS.maxQueue, LIMITS.maxQueue),
      maxRetries: options.maxRetries ?? 5,
      ...options,
    };
    // One store for the client's life (a fresh memory store per read would forget everything).
    this.store = options.storage ?? memoryStorage();
    this.ready = this.restore();
  }

  private readonly store: KeyValueStorage;

  private get storage(): KeyValueStorage {
    return this.store;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private id(): string {
    return (this.options.randomId ?? defaultRandomId)();
  }

  /** Consent and ids from storage (only ever written after analytics consent). */
  private async restore(): Promise<void> {
    try {
      const saved = await this.storage.get(KEYS.consent);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Consent>;
        this.consentState = { analytics: parsed.analytics === true, marketing: parsed.analytics === true && parsed.marketing === true };
      }
      if (this.consentState.analytics) this.anonymousId = await this.storage.get(KEYS.anonymousId);
      if (this.consentState.marketing) this.userId = await this.storage.get(KEYS.userId);
    } catch {
      // A broken store: start fresh, keep nothing.
    }
  }

  /** The person's choice. Analytics: an anonymous id is made and kept. Marketing: user ids may be sent. */
  async consent(choice: Partial<Consent>): Promise<void> {
    await this.ready;
    const analytics = choice.analytics ?? this.consentState.analytics;
    const marketing = analytics && (choice.marketing ?? this.consentState.marketing);
    this.consentState = { analytics, marketing };
    if (!analytics) {
      // Withdrawn: forget the ids and the waiting events that carry them.
      this.anonymousId = null;
      this.userId = null;
      this.queue = this.queue.filter((event) => !event.anonymousId || String(event.anonymousId).startsWith('once-'));
      await this.storage.remove(KEYS.anonymousId);
      await this.storage.remove(KEYS.userId);
      await this.storage.remove(KEYS.consent);
      return;
    }
    if (!this.anonymousId) this.anonymousId = (await this.storage.get(KEYS.anonymousId)) ?? `a-${this.id()}`;
    await this.storage.set(KEYS.anonymousId, this.anonymousId);
    await this.storage.set(KEYS.consent, JSON.stringify(this.consentState));
    if (!marketing) {
      this.userId = null;
      await this.storage.remove(KEYS.userId);
    }
  }

  getConsent(): Consent {
    return { ...this.consentState };
  }

  private get isServer(): boolean {
    return this.options.platform === 'server';
  }

  async identify(userId?: string | null, traits: Traits = {}, call: CallOptions = {}): Promise<void> {
    await this.ready;
    if (this.isServer) return this.enqueue({ type: 'identify', traits }, { ...call, userId: userId ?? call.userId });
    if (userId && this.consentState.marketing) {
      this.userId = String(userId);
      await this.storage.set(KEYS.userId, this.userId);
    }
    // Traits name the person: only with marketing consent.
    await this.enqueue({ type: 'identify', ...(this.consentState.marketing ? { traits } : {}) }, call);
  }

  track(event: string, properties: Properties = {}, call: CallOptions = {}): Promise<void> {
    return this.enqueue({ type: 'track', event, properties }, call);
  }

  page(name?: string | null, properties: Properties = {}, call: CallOptions = {}): Promise<void> {
    const path = properties.path ?? this.options.currentPath?.();
    return this.enqueue({ type: 'page', ...(name ? { name } : {}), properties: { ...properties, ...(path ? { path } : {}) } }, call);
  }

  screen(name: string, properties: Properties = {}, call: CallOptions = {}): Promise<void> {
    return this.enqueue({ type: 'screen', name, properties }, call);
  }

  /** Signed out: forget the user id and start a new anonymous id (consent stays). */
  async reset(): Promise<void> {
    await this.ready;
    this.userId = null;
    await this.storage.remove(KEYS.userId);
    if (this.consentState.analytics) {
      this.anonymousId = `a-${this.id()}`;
      await this.storage.set(KEYS.anonymousId, this.anonymousId);
    }
  }

  /** How many events wait to be sent. */
  get pending(): number {
    return this.queue.length;
  }

  private report(error: SdkError): void {
    try {
      this.options.onError?.(error);
    } catch {
      // The app's handler must never break the SDK.
    }
  }

  private async enqueue(call: Record<string, unknown>, options: CallOptions = {}): Promise<void> {
    await this.ready;
    if (this.closed) return;
    if (this.options.privacySignal?.()) {
      this.report({ type: 'dropped', reason: 'privacy_signal', count: 1 });
      return;
    }
    const given = options.consent
      ? { analytics: options.consent.analytics === true, marketing: options.consent.analytics === true && options.consent.marketing === true }
      : this.isServer
        ? null
        : this.consentState;
    const userId = options.userId ?? (given?.marketing && this.userId ? this.userId : undefined);
    // Without analytics consent: a one-off id (counted only, nobody recognised).
    const anonymousId = options.anonymousId ?? (given?.analytics && this.anonymousId ? this.anonymousId : userId && this.isServer ? undefined : `once-${this.id()}`);
    const event: QueuedEvent = {
      ...call,
      messageId: this.id(),
      timestamp: (options.timestamp ?? this.now()).toISOString(),
      ...(anonymousId ? { anonymousId } : {}),
      ...(userId ? { userId } : {}),
      context: {
        ...(given ? { consent: given } : {}),
        library: { name: 'whin-cdp', version: SDK_VERSION },
        ...(this.options.app ? { app: this.options.app } : {}),
        ...(given?.analytics && this.options.deviceId ? { device: { id: this.options.deviceId } } : {}),
      },
    };
    if (byteLength(JSON.stringify(event)) > LIMITS.eventBytes) {
      this.report({ type: 'dropped', reason: 'too_large', count: 1 });
      return;
    }
    this.queue.push(event);
    if (this.queue.length > this.options.maxQueue) {
      const dropped = this.queue.length - this.options.maxQueue;
      this.queue.splice(0, dropped);
      this.report({ type: 'dropped', reason: 'queue_full', count: dropped });
    }
    if (this.queue.length >= this.options.flushAt) void this.flush();
    else this.schedule(this.options.flushIntervalMs);
  }

  private schedule(ms: number): void {
    if (this.timer !== null || this.closed) return;
    const set = this.options.setTimer ?? ((run: () => void, delay: number) => {
      const handle = setTimeout(run, delay);
      (handle as { unref?: () => void }).unref?.();
      return handle;
    });
    this.timer = set(() => {
      this.timer = null;
      void this.flush();
    }, ms);
  }

  /** Sends everything waiting (in batches); resolves when the queue is empty or a retry is due later. */
  async flush(): Promise<void> {
    await this.ready;
    if (this.sending) return this.sending;
    this.sending = this.sendAll().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private nextBatch(): QueuedEvent[] {
    const batch: QueuedEvent[] = [];
    let size = 40 + this.options.writeKey.length;
    for (const event of this.queue) {
      const bytes = byteLength(JSON.stringify(event)) + 1;
      if (batch.length >= LIMITS.batchEvents || size + bytes > LIMITS.bodyBytes) break;
      batch.push(event);
      size += bytes;
    }
    return batch;
  }

  private async sendAll(): Promise<void> {
    while (this.queue.length) {
      const wait = this.retryAt - this.now().getTime();
      if (wait > 0) {
        this.schedule(wait);
        return;
      }
      const batch = this.nextBatch();
      const keyInHeader = this.options.keyInHeader ?? (this.options.platform === 'server');
      const body = JSON.stringify(keyInHeader ? { batch } : { writeKey: this.options.writeKey, batch });
      const headers: Record<string, string> = keyInHeader
        ? { 'Content-Type': 'application/json', Authorization: `Bearer ${this.options.writeKey}` }
        : // text/plain: a "simple" request, so browsers send it without a CORS preflight.
          { 'Content-Type': 'text/plain;charset=UTF-8' };
      let status: number | null = null;
      try {
        status = (await (this.options.transport ?? defaultTransport)({ url: this.options.endpoint, body, headers })).status;
      } catch (error) {
        this.report({ type: 'network', message: (error as Error)?.message ?? String(error), attempt: this.attempt + 1 });
      }
      if (status !== null && status >= 200 && status < 300) {
        this.queue.splice(0, batch.length);
        this.attempt = 0;
        this.retryAt = 0;
        continue;
      }
      if (status !== null && status !== 429 && status < 500) {
        // Refused for good (bad key, not allowed, invalid): retrying would not help.
        this.queue.splice(0, batch.length);
        this.report({ type: 'dropped', reason: 'rejected', count: batch.length, status });
        continue;
      }
      this.attempt += 1;
      if (this.attempt > this.options.maxRetries) {
        this.queue.splice(0, batch.length);
        this.report({ type: 'dropped', reason: 'retries_exhausted', count: batch.length, ...(status !== null ? { status } : {}) });
        this.attempt = 0;
        this.retryAt = 0;
        continue;
      }
      // 1 s, 2 s, 4 s … at most a minute.
      this.retryAt = this.now().getTime() + Math.min(1000 * 2 ** (this.attempt - 1), 60_000);
    }
  }

  /** M20-04: the address of another public SDK call beside the batch address (…/push-token). */
  private callUrl(name: string): string {
    return this.options.endpoint.replace(/\/(batch|events)\/?$/, '') + `/${name}`;
  }

  private async call(name: string, payload: Record<string, unknown>): Promise<number | null> {
    return (await this.request(name, payload))?.status ?? null;
  }

  private async request(name: string, payload: Record<string, unknown>): Promise<TransportResponse | null> {
    const keyInHeader = this.options.keyInHeader ?? this.isServer;
    const body = JSON.stringify(keyInHeader ? payload : { writeKey: this.options.writeKey, ...payload });
    const headers: Record<string, string> = keyInHeader ? { 'Content-Type': 'application/json', Authorization: `Bearer ${this.options.writeKey}` } : { 'Content-Type': 'text/plain;charset=UTF-8' };
    try {
      return await (this.options.transport ?? defaultTransport)({ url: this.callUrl(name), body, headers });
    } catch (error) {
      this.report({ type: 'network', message: (error as Error)?.message ?? String(error), attempt: 1 });
      return null;
    }
  }

  /**
   * M20-06: the identified person's in-app messages to show now (banner or modal; `dir` is "rtl"
   * for Arabic). Each is given once; report what happened with inAppEvent. A browser asks only
   * after analytics consent (its visitor id is how WHIN-MKT knows the person); a server passes the
   * user id.
   */
  async inAppMessages(options: { language?: 'en' | 'ar' | 'hi'; userId?: string } = {}): Promise<InAppMessage[]> {
    await this.ready;
    if (this.options.privacySignal?.()) return [];
    if (!this.isServer && !this.consentState.analytics) return [];
    const userId = this.isServer ? (options.userId ?? null) : this.userId;
    const answer = await this.request('in-app', {
      ...(userId ? { userId } : {}),
      ...(this.anonymousId ? { anonymousId: this.anonymousId } : {}),
      ...(this.options.deviceId ? { deviceId: this.options.deviceId } : {}),
      ...(options.language ? { language: options.language } : {}),
    });
    if (!answer || answer.status < 200 || answer.status >= 300 || !answer.body) return [];
    try {
      const parsed = JSON.parse(answer.body) as { messages?: InAppMessage[] };
      return Array.isArray(parsed.messages) ? parsed.messages : [];
    } catch {
      return [];
    }
  }

  /**
   * M26-04: what to show on this page for this person: the banners' content (each in the person's
   * language, `dir` "rtl" for Arabic), the page's products re-ordered for them (pass the product names
   * in the site's order; the same order comes back for the control group or without consent) and at
   * most one pop-up (it passed WHIN-MKT's compliance checks). A browser asks only after analytics
   * consent; a server passes the user id. Any failure gives the site's own order and nothing else.
   */
  async personalise(page: string, options: { products?: string[]; language?: 'en' | 'ar' | 'hi'; userId?: string } = {}): Promise<Personalisation> {
    const fallback: Personalisation = { banners: [], products: options.products ?? [], popup: null, decisionIds: [] };
    await this.ready;
    if (this.options.privacySignal?.()) return fallback;
    if (!this.isServer && !this.consentState.analytics) return fallback;
    const userId = this.isServer ? (options.userId ?? null) : this.userId;
    const answer = await this.request('personalise', {
      page,
      ...(options.products ? { products: options.products } : {}),
      ...(userId ? { userId } : {}),
      ...(this.anonymousId ? { anonymousId: this.anonymousId } : {}),
      ...(this.options.deviceId ? { deviceId: this.options.deviceId } : {}),
      ...(options.language ? { language: options.language } : {}),
    });
    if (!answer || answer.status < 200 || answer.status >= 300 || !answer.body) return fallback;
    try {
      const parsed = JSON.parse(answer.body) as Partial<Personalisation>;
      return {
        banners: Array.isArray(parsed.banners) ? parsed.banners : [],
        products: Array.isArray(parsed.products) ? parsed.products : fallback.products,
        popup: parsed.popup ?? null,
        decisionIds: Array.isArray(parsed.decisionIds) ? parsed.decisionIds : [],
      };
    } catch {
      return fallback;
    }
  }

  /** M20-06: an in-app message was shown, clicked or dismissed (each counted once). */
  async inAppEvent(deliveryId: string, event: 'shown' | 'clicked' | 'dismissed'): Promise<boolean> {
    await this.ready;
    if (!deliveryId || !['shown', 'clicked', 'dismissed'].includes(event)) return false;
    const status = await this.call('in-app-event', { deliveryId, event });
    return status !== null && status >= 200 && status < 300;
  }

  /**
   * M20-04: the app's push token (FCM on Android, APNs on iOS), sent after the person allowed
   * notifications. WHIN-MKT keeps it only for a person it already knows, with push consent.
   * Nothing is sent without marketing consent in an app (a server passes the user id).
   */
  async registerPushToken(token: string, platform: 'android' | 'ios', options: { language?: 'en' | 'ar' | 'hi'; userId?: string } = {}): Promise<boolean> {
    await this.ready;
    if (!token || (platform !== 'android' && platform !== 'ios')) return false;
    if (this.options.privacySignal?.()) return false;
    const userId = this.isServer ? (options.userId ?? null) : this.consentState.marketing ? this.userId : null;
    if (!this.isServer && !this.consentState.marketing) return false;
    const status = await this.call('push-token', {
      token,
      platform,
      consent: { push: true },
      ...(userId ? { userId } : {}),
      ...(this.anonymousId ? { anonymousId: this.anonymousId } : {}),
      ...(this.options.deviceId ? { deviceId: this.options.deviceId } : {}),
      ...(options.language ? { language: options.language } : {}),
    });
    return status !== null && status >= 200 && status < 300;
  }

  /** M20-04: the app was opened from a push (the push's whin_delivery value). */
  async pushOpened(deliveryId: string): Promise<boolean> {
    await this.ready;
    if (!deliveryId) return false;
    const status = await this.call('push-opened', { deliveryId });
    return status !== null && status >= 200 && status < 300;
  }

  /** Sends what is waiting and stops (a server before it exits). */
  async shutdown(): Promise<void> {
    this.retryAt = 0;
    await this.flush();
    this.closed = true;
    if (this.timer !== null) (this.options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }
}

/** A client for a web page: localStorage after consent, the page path, Global Privacy Control. */
export function createBrowserClient(options: Omit<ClientOptions, 'platform'>): CdpClient {
  const nav = (globalThis as { navigator?: { globalPrivacyControl?: boolean } }).navigator;
  const location = (globalThis as { location?: { pathname?: string } }).location;
  return new CdpClient({
    storage: browserStorage(),
    privacySignal: () => nav?.globalPrivacyControl === true,
    currentPath: () => location?.pathname,
    ...options,
    platform: 'javascript',
  });
}

/** A client for a server (Node 18+): the key in the header; no storage. */
export function createServerClient(options: Omit<ClientOptions, 'platform'>): CdpClient {
  return new CdpClient({ keyInHeader: true, ...options, platform: 'server' });
}

export function createClient(options: ClientOptions): CdpClient {
  return new CdpClient(options);
}
