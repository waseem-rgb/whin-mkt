import '../plan/plan.css';
import '../audience/contacts.css';
import './budget.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { BudgetSpend, type SpendTab } from '@/components/spend/budget-spend';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { Overview } from '@/lib/spend';

export const dynamic = 'force-dynamic';

const TABS: SpendTab[] = ['overview', 'entries', 'untagged'];

/** Budget & spend (M03-04, M03-03): /budget?tab=overview|entries|untagged */
export default async function BudgetPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('spend.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'budget:view')) return <NoAccess session={session} />;
  const overview = await serverGet<Overview>('/v1/spend/overview');
  const tab = TABS.includes(query.tab as SpendTab) ? (query.tab as SpendTab) : 'overview';
  return (
    <BudgetSpend
      initial={overview}
      tab={tab}
      grouping={session.company?.numberFormat ?? 'international'}
      timeZone={session.company?.timeZone ?? 'UTC'}
      canSwitchSource={can(session, 'integrations:manage')}
    />
  );
}
