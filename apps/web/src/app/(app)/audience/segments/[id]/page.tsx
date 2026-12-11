import '../../contacts.css';
import '../../segments.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { SegmentBuilder } from '@/components/segments/segment-builder';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { RealtimeStats, Segment } from '@/lib/segments';
import { loadBuilderContext } from '@/lib/segments-server';

export const dynamic = 'force-dynamic';

/** One segment in the builder (M01-06). Another company's (or brand's, for Agency) is "not found". */
export default async function SegmentPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'segments:view')) return <NoAccess session={session} />;
  const [segment, context] = await Promise.all([serverGet<Segment>(`/v1/segments/${encodeURIComponent(id)}`), loadBuilderContext(session, id)]);
  if (!segment) notFound();
  // M21-06: a real-time segment's figures (the card refreshes them every 15 seconds).
  const realtime = segment.realtime ? await serverGet<RealtimeStats>(`/v1/segments/${encodeURIComponent(id)}/realtime`) : null;
  return (
    <SegmentBuilder
      key={`${segment.id}-${segment.updatedAt}`}
      segment={segment}
      context={context}
      canEdit={can(session, 'segments:edit')}
      canDraft={can(session, 'agents:use')}
      canIncludeNonConsented={can(session, 'segments:include-non-consented')}
      canViewContacts={can(session, 'contacts:view')}
      brandRequired={session.brandIds !== null}
      grouping={session.company?.numberFormat ?? 'international'}
      realtime={realtime}
    />
  );
}
