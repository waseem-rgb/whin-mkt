import '../journeys.css';
import { notFound } from 'next/navigation';
import { JourneyDetail } from '@/components/journeys/journey-detail';
import { NoAccess } from '@/components/no-access';
import type { JourneyDetail as Detail, JourneyOptions } from '@/lib/journeys';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import { mocksAllowed } from '@/lib/pilot';

export const dynamic = 'force-dynamic';

/** One journey (M09): its steps with counts, contacts and run logs. Another company's or brand's journey is "not found". */
export default async function JourneyPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ version?: string }> }) {
  const [{ id }, { version }] = await Promise.all([props.params, props.searchParams]);
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'journeys:view')) return <NoAccess session={session} />;
  const query = version && /^\d{1,6}$/.test(version) ? `?version=${version}` : '';
  const [detail, options] = await Promise.all([serverGet<Detail>(`/v1/journeys/${encodeURIComponent(id)}${query}`), serverGet<JourneyOptions>('/v1/journeys/options')]);
  if (!detail || !options) notFound();
  return <JourneyDetail initial={detail} options={options} canViewContacts={can(session, 'contacts:view')} showMocks={mocksAllowed()} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
