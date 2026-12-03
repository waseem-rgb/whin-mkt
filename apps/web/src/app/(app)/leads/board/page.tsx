import '../leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { PipelineBoard } from '@/components/leads/pipeline-board';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { LeadBoard, PipelineSettings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** The pipeline board (M08-05): campaigns:view reads; contacts:edit moves leads. */
export default async function PipelineBoardPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('leads.failed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [board, settings] = await Promise.all([serverGet<LeadBoard>('/v1/leads/board'), serverGet<PipelineSettings>('/v1/leads/settings')]);
  if (!board || !settings) return <ErrorState title={t('leads.failed')} />;
  return <PipelineBoard initial={board} settings={settings} />;
}
