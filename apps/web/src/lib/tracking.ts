// M11-01 / M11-02 / M11-03: what the website tracking, cookie banner and short link screens read
// from the API (/v1/tracking/*).
import type { Tone } from '@whinora/whin-ui';
import type { BannerTexts } from './site-script';

export type InstallStatus = 'no_key' | 'installed' | 'stale' | 'not_seen';
export const INSTALL_TONES: Record<InstallStatus, Tone> = { installed: 'success', stale: 'warning', not_seen: 'neutral', no_key: 'neutral' };

export type TrackedSite = {
  brand: { id: string; name: string };
  siteKey: string | null;
  snippet: string | null;
  allowedDomains: string[];
  pageDomains: string[];
  status: InstallStatus;
  lastSeenAt: string | null;
  lastSeenHost: string | null;
  check: { at: string; result: 'found' | 'not_found' | 'no_domain'; host: string | null } | null;
  views30: number;
  banner: { status: 'on' | 'off'; version: number; languages: BannerLanguage[] } | null;
  canEdit: boolean;
};

export type TrackingRules = { consentRequired: boolean; anonymousCount: boolean; retentionDays: number; consentProofDays: number; eventFields: string[] };
export type SitesAnswer = { items: TrackedSite[]; rules: TrackingRules; origin: string };

export const BANNER_LANGUAGES = ['en', 'ar', 'hi'] as const;
export type BannerLanguage = (typeof BANNER_LANGUAGES)[number];
export const BANNER_TEXT_KEYS = ['title', 'body', 'acceptAll', 'rejectAll', 'customise', 'save', 'necessary', 'necessaryText', 'analytics', 'analyticsText', 'marketing', 'marketingText', 'policyLink', 'settingsLink'] as const satisfies readonly (keyof BannerTexts)[];
/** The longest each banner text may be (as the API checks). */
export const BANNER_LIMITS: Record<keyof BannerTexts, number> = { title: 80, body: 600, acceptAll: 40, rejectAll: 40, customise: 40, save: 40, necessary: 40, necessaryText: 200, analytics: 40, analyticsText: 200, marketing: 40, marketingText: 200, policyLink: 60, settingsLink: 40 };

export type BannerColours = { primary: string; buttonText: string; background: string; text: string };
export type BannerView = {
  saved: boolean;
  status: 'on' | 'off';
  version: number;
  languages: BannerLanguage[];
  defaultLanguage: BannerLanguage;
  texts: Partial<Record<BannerLanguage, BannerTexts>>;
  policyUrl: string | null;
  position: 'bottom' | 'center';
  updatedAt: string | null;
};
export type BannerAnswer = {
  brand: { id: string; name: string };
  banner: BannerView;
  defaults: Record<BannerLanguage, BannerTexts>;
  colours: BannerColours;
  choices30: { acceptAll: number; rejectAll: number; custom: number; withdraw: number };
  canEdit: boolean;
};

export type SiteStats = {
  brand: { id: string; name: string };
  days: number;
  totals: { views: number; entries: number; consentedViews: number; sessions: number; newVisitors: number; visitors: number; events: number; bots: number; blocked: number; identified: number };
  series: { day: string; views: number; entries: number; consentedViews: number; sessions: number }[];
  topPages: { path: string; views: number }[];
  topSources: { source: string; views: number }[];
  topEvents: { name: string; count: number }[];
  recent: { kind: 'page_view' | 'event'; name: string | null; path: string; source: string | null; at: string }[];
};

export type UtmField = 'utm_source' | 'utm_medium' | 'utm_campaign' | 'utm_term' | 'utm_content';
export type UtmTags = Partial<Record<UtmField, string>>;
export type UtmRules = { sources: string[]; mediums: string[]; separator: '-' | '_' };
export type UtmRulesAnswer = UtmRules & { saved: boolean; canEdit: boolean };
export type UtmIssue = { field: UtmField; kind: 'missing' | 'uppercase' | 'spaces' | 'invalid' | 'not_allowed' | 'separator'; value?: string; suggestion?: string | null };
export type UtmCheck = { tags: UtmTags; issues: UtmIssue[]; similarCampaigns: string[]; rules: UtmRules };

export type LinkStatus = 'active' | 'archived' | 'expired';
export const LINK_TONES: Record<LinkStatus, Tone> = { active: 'success', expired: 'warning', archived: 'neutral' };

export type TrackedLink = {
  id: string;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  activity: { id: string; name: string } | null;
  code: string;
  shortUrl: string;
  name: string;
  destination: string;
  utm: UtmTags;
  targetUrl: string;
  domainCheck: 'brand' | 'other';
  status: LinkStatus;
  expiresAt: string | null;
  clicks: number;
  lastClickedAt: string | null;
  createdBy: string | null;
  createdAt: string;
};
export type LinkDetail = TrackedLink & { daily: { day: string; clicks: number }[]; qrSvg: string | null };
export type LinksAnswer = { items: TrackedLink[]; totalClicks: number; canEdit: boolean };

export type LinkActivity = { id: string; name: string; type: string; destination: string | null; utm: { source: string | null; medium: string | null; campaign: string | null; content: string | null } };
export type LinkOptions = {
  brands: { id: string; name: string }[];
  campaigns: { id: string; name: string; brandId: string | null; activities: LinkActivity[] }[];
  rules: UtmRules;
  origin: string;
  canEdit: boolean;
};

/** Typed words as the naming rules want them: lower case, accents off, words joined by the separator. */
export function normaliseUtm(value: string, separator: '-' | '_'): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, separator)
    .replace(new RegExp(`^\\${separator}+|\\${separator}+$`, 'g'), '');
}

/** The QR code as a picture address (the API makes the SVG; no outside service). */
export const svgPicture = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Catalogue keys use hyphens where API codes use underscores. */
export const codePart = (code: string) => code.replaceAll('_', '-');
