import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { type Channel, ChannelsSettings } from '@/components/settings/channels-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import '../channels.css';

export const dynamic = 'force-dynamic';

/**
 * Settings › Channels (M06-06, M06-01): channels:view reads (agency and viewers too, never the keys),
 * integrations:manage changes the provider and domains, sends:send runs the send check and test email.
 */
export default async function ChannelsSettingsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'channels:view')) return <NoAccess session={session} titleAs="h2" />;
  const answer = await serverGet<{ items: Channel[] }>('/v1/email/channels');
  if (!answer) return <ErrorState title={t('settings.error.loadFailed')} />;
  return (
    <ChannelsSettings
      channels={answer.items}
      canManage={can(session, 'integrations:manage')}
      canSend={can(session, 'sends:send')}
      devTools={process.env.NODE_ENV !== 'production'}
      timeZone={session.company?.timeZone ?? 'UTC'}
      numberFormat={session.company?.numberFormat ?? 'international'}
    />
  );
}
