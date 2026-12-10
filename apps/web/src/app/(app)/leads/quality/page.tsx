import '../leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { type QualityOverview, QualityReviewPage } from '@/components/leads/quality-review';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Leads › Lead quality (M18-07, WD-234): campaigns:view reads (masked without contacts:view); contacts:edit decides. */
export default async function QualityRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('qualityReview.failed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const data = await serverGet<QualityOverview>('/v1/lead-quality');
  if (!data) return <ErrorState title={t('qualityReview.failed')} />;
  return <QualityReviewPage initial={data} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
