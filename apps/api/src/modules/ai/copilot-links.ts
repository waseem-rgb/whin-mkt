// M02-02: the in-app links the copilot may offer as buttons. The model names a page and its
// values; the link is built here (never taken from the model as text), only for pages the person
// may open, and only to an existing screen with values prefilled: any change is then made by the
// person on that screen, never by the copilot.
import type { Permission } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';

export const LINK_PAGES = ['home', 'contacts', 'contact', 'segments', 'segment', 'newSegment', 'countryPackCheck', 'inbox', 'aiSettings'] as const;
export type LinkPage = (typeof LINK_PAGES)[number];

export type AppLink = { page: LinkPage; href: string };

const PERMISSION: Record<LinkPage, Permission | null> = {
  home: null,
  contacts: 'contacts:view',
  contact: 'contacts:view',
  segments: 'segments:view',
  segment: 'segments:view',
  newSegment: 'segments:edit',
  countryPackCheck: 'country-packs:check',
  inbox: null,
  aiSettings: null,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNELS = ['email', 'sms', 'whatsapp', 'push'];

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Rules travel in the address as base64url JSON (the builder checks them like any rules). */
export function encodeRules(rules: unknown): string | null {
  if (typeof rules !== 'object' || rules === null || Array.isArray(rules)) return null;
  const json = JSON.stringify(rules);
  return json.length > 3000 ? null : Buffer.from(json, 'utf8').toString('base64url');
}

/** The link for one page and its values, or null when the person may not open it or a value is wrong. */
export function appLink(company: CompanyContext, input: Record<string, unknown>): AppLink | null {
  const page = input.page as LinkPage;
  if (!(LINK_PAGES as readonly string[]).includes(page)) return null;
  const permission = PERMISSION[page];
  if (permission && !company.permissions.includes(permission)) return null;
  const query = new URLSearchParams();
  switch (page) {
    case 'home':
      return { page, href: '/' };
    case 'inbox':
      return { page, href: '/inbox' };
    case 'aiSettings':
      return { page, href: '/settings/ai' };
    case 'segments':
      return { page, href: '/audience/segments' };
    case 'contacts': {
      const q = text(input.query, 100);
      if (q) query.set('q', q);
      const tag = text(input.tag, 40).toLowerCase();
      if (tag) query.set('tag', tag);
      const rest = query.toString();
      return { page, href: rest ? `/audience?${rest}` : '/audience' };
    }
    case 'contact':
    case 'segment':
      if (typeof input.id !== 'string' || !UUID.test(input.id)) return null;
      return { page, href: page === 'contact' ? `/audience/${input.id}` : `/audience/segments/${input.id}` };
    case 'newSegment': {
      const rules = input.rules === undefined ? null : encodeRules(input.rules);
      if (input.rules !== undefined && !rules) return null;
      if (rules) query.set('rules', rules);
      const name = text(input.name, 120);
      if (name) query.set('name', name);
      // M01-07: "Make a segment of…": the builder opens with the description filled in.
      const describe = text(input.describe, 500);
      if (describe) query.set('describe', describe);
      const rest = query.toString();
      return { page, href: rest ? `/audience/segments/new?${rest}` : '/audience/segments/new' };
    }
    case 'countryPackCheck': {
      const pack = text(input.pack, 2).toUpperCase();
      if (/^[A-Z]{2}$/.test(pack)) query.set('pack', pack);
      const channel = text(input.channel, 20).toLowerCase();
      if (CHANNELS.includes(channel)) query.set('channel', channel);
      const category = text(input.category, 20).toLowerCase();
      if (/^[a-z_]{3,30}$/.test(category)) query.set('category', category);
      const message = text(input.text, 1000);
      if (message) query.set('text', message);
      const rest = query.toString();
      return { page, href: `/settings/country-packs${rest ? `?${rest}` : ''}#check` };
    }
    default:
      return null;
  }
}
