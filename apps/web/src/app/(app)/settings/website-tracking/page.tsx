import '../../pages/pages.css';
import '@/components/tracking/tracking.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { WebsiteTrackingSettings } from '@/components/tracking/website-tracking-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { BannerAnswer, SitesAnswer } from '@/lib/tracking';

export const dynamic = 'force-dynamic';

/** Settings › Website tracking (M11-01, M11-02): content:view reads; content:edit installs; notices:manage changes the banner. */
export default async function WebsiteTrackingPage(props: { searchParams: Promise<{ brand?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const sites = await serverGet<SitesAnswer>('/v1/tracking/sites');
  if (!sites) return <ErrorState title={t('settings.error.loadFailed')} />;
  const brandId = sites.items.find((item) => item.brand.id === query.brand)?.brand.id ?? sites.items[0]?.brand.id ?? null;
  const banner = brandId ? await serverGet<BannerAnswer>(`/v1/tracking/banners/${brandId}`) : null;
  return <WebsiteTrackingSettings initial={sites} banner={banner} brandId={brandId} timeZone={session.company?.timeZone ?? 'UTC'} grouping={session.company?.numberFormat ?? 'international'} />;
}
