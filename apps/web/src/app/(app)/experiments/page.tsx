import './experiments.css';
import { ErrorState } from '@whinora/whin-ui';
import { ExperimentsHome } from '@/components/experiments/experiments-home';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** M27 Experiments (campaigns:view): every test, the sample-size calculator, holdouts and test ideas. */
export default async function ExperimentsPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('experiments.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  return <ExperimentsHome initialTab={query.tab} />;
}
