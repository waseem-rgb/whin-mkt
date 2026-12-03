import '../../leads/leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { SiteLeadsSettings } from '@/components/leads/site-leads';
import { getI18n } from '@/i18n/server';
import type { PipelineSettings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { SiteConnection, SiteInfo } from '@/lib/site-leads';

export const dynamic = 'force-dynamic';

/** Settings › Lead sites (M08-07): campaigns:view reads; company:edit connects. */
export default async function LeadSitesPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [connections, settings] = await Promise.all([serverGet<{ items: SiteConnection[]; canEdit: boolean; sites: SiteInfo[] }>('/v1/site-leads/connections'), serverGet<PipelineSettings>('/v1/leads/settings')]);
  if (!connections) return <ErrorState title={t('settings.error.loadFailed')} />;
  return <SiteLeadsSettings connections={connections.items} sites={connections.sites} brands={settings?.brands ?? []} canEdit={connections.canEdit} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
