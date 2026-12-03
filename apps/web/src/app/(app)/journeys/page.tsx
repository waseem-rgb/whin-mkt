import './journeys.css';
import { ErrorState } from '@whinora/whin-ui';
import { JourneysList } from '@/components/journeys/journeys-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { JourneyOptions, JourneySettings, JourneySummary } from '@/lib/journeys';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Journeys (M09): journeys:view reads; journeys:edit makes drafts (Agency: their brands). */
export default async function JourneysPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('journeys.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'journeys:view')) return <NoAccess session={session} />;
  const [list, options, settings] = await Promise.all([serverGet<{ items: JourneySummary[] }>('/v1/journeys'), serverGet<JourneyOptions>('/v1/journeys/options'), serverGet<JourneySettings>('/v1/journeys/settings')]);
  if (!list || !options || !settings) return <ErrorState title={t('journeys.loadFailed')} />;
  return <JourneysList items={list.items} options={options} settings={settings} canEdit={can(session, 'journeys:edit')} canDraft={can(session, 'journeys:edit') && can(session, 'agents:use')} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
