import '../events.css';
import { notFound } from 'next/navigation';
import { EventDetailView } from '@/components/events/event-detail';
import { NoAccess } from '@/components/no-access';
import type { EventDetail, EventOptions } from '@/lib/events';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One event (M14-01, M14-03). Another company's or brand's event is "not found". */
export default async function EventPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'events:view')) return <NoAccess session={session} />;
  const [detail, options] = await Promise.all([serverGet<EventDetail>(`/v1/events/${encodeURIComponent(id)}`), can(session, 'events:edit') ? serverGet<EventOptions>('/v1/events/options') : Promise.resolve(null)]);
  if (!detail) notFound();
  return <EventDetailView key={detail.id} initial={detail} options={options} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
