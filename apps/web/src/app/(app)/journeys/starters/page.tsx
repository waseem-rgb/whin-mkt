import '../journeys.css';
import { ErrorState } from '@whinora/whin-ui';
import { StarterGallery } from '@/components/journeys/starter-gallery';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { JourneyOptions, StarterList } from '@/lib/journeys';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Starter journeys (M09-06): the company's country pack's ready-made journeys; each makes a draft. */
export default async function StartersPage() {
  const [{ t, locale }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('journeys.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'journeys:view')) return <NoAccess session={session} />;
  const [starters, options] = await Promise.all([serverGet<StarterList>(`/v1/journeys/starters?language=${locale}`), serverGet<JourneyOptions>('/v1/journeys/options')]);
  if (!starters || !options) return <ErrorState title={t('journeys.loadFailed')} />;
  return <StarterGallery starters={starters} options={options} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
