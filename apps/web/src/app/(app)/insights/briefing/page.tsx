import '../insights.css';
import { ErrorState } from '@whinora/whin-ui';
import { BriefingPage } from '@/components/insights/briefing';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { BriefingState } from '@/lib/insights';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Ask your data › Briefing (M25-06): each person's own daily briefing. */
export default async function BriefingRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('insights.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const list = await serverGet<BriefingState>('/v1/insights/briefing');
  if (!list) return <ErrorState title={t('insights.failed')} />;
  return <BriefingPage first={list} />;
}
