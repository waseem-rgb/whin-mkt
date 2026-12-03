import '../leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { LeadRoiPage } from '@/components/leads/lead-roi';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { RoiReport, SourceCost } from '@/lib/site-leads';

export const dynamic = 'force-dynamic';

/** Leads › Cost per lead & ROI (M08-10): analytics:view reads and exports; budget:edit types costs. */
export default async function LeadRoiRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('roi.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const [report, costs] = await Promise.all([serverGet<RoiReport>('/v1/lead-roi'), serverGet<{ items: SourceCost[] }>('/v1/lead-roi/costs')]);
  if (!report) return <ErrorState title={t('roi.failed')} />;
  return <LeadRoiPage first={report} costs={costs?.items ?? []} grouping={session.company?.numberFormat ?? 'international'} />;
}
