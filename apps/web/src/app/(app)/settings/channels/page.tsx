import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { CHANNEL_TABS, type ChannelTab } from '@/components/settings/channel-tab-list';
import { ChannelTabs } from '@/components/settings/channel-tabs';
import { type Channel, ChannelsSettings } from '@/components/settings/channels-settings';
import type { MessagingBrand } from '@/components/settings/messaging-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import '../channels.css';

export const dynamic = 'force-dynamic';

/**
 * Settings › Channels (M06-06, M06-01): channels:view reads (agency and viewers too, never the keys),
 * integrations:manage changes the provider and domains, sends:send runs the send check and test email.
 * M07-09: WhatsApp and SMS tabs (?tab=whatsapp|sms) with the same permissions.
 */
export default async function ChannelsSettingsPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'channels:view')) return <NoAccess session={session} titleAs="h2" />;
  const [answer, messaging, query] = await Promise.all([
    serverGet<{ items: Channel[] }>('/v1/email/channels'),
    serverGet<{ items: MessagingBrand[] }>('/v1/messaging/channels'),
    props.searchParams,
  ]);
  if (!answer || !messaging) return <ErrorState title={t('settings.error.loadFailed')} />;
  const tab = (CHANNEL_TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as ChannelTab) : 'email';
  const devTools = process.env.NODE_ENV !== 'production';
  const email = (
    <ChannelsSettings
      channels={answer.items}
      canManage={can(session, 'integrations:manage')}
      canSend={can(session, 'sends:send')}
      devTools={devTools}
      timeZone={session.company?.timeZone ?? 'UTC'}
      numberFormat={session.company?.numberFormat ?? 'international'}
    />
  );
  return (
    <ChannelTabs
      initial={tab}
      email={email}
      messaging={messaging.items}
      canManage={can(session, 'integrations:manage')}
      canSend={can(session, 'sends:send')}
      devTools={devTools}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
