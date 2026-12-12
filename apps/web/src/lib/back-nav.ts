// The smart Back button (every app page except Home): it goes back to the page the person came from
// inside the platform; opened straight from a link or a new tab, it goes up to the nearest page above
// (a send's report → the send → Sends → Campaigns → Home). PAGE_ROUTES is the list of app pages;
// back-nav.test.ts keeps it the same as the folders under app/(app).

export const PAGE_ROUTES: readonly string[] = [
  '/', '/account/password', '/ads', '/ads-mock/[platform]/authorize', '/ads/connect/callback', '/ads/connect/pick/[id]', '/agents', /* M29 */ '/agents/team',
  '/analytics', '/analytics/attribution', '/analytics/dashboards', '/analytics/funnel', '/analytics/reports', '/analytics/reports/[id]', /* M28 */ '/analytics/measure',
  '/audience', '/audience/[id]', '/audience/duplicates', '/audience/matches', '/audience/accounts', '/audience/accounts/[id]', '/audience/import', '/audience/lists', '/audience/lists/[id]', '/audience/segments',
  '/audience/segments/[id]', '/audience/segments/new', '/budget', '/campaigns', '/campaigns/[id]', '/campaigns/[id]/edit',
  '/campaigns/broadcasts', '/campaigns/broadcasts/[id]', '/campaigns/broadcasts/new', '/campaigns/calendar', /* M20-06 */ '/campaigns/in-app', '/campaigns/new',
  '/campaigns/push', '/campaigns/push/[id]', '/campaigns/push/new', '/campaigns/sends', '/campaigns/sends/[id]', '/campaigns/sends/[id]/report',
  '/campaigns/sends/new', '/campaigns/sends/reports', '/content', '/content/assets/[id]', '/content/brand-kit', '/content/brand-kit/[brandId]',
  /* M23 */ '/content/studio', '/content/studio/pieces/[id]', '/content/studio/media/[id]',
  '/content/templates', '/content/templates/[id]', '/content/templates/[id]/builder', '/content/templates/builder', '/content/templates/draft',
  '/content/templates/new', '/events', '/events/[id]', /* M27 */ '/experiments', '/forms', '/forms/[id]', '/inbox', '/inbox/[id]', '/insights', '/insights/alerts', '/insights/briefing', '/insights/metrics', '/insights/reports', '/journeys', '/journeys/[id]',
  '/journeys/starters', '/leads', '/leads/[id]', '/leads/board', '/leads/find', '/leads/proofs', '/leads/prospects', '/leads/prospects/[id]',
  '/leads/quality', '/leads/roi', '/leads/sources', '/loyalty', '/messaging', '/messaging/[id]', '/pages', '/pages/[id]', '/pages/popups/[id]', /* M26 */ '/personalise',
  '/plan', '/plan/[id]', '/plan/draft', '/plan/new', /* M24 */ '/predictions', '/settings', '/settings/ad-leads', '/settings/ad-leads/[id]', '/settings/ai',
  '/settings/api-keys', '/settings/api-keys/reference', '/settings/assistants', '/settings/audit', '/settings/brand-voice', '/settings/brands', '/settings/channels', '/settings/channels/suppressions', '/settings/sending',
  '/settings/company', '/settings/connectors', '/settings/connectors/[provider]', '/settings/connectors/callback', '/settings/connectors/mock/[provider]/authorize', '/settings/contact-fields', '/settings/data-region', '/settings/data-sources', '/settings/country-packs', '/settings/integrations', '/settings/lead-pipeline', '/settings/marketplace',
  '/settings/lead-scoring', '/settings/lead-sites', '/settings/lead-sites/[id]', '/settings/privacy-notices', '/settings/privacy-requests',
  '/settings/privacy-requests/[id]', '/settings/roles', '/settings/users', '/settings/website-tracking', '/social', '/social-mock/[network]/authorize',
  '/social/connect/callback', '/social/inbox/[id]', '/social/posts/[id]', '/social/posts/new', '/surveys', '/surveys/[id]', '/website',
];

const PATTERNS = PAGE_ROUTES.map((route) => new RegExp('^' + route.replace(/\[[^\]/]+\]/g, '[^/]+') + '$'));
const isPage = (path: string) => PATTERNS.some((pattern) => pattern.test(path));

/** The nearest page above this one ("/" at the top). */
export function parentOf(pathname: string): string {
  const parts = pathname.split('?')[0]!.split('/').filter(Boolean);
  while (parts.length > 1) {
    parts.pop();
    const path = '/' + parts.join('/');
    if (isPage(path)) return path;
  }
  return '/';
}

/** The pages visited in this tab, newest last (kept short). A step back pops; a new page pushes. */
export function recordVisit(trail: readonly string[], path: string, max = 30): string[] {
  if (trail[trail.length - 1] === path) return [...trail];
  if (trail[trail.length - 2] === path) return trail.slice(0, -1);
  return [...trail, path].slice(-max);
}

/** Where Back goes: the page before this one in the trail, or else the page above. */
export function backTarget(trail: readonly string[], pathname: string): { href: string; fromTrail: boolean } {
  const previous = trail.length >= 2 && trail[trail.length - 1]?.split('?')[0] === pathname ? trail[trail.length - 2] : undefined;
  return previous ? { href: previous, fromTrail: true } : { href: parentOf(pathname), fromTrail: false };
}
