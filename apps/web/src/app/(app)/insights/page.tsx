import './insights.css';
import { ErrorState } from '@whinora/whin-ui';
import { AskPage } from '@/components/insights/ask';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { ConversationSummary } from '@/lib/insights';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Ask your data (M25-01): analytics:view; the person's own questions on the side. */
export default async function AskRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('insights.failed')} />;
  const session = result.session;
  if (!can(session, 'analytics:view')) return <NoAccess session={session} />;
  const list = await serverGet<{ items: ConversationSummary[] }>('/v1/insights/conversations');
  if (!list) return <ErrorState title={t('insights.failed')} />;
  return <AskPage conversations={list.items} first={null} canPin={can(session, 'campaigns:edit')} />;
}
