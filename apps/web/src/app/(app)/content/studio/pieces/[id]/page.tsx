import '../../../content.css';
import '../../studio.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PieceEditor } from '@/components/studio/piece-editor';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { PieceDetail, StudioOverview } from '@/lib/studio';

export const dynamic = 'force-dynamic';

/** M23-01: one studio piece (content:view; content:edit changes it). */
export default async function PiecePage(props: { params: Promise<{ id: string }> }) {
  const [{ t }, result, { id }] = await Promise.all([getI18n(), loadSession(), props.params]);
  if (result.status !== 'signed-in') return <ErrorState title={t('studio.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [piece, overview] = await Promise.all([serverGet<PieceDetail>(`/v1/studio/pieces/${encodeURIComponent(id)}`), serverGet<StudioOverview>('/v1/studio')]);
  if (!piece || !overview) return <ErrorState title={t('studio.pieceMissing')} />;
  return <PieceEditor piece={piece} overview={overview} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
