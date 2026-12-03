import '../../leads/leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { PipelineSettings } from '@/components/leads/pipeline-settings';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { LeadSource, PipelineSettings as Settings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings › Lead pipeline (M08-05, M08-09): campaigns:view reads; company:edit changes. */
export default async function LeadPipelineSettingsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [settings, sources] = await Promise.all([serverGet<Settings>('/v1/leads/settings'), serverGet<{ items: LeadSource[] }>('/v1/lead-sources')]);
  if (!settings) return <ErrorState title={t('settings.error.loadFailed')} />;
  return <PipelineSettings settings={settings} sources={sources?.items ?? []} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
