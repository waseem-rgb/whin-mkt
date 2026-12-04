import './events.css';
import { ErrorState } from '@whinora/whin-ui';
import { EventsList } from '@/components/events/events-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { EventList, EventOptions } from '@/lib/events';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Events (M14-01): events:view reads; events:edit makes and changes events (Agency: their brands). */
export default async function EventsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('events.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'events:view')) return <NoAccess session={session} />;
  const [list, options] = await Promise.all([serverGet<EventList>('/v1/events'), can(session, 'events:edit') ? serverGet<EventOptions>('/v1/events/options') : Promise.resolve(null)]);
  if (!list) return <ErrorState title={t('events.loadFailed')} />;
  return <EventsList list={list} options={options} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
