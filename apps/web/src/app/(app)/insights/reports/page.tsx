import '../insights.css';
import { ErrorState } from '@whinora/whin-ui';
import { ReportsPage } from '@/components/insights/reports';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { ReportList } from '@/lib/insights';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Ask your data › Reports (M25-05): everyone reads their own copies; company:edit manages schedules. */
export default async function ReportsRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('insights.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const list = await serverGet<ReportList>('/v1/insights/reports');
  if (!list) return <ErrorState title={t('insights.failed')} />;
  return <ReportsPage first={list} />;
}
