import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { CHANNEL_TABS, type ChannelTab } from '@/components/settings/channel-tab-list';
import { ChannelTabs } from '@/components/settings/channel-tabs';
import { PushSettingsPanel } from '@/components/push/push-settings';
import type { ChannelSetupList } from '@/components/sending/channel-setup';
import { RcsPanel } from '@/components/sending/rcs-test-form';
import { VoicePanel } from '@/components/sending/voice-test-form';
import { MailPanel } from '@/components/sending/mail-test-form';
import { type Channel, ChannelsSettings } from '@/components/settings/channels-settings';
import type { MessagingBrand } from '@/components/settings/messaging-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import type { PushSettings } from '@/lib/push';
import { loadSession, serverGet } from '@/lib/request-context';
import '../channels.css';
import '../../campaigns/sends/sends.css';
import '../../campaigns/push/push.css';
import '../../journeys/journeys.css';
import { mocksAllowed } from '@/lib/pilot';

export const dynamic = 'force-dynamic';

/**
 * Settings › Channels (M06-06, M06-01): channels:view reads (agency and viewers too, never the keys),
 * integrations:manage changes the provider and domains, sends:send runs the send check and test email.
 * M07-09: WhatsApp and SMS tabs (?tab=whatsapp|sms) with the same permissions. M07-07: Push (?tab=push).
 */
export default async function ChannelsSettingsPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'channels:view')) return <NoAccess session={session} titleAs="h2" />;
  const [answer, messaging, push, rcs, voice, mail, query] = await Promise.all([
    serverGet<{ items: Channel[] }>('/v1/email/channels'),
    serverGet<{ items: MessagingBrand[] }>('/v1/messaging/channels'),
    serverGet<{ items: PushSettings[] }>('/v1/push/settings'),
    serverGet<ChannelSetupList>('/v1/channels/rcs/setup'),
    serverGet<ChannelSetupList>('/v1/channels/voice/setup'),
    serverGet<ChannelSetupList>('/v1/channels/mail/setup'),
    props.searchParams,
  ]);
  if (!answer || !messaging || !push || !rcs || !voice || !mail) return <ErrorState title={t('settings.error.loadFailed')} />;
  const tab = (CHANNEL_TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as ChannelTab) : 'email';
  const devTools = mocksAllowed();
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
      push={<PushSettingsPanel items={push.items} canManage={can(session, 'integrations:manage')} timeZone={session.company?.timeZone ?? 'UTC'} />}
      others={{
        rcs: <RcsPanel data={rcs} canSend={can(session, 'sends:send')} devTools={devTools} timeZone={session.company?.timeZone ?? 'UTC'} />,
        voice: <VoicePanel data={voice} canSend={can(session, 'sends:send')} devTools={devTools} timeZone={session.company?.timeZone ?? 'UTC'} />,
        mail: <MailPanel data={mail} canSend={can(session, 'sends:send')} devTools={devTools} timeZone={session.company?.timeZone ?? 'UTC'} />,
      }}
      messaging={messaging.items}
      canManage={can(session, 'integrations:manage')}
      canSend={can(session, 'sends:send')}
      devTools={devTools}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
