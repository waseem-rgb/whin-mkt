import '../analytics.css';
import { ErrorState } from '@whinora/whin-ui';
import { MeasureHome } from '@/components/attribution/measure-home';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Analytics › Measure (M28 Attribution 2): analytics:view; money tabs also need budget:view (the API checks each). */
export default async function MeasureRoute(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('analytics.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  return <MeasureHome initialTab={query.tab} canMoney={can(session, 'budget:view')} allBrands={session.brandIds === null} grouping={session.company?.numberFormat ?? 'international'} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
