import '../analytics.css';
import '../../insights/insights.css';
import { ErrorState } from '@whinora/whin-ui';
import { DashboardsPage } from '@/components/analytics/dashboards';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { DashboardList, HomeFigures } from '@/lib/analytics';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Analytics › Dashboards (M10-01): analytics:view reads; campaigns:edit saves (Viewer read-only). */
export default async function DashboardsRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('analytics.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const [list, figures] = await Promise.all([serverGet<DashboardList>('/v1/analytics/dashboards'), serverGet<HomeFigures>('/v1/analytics/home')]);
  if (!list || !figures) return <ErrorState title={t('analytics.failed')} />;
  return <DashboardsPage first={list} figures={figures} grouping={session.company?.numberFormat ?? 'international'} />;
}
