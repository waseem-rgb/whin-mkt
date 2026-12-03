import '../sends/sends.css';
import './broadcasts.css';
import { notFound } from 'next/navigation';
import { BroadcastList } from '@/components/broadcasts/broadcast';
import { NoAccess } from '@/components/no-access';
import type { BroadcastSummary } from '@/lib/broadcasts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Campaigns › WhatsApp and SMS (M07-03, M07-05, M07-06): every broadcast of the company (Agency: their brands). */
export default async function BroadcastsRoute() {
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const answer = await serverGet<{ items: BroadcastSummary[] }>('/v1/messaging/broadcasts');
  if (!answer) notFound();
  return <BroadcastList items={answer.items} canSend={can(session, 'sends:send')} timeZone={session.company?.timeZone ?? 'UTC'} grouping={session.company?.numberFormat ?? 'international'} />;
}
