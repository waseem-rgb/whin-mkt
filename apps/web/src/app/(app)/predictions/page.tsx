import './predictions.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PredictionsHome } from '@/components/predictions/predictions-home';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import type { PredictionsOverview } from '@/lib/predictions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** M24 Predictions (scores:view): lifetime value and the other in-house models with their accuracy. */
export default async function PredictionsPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('predict.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'scores:view')) return <NoAccess session={session} />;
  const overview = await serverGet<PredictionsOverview>('/v1/predictions');
  if (!overview) return <ErrorState title={t('predict.loadFailed')} />;
  return <PredictionsHome overview={overview} timeZone={session.company?.timeZone ?? 'UTC'} grouping={session.company?.numberFormat ?? 'international'} initialTab={query.tab} />;
}
