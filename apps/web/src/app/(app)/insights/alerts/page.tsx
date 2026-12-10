import '../insights.css';
import { ErrorState } from '@whinora/whin-ui';
import { AlertsPage } from '@/components/insights/alerts';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { AnomalyList } from '@/lib/insights';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Ask your data › Alerts (M25-07): unusual figures; company:edit changes the settings. */
export default async function AlertsRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('insights.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const list = await serverGet<AnomalyList>('/v1/insights/anomalies');
  if (!list) return <ErrorState title={t('insights.failed')} />;
  return <AlertsPage first={list} />;
}
