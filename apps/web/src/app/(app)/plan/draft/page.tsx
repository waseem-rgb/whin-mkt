import '../plan.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PlanDraftAi } from '@/components/plans/plan-draft-ai';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import type { Plan } from '@/lib/plans';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** M03-05: "Draft a plan with AI" (plan:edit + agents:use). */
export default async function DraftPlanPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('planning.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'plan:edit') || !can(session, 'agents:use') || !session.company) return <NoAccess session={session} />;
  type Defaults = { draft: { startsOn: string; endsOn: string } | null };
  const [brands, quarter, year] = await Promise.all([
    serverGet<{ items: { id: string; name: string }[] }>('/v1/brands'),
    serverGet<Defaults>('/v1/plans/defaults?periodType=quarter'),
    serverGet<Defaults>('/v1/plans/defaults?periodType=year'),
  ]);
  // "Replan with AI" from a plan sent back: start from that plan; using the draft archives it.
  const replaceId = typeof query.replace === 'string' && /^[0-9a-f-]{36}$/i.test(query.replace) ? query.replace : null;
  const old = replaceId ? await serverGet<Plan>(`/v1/plans/${replaceId}`) : null;
  const goal = old?.version.goals[0];
  const replacing =
    old && old.status === 'draft'
      ? { id: old.id, name: old.name, metric: goal?.metric ?? 'leads', target: goal?.target ?? '', budget: old.version.total, periodType: old.periodType, startsOn: old.startsOn, endsOn: old.endsOn, brandId: old.brandId, note: old.version.returned?.comment ?? null }
      : null;
  const scoped = session.brandIds;
  const usable = (brands?.items ?? []).filter((brand) => scoped === null || scoped.includes(brand.id));
  return <PlanDraftAi currency={session.company.currency} country={session.company.country} brands={usable} brandRequired={scoped !== null} periods={{ quarter: quarter?.draft ?? null, year: year?.draft ?? null }} replacing={replacing} grouping={session.company.numberFormat ?? 'international'} />;
}
