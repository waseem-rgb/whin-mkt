import './plan.css';
import '../audience/contacts.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PlansList } from '@/components/plans/plans-list';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import type { PlanSummary } from '@/lib/plans';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Marketing plans (M03-01): /plan */
export default async function PlansPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('planning.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'plan:view')) return <NoAccess session={session} />;
  const page = await serverGet<{ items: PlanSummary[] }>('/v1/plans');
  return <PlansList items={page?.items ?? null} canEdit={can(session, 'plan:edit')} canDraft={can(session, 'plan:edit') && can(session, 'agents:use')} grouping={session.company?.numberFormat ?? 'international'} />;
}
