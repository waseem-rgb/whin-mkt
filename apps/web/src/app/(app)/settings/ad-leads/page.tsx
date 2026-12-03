import '../../leads/leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { AdLeadsSettings } from '@/components/leads/ad-leads';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { AdConnection, MissedCallNumber } from '@/lib/ad-leads';
import type { PipelineSettings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings › Ad lead forms (M08-06, M08-08): campaigns:view reads; company:edit changes. */
export default async function AdLeadsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [connections, numbers, settings] = await Promise.all([
    serverGet<{ items: AdConnection[]; canEdit: boolean }>('/v1/ad-leads/connections'),
    serverGet<{ items: MissedCallNumber[]; canTest: boolean }>('/v1/missed-calls/numbers'),
    serverGet<PipelineSettings>('/v1/leads/settings'),
  ]);
  if (!connections || !numbers) return <ErrorState title={t('settings.error.loadFailed')} />;
  return <AdLeadsSettings connections={connections.items} numbers={numbers.items} brands={settings?.brands ?? []} canEdit={connections.canEdit} canTest={numbers.canTest} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
