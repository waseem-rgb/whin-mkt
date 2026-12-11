'use client';

import { useI18n } from '@/i18n/i18n-provider';
import { type LiveSendingAnswer, LiveSendingCard } from './live-sending-card';

/**
 * Settings › Sending (M20): how the company's messages go out on every channel — the Live sending
 * switch (M20-01).
 */
export function SendingSettings(props: { live: LiveSendingAnswer; companyName: string; timeZone: string }) {
  const { t } = useI18n();
  return (
    <div className="settings-stack">
      <p className="muted settings-note">{t('sending.intro')}</p>
      <LiveSendingCard initial={props.live} companyName={props.companyName} timeZone={props.timeZone} />
    </div>
  );
}
