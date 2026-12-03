import '../../analytics.css';
import { ErrorState } from '@whinora/whin-ui';
import { notFound } from 'next/navigation';
import { WeeklyReportPage } from '@/components/analytics/weekly-reports';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { WeeklyReport } from '@/lib/analytics';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One Analyst weekly report (M10-05). Another company's report is "not found". */
export default async function WeeklyReportRoute(props: { params: Promise<{ id: string }> }) {
  const [{ t }, result, { id }] = await Promise.all([getI18n(), loadSession(), props.params]);
  if (result.status !== 'signed-in') return <ErrorState title={t('analytics.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view') || !can(session, 'budget:view') || session.brandIds !== null) return <NoAccess session={session} />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const report = await serverGet<WeeklyReport>(`/v1/analytics/weekly-reports/${id}`);
  if (!report) notFound();
  return <WeeklyReportPage report={report} canRelease={can(session, 'company:edit')} />;
}
