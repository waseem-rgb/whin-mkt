import '../analytics.css';
import { ErrorState } from '@whinora/whin-ui';
import { WeeklyReportsPage } from '@/components/analytics/weekly-reports';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { ReportsOverview } from '@/lib/analytics';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Analytics › Weekly report (M10-05): every brand and money, so analytics:view and budget:view, not Agency. */
export default async function WeeklyReportsRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('analytics.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view') || !can(session, 'budget:view') || session.brandIds !== null) return <NoAccess session={session} />;
  const overview = await serverGet<ReportsOverview>('/v1/analytics/weekly-reports');
  if (!overview) return <ErrorState title={t('analytics.failed')} />;
  return <WeeklyReportsPage first={overview} />;
}
