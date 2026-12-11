import { ErrorState } from '@whinora/whin-ui';
import type { LiveSendingAnswer } from '@/components/sending/live-sending-card';
import type { FallbackAnswer } from '@/components/sending/fallback-card';
import type { DeliverabilityAnswer } from '@/components/sending/deliverability-card';
import type { SendRulesAnswer } from '@/components/sending/send-rules-card';
import { SendingSettings } from '@/components/sending/sending-settings';
import { getI18n } from '@/i18n/server';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings › Sending (M20): everyone reads it; the Live sending switch is the Owner's (the API checks it too). */
export default async function SendingPage() {
  const [{ t }, session, live, rules] = await Promise.all([getI18n(), loadSession(), serverGet<LiveSendingAnswer>('/v1/sending/live'), serverGet<SendRulesAnswer>('/v1/sending/rules')]);
  if (!live || session.status !== 'signed-in' || !session.session.company) return <ErrorState title={t('settings.error.loadFailed')} />;
  const company = session.session.company;
  // M20-12: the fallback rules and the brands they are for (channels:view; others see no card).
  // M20-14: deliverability per brand (channels:view; others see no card).
  const [fallback, messaging, deliverability] = await Promise.all([serverGet<FallbackAnswer>('/v1/sending/fallback'), serverGet<{ items: { brand: { id: string; name: string } }[] }>('/v1/messaging/channels'), serverGet<DeliverabilityAnswer>('/v1/sending/deliverability')]);
  return <SendingSettings live={live} rules={rules} fallback={fallback} brands={messaging?.items.map((item) => item.brand) ?? []} deliverability={deliverability} grouping={company.numberFormat} companyName={company.displayName} timeZone={company.timeZone} />;
}
