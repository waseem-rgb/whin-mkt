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

// ------------------------------------------------------------ M11-04 page analytics

export type PageCounts = { views: number; visitors: number; visits: number; goals: number; forms: number; conversions: number; goalRate: number | null };
export type PagesReport = {
  brand: { id: string; name: string };
  from: string;
  to: string;
  timeZone: string;
  campaign: string | null;
  goalEvents: string[];
  goalEventsSaved: boolean;
  canEditGoals: boolean;
  totals: PageCounts & { entries: number; allViews: number | null };
  pages: (PageCounts & { path: string | null; entries: number })[];
  sources: (PageCounts & { source: string })[];
  campaigns: (PageCounts & { key: string | null; campaignId: string | null; name: string | null; utmCampaign: string | null; linkClicks: number })[];
  days: (PageCounts & { day: string })[];
};
export type GoalsAnswer = { brand: { id: string; name: string }; goalEvents: string[]; saved: boolean; defaults: string[]; seen: string[]; canEdit: boolean };
export type LiveAnswer = {
  brand: { id: string; name: string };
  at: string;
  minutes: number;
  activeNow: number;
  views: number;
  visitors: number;
  goals: number;
  forms: number;
  perMinute: number[];
  pages: { path: string; views: number; visitors: number }[];
  sources: { source: string; views: number }[];
  recent: { kind: 'page_view' | 'event'; name: string | null; path: string; source: string | null; goal: boolean; at: string }[];
};
/** Live: the screen asks again every 15 seconds while it is open. */
export const LIVE_REFRESH_MS = 15_000;

// ------------------------------------------------------------ M11-05 SEO checks

export type SeoSeverity = 'high' | 'medium' | 'low';
export const SEVERITY_TONES: Record<SeoSeverity, Tone> = { high: 'error', medium: 'warning', low: 'info' };
export type SeoIssue = { code: string; severity: SeoSeverity; params: Record<string, string | number> };
export type SeoPage = {
  id: string;
  source: 'hosted' | 'site';
  pageId: string | null;
  pageName: string | null;
  editable: boolean;
  url: string;
  statusCode: number;
  title: string | null;
  description: string | null;
  h1: string | null;
  h1Count: number;
  weightKb: number;
  loadSeconds: number;
  images: number;
  imagesWithoutAlt: number;
  links: number;
  brokenLinks: number;
  issues: SeoIssue[];
};
export type SeoAnswer = {
  brand: { id: string; name: string };
  hosts: string[];
  hostedPages: number;
  canCheck: boolean;
  canSuggest: boolean;
  check: { id: string; hosts: string[]; pages: number; high: number; medium: number; low: number; by: string | null; checkedAt: string } | null;
  pages: SeoPage[];
};
export type SeoSuggestion = {
  id: string;
  agentName: string;
  proposed: { title: string; description: string };
  confidence: string;
  reasons: { code: string }[];
  status: 'proposed' | 'accepted' | 'changed' | 'dismissed' | 'undone';
  finalValue: { title: string; description: string } | null;
  undoSecondsLeft: number;
};
