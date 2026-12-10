import '../insights.css';
import { ErrorState } from '@whinora/whin-ui';
import { MetricsPage } from '@/components/insights/metrics';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { MetricCatalogue } from '@/lib/insights';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Ask your data › Metrics (M25-02): analytics:view reads; company:edit adds company words. */
export default async function MetricsRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('insights.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const catalogue = await serverGet<MetricCatalogue>('/v1/insights/metrics');
  if (!catalogue) return <ErrorState title={t('insights.failed')} />;
  return <MetricsPage first={catalogue} />;
}
