import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { type Connection, IntegrationsSettings } from '@/components/settings/integrations-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Integrations (M00-10): integrations:view reads, integrations:manage changes (M00-05). */
export default async function IntegrationsSettingsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'integrations:view')) return <NoAccess session={session} titleAs="h2" />;
  const connections = await serverGet<{ items: Connection[] }>('/v1/integrations');
  if (!connections) return <ErrorState title={t('settings.error.loadFailed')} />;
  return <IntegrationsSettings connections={connections.items} canEdit={can(session, 'integrations:manage')} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
