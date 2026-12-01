import { ErrorState } from '@whinora/whin-ui';
import { type Connection, IntegrationsSettings } from '@/components/settings/integrations-settings';
import { getI18n } from '@/i18n/server';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Integrations (M00-10): WHIN-Finance and WHIN-CRM links and their sync status. */
export default async function IntegrationsSettingsPage() {
  const [{ t }, session, connections] = await Promise.all([getI18n(), loadSession(), serverGet<{ items: Connection[] }>('/v1/integrations')]);
  if (!connections || session.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  // M00-05: permission integrations:manage
  return <IntegrationsSettings connections={connections.items} canEdit={session.session.role === 'owner'} />;
}
