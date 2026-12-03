import '../../sends/sends.css';
import '../broadcasts.css';
import { notFound, redirect } from 'next/navigation';
import { NewBroadcast } from '@/components/broadcasts/broadcast';
import { NoAccess } from '@/components/no-access';
import type { BroadcastChannel, BroadcastOptions, BroadcastSummary } from '@/lib/broadcasts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** /campaigns/broadcasts/new?channel=whatsapp|sms&activity=<id>: set up a broadcast, from a campaign's activity or on its own. */
export default async function NewBroadcastRoute(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await props.searchParams;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  if (!can(result.session, 'sends:send')) return <NoAccess session={result.session} />;
  const activity = typeof query.activity === 'string' && /^[0-9a-f-]{36}$/i.test(query.activity) ? query.activity : null;
  const options = await serverGet<BroadcastOptions>(`/v1/messaging/broadcast-options${activity ? `?activityId=${activity}` : ''}`);
  if (!options) notFound();
  const channel: BroadcastChannel = options.activity?.channel ?? (query.channel === 'sms' ? 'sms' : 'whatsapp');
  // The activity already has a broadcast that is not cancelled: open it instead of making a second one.
  if (options.activity) {
    const existing = await serverGet<{ items: (BroadcastSummary & { activityId: string | null })[] }>(`/v1/messaging/broadcasts?campaignId=${options.activity.campaign.id}`);
    const open = existing?.items.find((item) => item.activityId === options.activity!.id && item.status !== 'cancelled');
    if (open) redirect(`/campaigns/broadcasts/${open.id}`);
  }
  return <NewBroadcast options={options} channel={channel} />;
}
