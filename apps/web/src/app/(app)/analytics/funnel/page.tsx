import '../analytics.css';
import { ErrorState } from '@whinora/whin-ui';
import { FunnelPage } from '@/components/analytics/funnel';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { FunnelReport } from '@/lib/analytics';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Analytics › Funnel (M10-02): analytics:view reads and exports. */
export default async function FunnelRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('analytics.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const report = await serverGet<FunnelReport>('/v1/analytics/funnel');
  if (!report) return <ErrorState title={t('analytics.failed')} />;
  return <FunnelPage first={report} grouping={session.company?.numberFormat ?? 'international'} />;
}
