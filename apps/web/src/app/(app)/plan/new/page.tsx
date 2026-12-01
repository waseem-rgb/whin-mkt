import '../plan.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PlanCreate, type PlanDefaults } from '@/components/plans/plan-create';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Guided create (M03-01): Period → Goals → Budget → Review. */
export default async function NewPlanPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('planning.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'plan:edit')) return <NoAccess session={session} />;
  const [year, quarter, brands] = await Promise.all([
    serverGet<PlanDefaults>('/v1/plans/defaults?periodType=year'),
    serverGet<PlanDefaults>('/v1/plans/defaults?periodType=quarter'),
    serverGet<{ items: { id: string; name: string }[] }>('/v1/brands'),
  ]);
  if (!year || !quarter) return <ErrorState title={t('planning.loadFailed')} />;
  const scoped = session.brandIds;
  const usable = (brands?.items ?? []).filter((brand) => scoped === null || scoped.includes(brand.id));
  return <PlanCreate defaults={{ year, quarter }} brands={usable} brandRequired={scoped !== null} grouping={session.company?.numberFormat ?? 'international'} />;
}
