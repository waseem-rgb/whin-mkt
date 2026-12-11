import '@/components/connectors/connectors.css';
import { ErrorState } from '@whinora/whin-ui';
import { ConnectorScreen } from '@/components/connectors/connector-screen';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { ConnectorDetail } from '@/lib/connectors';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One connector (M22-01): connect, status, schedule, mapping, runs, webhooks, practice tools. */
export default async function ConnectorPage(props: { params: Promise<{ provider: string }> }) {
  const [{ provider }, { t }, result] = await Promise.all([props.params, getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'integrations:view')) return <NoAccess session={session} titleAs="h2" />;
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(provider)) return <ErrorState title={t('hub.loadFailed')} />;
  const detail = await serverGet<ConnectorDetail>(`/v1/connectors/${provider}`);
  if (!detail) return <ErrorState title={t('hub.loadFailed')} />;
  return <ConnectorScreen initial={detail} timeZone={session.company?.timeZone ?? 'UTC'} manage={can(session, 'integrations:manage')} lists={can(session, 'segments:edit')} />;
}
