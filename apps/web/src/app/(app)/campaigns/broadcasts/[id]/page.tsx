import '../../sends/sends.css';
import '../broadcasts.css';
import { notFound } from 'next/navigation';
import { BroadcastPage } from '@/components/broadcasts/broadcast';
import { NoAccess } from '@/components/no-access';
import type { Broadcast, BroadcastOptions } from '@/lib/broadcasts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One WhatsApp broadcast or SMS campaign: set-up while a draft, then schedule, progress, report and CSV. */
export default async function BroadcastRoute(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const broadcast = await serverGet<Broadcast>(`/v1/messaging/broadcasts/${encodeURIComponent(id)}`);
  if (!broadcast) notFound();
  // Read-only people (no sends:send) never need the set-up options.
  const options = can(session, 'sends:send') ? await serverGet<BroadcastOptions>('/v1/messaging/broadcast-options') : null;
  const fallback: BroadcastOptions = { country: broadcast.country, currency: broadcast.currency, timeZone: broadcast.timeZone, categories: { whatsapp: [], sms: [] }, brands: [], templates: [], audiences: [], activity: null };
  return (
    <BroadcastPage
      key={`${broadcast.id}-${broadcast.status}`}
      broadcast={broadcast}
      options={options ?? fallback}
      timeZone={session.company?.timeZone ?? 'UTC'}
      grouping={session.company?.numberFormat ?? 'international'}
    />
  );
}
