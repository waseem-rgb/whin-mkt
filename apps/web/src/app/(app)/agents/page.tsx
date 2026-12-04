import './agents.css';
import { ErrorState } from '@whinora/whin-ui';
import { AgentsHome } from '@/components/autopilot/agents-home';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { AutopilotView, ScoresOverview, SendTimesOverview } from '@/lib/autopilot';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** AI agents (M17): the weekly agent plan, send-time optimisation (analytics:view) and predicted scores (scores:view). */
export default async function AgentsPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('autopilot.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'autopilot:view')) return <NoAccess session={session} />;
  const [view, sendTimes, scores] = await Promise.all([
    serverGet<AutopilotView>('/v1/autopilot'),
    can(session, 'analytics:view') ? serverGet<SendTimesOverview>('/v1/send-times') : Promise.resolve(null),
    can(session, 'scores:view') ? serverGet<ScoresOverview>('/v1/scores') : Promise.resolve(null),
  ]);
  if (!view) return <ErrorState title={t('autopilot.loadFailed')} />;
  return <AgentsHome view={view} sendTimes={sendTimes} scores={scores} timeZone={session.company?.timeZone ?? 'UTC'} initialTab={query.tab} />;
}
