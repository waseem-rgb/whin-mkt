import '../../../content.css';
import '../../studio.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { MediaDetailView } from '@/components/studio/media-detail';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { MediaDetail, MediaSetup } from '@/lib/studio';

export const dynamic = 'force-dynamic';

/** M23-03: one studio image, video or voice-over (content:view; content:edit changes it). */
export default async function MediaPage(props: { params: Promise<{ id: string }> }) {
  const [{ t }, result, { id }] = await Promise.all([getI18n(), loadSession(), props.params]);
  if (result.status !== 'signed-in') return <ErrorState title={t('studio.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [media, setup] = await Promise.all([serverGet<MediaDetail>(`/v1/studio/media/${encodeURIComponent(id)}`), serverGet<MediaSetup>('/v1/studio/media/setup')]);
  if (!media || !setup) return <ErrorState title={t('studio.media.missing')} />;
  return <MediaDetailView media={media} setup={setup} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
