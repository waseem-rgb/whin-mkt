import './analytics.css';
import { ErrorState } from '@whinora/whin-ui';
import { CampaignRoiPage } from '@/components/analytics/campaign-roi';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { CampaignRoiReport } from '@/lib/analytics';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Analytics › Campaign ROI (M10-03): analytics:view reads and exports (Viewer: read-only, names masked in the CSV). */
export default async function AnalyticsRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('analytics.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const report = await serverGet<CampaignRoiReport>('/v1/analytics/roi');
  if (!report) return <ErrorState title={t('analytics.failed')} />;
  return <CampaignRoiPage first={report} grouping={session.company?.numberFormat ?? 'international'} />;
}
