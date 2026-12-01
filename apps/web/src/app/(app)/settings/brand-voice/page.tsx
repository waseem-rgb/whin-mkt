import './brand-voice.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { BrandVoice, type BrandVoiceAnswer } from '@/components/settings/brand-voice';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Brand voice (M02-06): content:view reads; brand:voice (Owner, Manager) changes. */
export default async function BrandVoicePage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  if (!can(result.session, 'content:view')) return <NoAccess session={result.session} />;
  const answer = await serverGet<BrandVoiceAnswer>('/v1/brand-voice');
  if (!answer) return <ErrorState title={t('settings.error.loadFailed')} />;
  return <BrandVoice initial={answer} />;
}
