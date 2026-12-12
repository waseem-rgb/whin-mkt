import '../agents.css';
import { ErrorState } from '@whinora/whin-ui';
import { TeamHome } from '@/components/agent-team/team-home';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Agents › Agent team (M29 Agents 2): agents:use; the API checks every action. */
export default async function AgentTeamPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('agentTeam.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'agents:use')) return <NoAccess session={session} />;
  return <TeamHome timeZone={session.company?.timeZone ?? 'UTC'} canConfigure={can(session, 'agents:configure')} initialTab={query.tab} />;
}
