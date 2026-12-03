import '../analytics.css';
import { ErrorState } from '@whinora/whin-ui';
import { AttributionPage } from '@/components/analytics/attribution';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { AnalyticsSettings, AttributionReport } from '@/lib/analytics';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Analytics › Attribution (M10-04): analytics:view reads; company:edit changes the settings. */
export default async function AttributionRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('analytics.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const [report, settings] = await Promise.all([serverGet<AttributionReport>('/v1/analytics/attribution'), serverGet<AnalyticsSettings>('/v1/analytics/settings')]);
  if (!report || !settings) return <ErrorState title={t('analytics.failed')} />;
  return <AttributionPage first={report} settings={settings} grouping={session.company?.numberFormat ?? 'international'} />;
}
