import { ErrorState } from '@whinora/whin-ui';
import { AiSettings, type AiSettingsAnswer } from '@/components/settings/ai-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → AI & agents (M02-01, M02-04, M02-05): everyone reads it; Owners change it. */
export default async function AiSettingsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  const answer = await serverGet<AiSettingsAnswer>('/v1/ai/settings');
  if (!answer || !session.company) return <ErrorState title={t('settings.error.loadFailed')} />;
  return <AiSettings initial={answer} canEdit={can(session, 'agents:configure')} numberFormat={session.company.numberFormat} />;
}
