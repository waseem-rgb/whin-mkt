import '@/components/connectors/connectors.css';
import { ErrorState } from '@whinora/whin-ui';
import { ConnectorsList } from '@/components/connectors/connectors-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { Connector } from '@/lib/connectors';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings › Connectors (M22-01): integrations:view reads; integrations:manage connects and changes. */
export default async function ConnectorsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'integrations:view')) return <NoAccess session={session} titleAs="h2" />;
  const answer = await serverGet<{ items: Connector[]; can: { manage: boolean } }>('/v1/connectors');
  if (!answer) return <ErrorState title={t('hub.loadFailed')} />;
  return <ConnectorsList items={answer.items} canManage={answer.can.manage} />;
}
