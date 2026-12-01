import '../plan.css';
import '../../budget/budget.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { PlanDetail, type PlanTab } from '@/components/plans/plan-detail';
import { can } from '@/lib/permissions';
import type { Plan } from '@/lib/plans';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

const TABS: PlanTab[] = ['goals', 'budget', 'history', 'hierarchy'];

/** One marketing plan (M03-01, M03-02): /plan/<id>?tab=goals|budget|history|hierarchy */
export default async function PlanPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, query] = await Promise.all([props.params, props.searchParams]);
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'plan:view')) return <NoAccess session={session} />;
  const plan = await serverGet<Plan>(`/v1/plans/${encodeURIComponent(id)}`);
  if (!plan) notFound();
  const tab = TABS.includes(query.tab as PlanTab) ? (query.tab as PlanTab) : 'goals';
  return <PlanDetail key={`${plan.id}-${plan.updatedAt}`} plan={plan} tab={tab} grouping={session.company?.numberFormat ?? 'international'} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
