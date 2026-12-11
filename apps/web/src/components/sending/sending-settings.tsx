'use client';

import { useI18n } from '@/i18n/i18n-provider';
import type { Grouping } from '@/i18n/format';
import { DeliverabilityCard, type DeliverabilityAnswer } from './deliverability-card';
import { type FallbackAnswer, FallbackCard } from './fallback-card';
import { type LiveSendingAnswer, LiveSendingCard } from './live-sending-card';
import { SendRulesCard, type SendRulesAnswer } from './send-rules-card';

/**
 * Settings › Sending (M20): how the company's messages go out on every channel — the Live sending
 * switch (M20-01) and the Send Governor's rules (M20-11).
 */
export function SendingSettings(props: { live: LiveSendingAnswer; rules: SendRulesAnswer | null; fallback?: FallbackAnswer | null; brands?: { id: string; name: string }[]; deliverability?: DeliverabilityAnswer | null; grouping?: Grouping; companyName: string; timeZone: string }) {
  const { t } = useI18n();
  return (
    <div className="settings-stack">
      <p className="muted settings-note">{t('sending.intro')}</p>
      <LiveSendingCard initial={props.live} companyName={props.companyName} timeZone={props.timeZone} />
      {props.rules && <SendRulesCard initial={props.rules} timeZone={props.timeZone} />}
      {/* M20-12 */}
      {props.fallback && <FallbackCard initial={props.fallback} brands={props.brands ?? []} />}
      {/* M20-14 */}
      {props.deliverability && <DeliverabilityCard initial={props.deliverability} grouping={props.grouping ?? 'international'} />}
    </div>
  );
}
