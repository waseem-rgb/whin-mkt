import '../plan.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PlanDraftAi } from '@/components/plans/plan-draft-ai';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** M03-05: "Draft a plan with AI" (plan:edit + agents:use). */
export default async function DraftPlanPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('planning.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'plan:edit') || !can(session, 'agents:use') || !session.company) return <NoAccess session={session} />;
  type Defaults = { draft: { startsOn: string; endsOn: string } | null };
  const [brands, quarter, year] = await Promise.all([
    serverGet<{ items: { id: string; name: string }[] }>('/v1/brands'),
    serverGet<Defaults>('/v1/plans/defaults?periodType=quarter'),
    serverGet<Defaults>('/v1/plans/defaults?periodType=year'),
  ]);
  const scoped = session.brandIds;
  const usable = (brands?.items ?? []).filter((brand) => scoped === null || scoped.includes(brand.id));
  return <PlanDraftAi currency={session.company.currency} country={session.company.country} brands={usable} brandRequired={scoped !== null} periods={{ quarter: quarter?.draft ?? null, year: year?.draft ?? null }} grouping={session.company.numberFormat ?? 'international'} />;
}
