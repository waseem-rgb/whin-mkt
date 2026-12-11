import { ErrorState } from '@whinora/whin-ui';
import type { LiveSendingAnswer } from '@/components/sending/live-sending-card';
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
  return <SendingSettings live={live} rules={rules} companyName={company.displayName} timeZone={company.timeZone} />;
}
