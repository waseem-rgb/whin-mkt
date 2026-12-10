// M18-01 (WD-230): businesses from Google Maps, only through the official Google Places API (New).
// No scraping. Without GOOGLE_MAPS_API_KEY the local practice finder answers with made-up
// businesses (fake numbers, .example websites) so the screens can be tested; real production
// without a key has the finder off. Nothing here touches the database.
import { createHash } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

export type PlaceProvider = 'google' | 'mock';

/** What a result shows. Read from Google each time it is shown; only `placeId` is ever stored. */
export type Place = {
  placeId: string;
  name: string;
  category: string | null;
  address: string | null;
  /** A short address (street and area, no country) for lists; the full one is on the prospect's page. */
  area: string | null;
  /** Google's business status: closed for good or for now (null: open or not said). */
  closed: 'temporarily' | 'permanently' | null;
  phone: string | null;
  /** What the number looks like (libphonenumber): only a mobile can get WhatsApp or SMS. */
  phoneType: PhoneType;
  website: string | null;
  rating: number | null;
  ratings: number | null;
  mapsUrl: string | null;
};

export type PlaceSearch = { text: string; regionCode: string; language: string; pageToken?: string | null };
export type PlaceSearchAnswer = { places: Place[]; nextPageToken: string | null };

export interface PlacesClient {
  readonly provider: PlaceProvider;
  search(input: PlaceSearch): Promise<PlaceSearchAnswer>;
  details(placeIds: string[], language: string): Promise<Map<string, Place>>;
}

export type PhoneType = 'mobile' | 'landline' | 'other' | 'invalid' | 'none';

/** Checks the number's shape for its country: a real Indian or UAE mobile, a landline, or wrong. */
export function phoneTypeOf(phone: string | null | undefined): PhoneType {
  if (!phone) return 'none';
  const parsed = parsePhoneNumberFromString(phone);
  if (!parsed || !parsed.isValid()) return 'invalid';
  const type = parsed.getType();
  if (type === 'MOBILE') return 'mobile';
  if (type === 'FIXED_LINE') return 'landline';
  // India: every 10-digit number starting 6–9 is a mobile (some ranges are listed as "either").
  if (type === 'FIXED_LINE_OR_MOBILE' && parsed.country === 'IN' && /^[6-9]\d{9}$/.test(parsed.nationalNumber)) return 'mobile';
  return 'other';
}

/** "Rachana Tulips, Ferguson College Rd, Shivajinagar, Pune, Maharashtra 411004, India" → "Shivajinagar, Pune". */
export function areaOf(address: string | null): string | null {
  if (!address) return null;
  const parts = address.split(/\s*,\s*|\s+-\s+/).map((part) => part.trim()).filter(Boolean);
  while (parts.length > 1 && /^(india|united arab emirates|uae)$/i.test(parts[parts.length - 1]!)) parts.pop();
  while (parts.length > 1 && /\d{5,6}$/.test(parts[parts.length - 1]!)) parts.pop();
  return parts.slice(-2).join(', ').slice(0, 120) || null;
}

export class PlacesError extends Error {
  constructor(readonly reason: 'not_found' | 'failed') {
    super(`places_${reason}`);
  }
}

const FIELDS = ['id', 'displayName', 'formattedAddress', 'businessStatus', 'internationalPhoneNumber', 'websiteUri', 'rating', 'userRatingCount', 'primaryTypeDisplayName', 'googleMapsUri'];
type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  businessStatus?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  primaryTypeDisplayName?: { text?: string };
  googleMapsUri?: string;
};

function fromGoogle(place: GooglePlace): Place | null {
  if (!place.id || !/^[A-Za-z0-9_-]{1,300}$/.test(place.id)) return null;
  const text = (value: string | undefined, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
  const url = (value: string | undefined) => (typeof value === 'string' && /^https?:\/\//i.test(value) ? value.slice(0, 500) : null);
  const address = text(place.formattedAddress, 300);
  const phone = text(place.internationalPhoneNumber, 40);
  return {
    placeId: place.id,
    name: text(place.displayName?.text, 200) ?? place.id,
    category: text(place.primaryTypeDisplayName?.text, 100),
    address,
    area: areaOf(address),
    closed: place.businessStatus === 'CLOSED_PERMANENTLY' ? 'permanently' : place.businessStatus === 'CLOSED_TEMPORARILY' ? 'temporarily' : null,
    phone,
    phoneType: phoneTypeOf(phone),
    website: url(place.websiteUri),
    rating: typeof place.rating === 'number' ? Math.round(place.rating * 10) / 10 : null,
    ratings: typeof place.userRatingCount === 'number' ? place.userRatingCount : null,
    mapsUrl: url(place.googleMapsUri),
  };
}

/** Google Places API (New): Text Search and Place Details with a field mask (only what is shown). */
export class GooglePlacesClient implements PlacesClient {
  readonly provider = 'google' as const;
  constructor(
    private readonly key: string,
    private readonly timeoutMs = 10_000,
  ) {}

  private async call(url: string, init: { method: 'GET' | 'POST'; body?: unknown; mask: string; language: string }): Promise<unknown> {
    const response = await fetch(url, {
      method: init.method,
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': this.key, 'X-Goog-FieldMask': init.mask, 'Accept-Language': init.language },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error',
    }).catch(() => {
      throw new PlacesError('failed');
    });
    if (response.status === 404) throw new PlacesError('not_found');
    if (!response.ok) throw new PlacesError('failed');
    return response.json().catch(() => {
      throw new PlacesError('failed');
    });
  }

  async search(input: PlaceSearch): Promise<PlaceSearchAnswer> {
    const body = { textQuery: input.text, regionCode: input.regionCode, languageCode: input.language, pageSize: 20, ...(input.pageToken ? { pageToken: input.pageToken } : {}) };
    const mask = [...FIELDS.map((field) => `places.${field}`), 'nextPageToken'].join(',');
    const answer = (await this.call('https://places.googleapis.com/v1/places:searchText', { method: 'POST', body, mask, language: input.language })) as { places?: GooglePlace[]; nextPageToken?: string };
    const places = (answer.places ?? []).map(fromGoogle).filter((place): place is Place => place !== null);
    return { places, nextPageToken: typeof answer.nextPageToken === 'string' ? answer.nextPageToken.slice(0, 1000) : null };
  }

  async details(placeIds: string[], language: string): Promise<Map<string, Place>> {
    const found = new Map<string, Place>();
    await Promise.all(
      placeIds.map(async (id) => {
        try {
          const answer = (await this.call(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`, { method: 'GET', mask: FIELDS.join(','), language })) as GooglePlace;
          const place = fromGoogle(answer);
          if (place) found.set(id, place);
        } catch {
          // A place Google no longer knows (or a failed read) is shown as "details not available".
        }
      }),
    );
    return found;
  }
}

const MOCK_NAMES = ['Sunrise', 'Lotus', 'Blue Door', 'Green Leaf', 'Golden Gate', 'Silver Oak', 'Saffron', 'Coral', 'Cedar', 'Monsoon', 'Harbour', 'Pearl', 'Maple', 'Orchid', 'Falcon', 'Indigo', 'Banyan', 'Amber', 'Jasmine', 'Riverside'];
const MOCK_SUFFIX = ['& Co.', 'Studio', 'Traders', 'Works', 'House', 'Hub', 'Partners', 'Centre'];

function words(text: string): { what: string; where: string } {
  const match = /^(.*?)\s+(?:in|near|at)\s+(.+)$/i.exec(text.trim());
  return match ? { what: match[1]!.trim(), where: match[2]!.trim() } : { what: text.trim(), where: '' };
}
const title = (text: string) => text.replace(/\s+/g, ' ').replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());

/** The local practice finder: the same answer every time for the same words, never a real business. */
export class MockPlacesClient implements PlacesClient {
  readonly provider = 'mock' as const;

  private placeFor(id: string): Place | null {
    // mock_<words, base64url>_<n>: the words travel in the ID, so a saved practice prospect reads back the same.
    const match = /^mock_([A-Za-z0-9_-]{4,260})_(\d{1,2})$/.exec(id);
    if (!match) return null;
    let raw: { w: string; a: string; r: string };
    try {
      raw = JSON.parse(Buffer.from(match[1]!.replace(/_/g, '/').replace(/-/g, '+'), 'base64').toString('utf8')) as { w: string; a: string; r: string };
    } catch {
      return null;
    }
    if (typeof raw?.w !== 'string' || typeof raw.a !== 'string' || typeof raw.r !== 'string') return null;
    const seed = parseInt(createHash('sha256').update(match[1]!).digest('hex').slice(0, 8), 16);
    const index = Number(match[2]);
    const kind = title(raw.w.replace(/s$/i, '')).slice(0, 40) || 'Business';
    const name = `${MOCK_NAMES[(seed + index * 7) % MOCK_NAMES.length]} ${kind} ${MOCK_SUFFIX[(seed + index) % MOCK_SUFFIX.length]}`;
    const where = title(raw.a).slice(0, 60) || (raw.r === 'AE' ? 'Dubai' : 'Pune');
    const local = String((seed + index * 7919) % 100000).padStart(5, '0');
    // Made-up numbers in clearly fake ranges, never a real business.
    const phone = raw.r === 'AE' ? `+971 50 000 ${local.slice(-4)}` : `+91 99999 ${local}`;
    const noWebsite = (seed + index) % 5 === 0;
    return {
      placeId: id,
      name,
      category: kind,
      address: `${(index % 40) + 1} Example Road, ${where}`,
      area: where,
      closed: index % 17 === 16 ? 'permanently' : null,
      phone,
      phoneType: phoneTypeOf(phone),
      website: noWebsite ? null : `https://${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.example`,
      rating: Math.round((3.2 + ((seed + index * 13) % 18) / 10) * 10) / 10,
      ratings: 5 + ((seed + index * 31) % 400),
      mapsUrl: null,
    };
  }

  async search(input: PlaceSearch): Promise<PlaceSearchAnswer> {
    const { what, where } = words(input.text);
    const key = Buffer.from(JSON.stringify({ w: what.slice(0, 20), a: where.slice(0, 25), r: input.regionCode })).toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
    const page = input.pageToken === `${key}:2` ? 2 : 1;
    const count = page === 1 ? 20 : 8;
    const start = page === 1 ? 0 : 20;
    const places = Array.from({ length: count }, (_, i) => this.placeFor(`mock_${key}_${start + i}`)).filter((place): place is Place => place !== null);
    return { places, nextPageToken: page === 1 ? `${key}:2` : null };
  }

  async details(placeIds: string[]): Promise<Map<string, Place>> {
    const found = new Map<string, Place>();
    for (const id of placeIds) {
      const place = this.placeFor(id);
      if (place) found.set(id, place);
    }
    return found;
  }
}

/** dailyCap null: no daily limit (BUSINESS_FINDER_DAILY_CAP=0; Google's own budget alert is the guard). */
export type FinderConfig = { mode: 'google' | 'mock' | 'off'; key: string | null; dailyCap: number | null };

/** GOOGLE_MAPS_API_KEY → Google; else the practice finder where mocks are allowed; else off. */
export function finderConfigFromEnv(env: NodeJS.ProcessEnv, mocksAllowed: boolean): FinderConfig {
  const key = env.GOOGLE_MAPS_API_KEY?.trim() || null;
  const cap = Number(env.BUSINESS_FINDER_DAILY_CAP ?? 100);
  const dailyCap = cap === 0 ? null : Number.isInteger(cap) && cap >= 1 && cap <= 100_000 ? cap : 100;
  return { mode: key ? 'google' : mocksAllowed ? 'mock' : 'off', key, dailyCap };
}
