import '../pages/pages.css';
import '@/components/tracking/tracking.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { WebsiteHome, type WebsiteTab } from '@/components/tracking/website-home';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { LinkOptions, LinksAnswer, SitesAnswer, SiteStats, UtmRulesAnswer } from '@/lib/tracking';

export const dynamic = 'force-dynamic';

const TABS: readonly WebsiteTab[] = ['overview', 'pages', 'live', 'seo', 'links', 'rules'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Website & UTM (M11): analytics:view opens it. The overview needs content:view (the brands' site
 * scripts); the links and the UTM rules need campaigns:view. Agency users see only their brands.
 */
export default async function WebsiteRoute(props: { searchParams: Promise<{ tab?: string; campaign?: string; brand?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('tracking.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const campaignId = query.campaign && UUID.test(query.campaign) ? query.campaign : null;
  const [sites, links, options, rules] = await Promise.all([
    can(session, 'content:view') ? serverGet<SitesAnswer>('/v1/tracking/sites') : Promise.resolve(null),
    can(session, 'campaigns:view') ? serverGet<LinksAnswer>(`/v1/tracking/links${campaignId ? `?campaignId=${campaignId}` : ''}`) : Promise.resolve(null),
    can(session, 'campaigns:view') ? serverGet<LinkOptions>('/v1/tracking/links/options') : Promise.resolve(null),
    can(session, 'campaigns:view') ? serverGet<UtmRulesAnswer>('/v1/tracking/utm-rules') : Promise.resolve(null),
  ]);
  const first = sites?.items.find((item) => item.brand.id === query.brand) ?? sites?.items.find((item) => item.status === 'installed') ?? sites?.items[0];
  const stats = first ? await serverGet<SiteStats>(`/v1/tracking/sites/${first.brand.id}/stats?days=30`) : null;
  const tab = TABS.includes(query.tab as WebsiteTab) ? (query.tab as WebsiteTab) : campaignId ? 'links' : 'overview';
  return (
    <WebsiteHome
      key={tab}
      tab={tab}
      sites={sites}
      stats={stats}
      links={links}
      options={options}
      rules={rules}
      campaignId={campaignId}
      timeZone={session.company?.timeZone ?? 'UTC'}
      grouping={session.company?.numberFormat ?? 'international'}
    />
  );
}
