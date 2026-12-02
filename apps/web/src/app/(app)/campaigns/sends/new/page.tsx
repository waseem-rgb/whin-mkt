import '../sends.css';
import { notFound, redirect } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { NewEmailSend } from '@/components/sends/email-send-new';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { SendOptions, SendSummary } from '@/lib/sends';

export const dynamic = 'force-dynamic';

/** /campaigns/sends/new?activity=<id>: set up an email send, usually from a campaign's email activity. */
export default async function NewEmailSendRoute(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await props.searchParams;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  if (!can(result.session, 'sends:send')) return <NoAccess session={result.session} />;
  const activity = typeof query.activity === 'string' && /^[0-9a-f-]{36}$/i.test(query.activity) ? query.activity : null;
  const options = await serverGet<SendOptions>(`/v1/email/send-options${activity ? `?activityId=${activity}` : ''}`);
  if (!options) notFound();
  // The activity already has a send that is not cancelled: open it instead of making a second one.
  if (options.activity) {
    const existing = await serverGet<{ items: SendSummary[] }>(`/v1/email/sends?campaignId=${options.activity.campaign.id}`);
    const open = existing?.items.find((item) => item.activity?.id === options.activity!.id && item.status !== 'cancelled');
    if (open) redirect(`/campaigns/sends/${open.id}`);
  }
  return <NewEmailSend options={options} />;
}
