'use client';

import { TabPanel, Tabs } from '@whinora/whin-ui';
import { type ReactNode, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { CHANNEL_TABS, type ChannelTab } from './channel-tab-list';
import { type MessagingBrand, MessagingSettings } from './messaging-settings';

/** Settings › Channels: Email (M06) | WhatsApp | SMS (M07-09) | Push (M07-07). The tab is kept in the address (?tab=). */
export function ChannelTabs(props: {
  initial: ChannelTab;
  email: ReactNode;
  push: ReactNode;
  /** M20: the channels kept in channels.* (RCS, voice, direct mail). */
  others?: Partial<Record<ChannelTab, ReactNode>>;
  messaging: MessagingBrand[];
  canManage: boolean;
  canSend: boolean;
  devTools: boolean;
  timeZone: string;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ChannelTab>(props.initial);
  function select(id: string) {
    const next = id as ChannelTab;
    setTab(next);
    const url = new URL(window.location.href);
    if (next === 'email') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url.toString());
  }
  return (
    <div className="settings-stack">
      <Tabs id="channel-tabs" label={t('messaging.tabs')} items={CHANNEL_TABS.map((id) => ({ id, label: t(`messaging.tab.${id}`) }))} selected={tab} onSelect={select} />
      {CHANNEL_TABS.map((id) => (
        <TabPanel key={id} tabsId="channel-tabs" id={id} selected={tab === id}>
          {id === 'email' ? (
            props.email
          ) : id === 'push' ? (
            props.push
          ) : id !== 'whatsapp' && id !== 'sms' ? (
            (props.others?.[id] ?? null)
          ) : (
            <MessagingSettings
              brands={props.messaging}
              channel={id}
              canManage={props.canManage}
              canSend={props.canSend}
              devTools={props.devTools}
              timeZone={props.timeZone}
            />
          )}
        </TabPanel>
      ))}
    </div>
  );
}
