import '../sends/sends.css';
import './push.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { PushList } from '@/components/push/push-sends';
import { can } from '@/lib/permissions';
import type { PushSummary } from '@/lib/push';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Campaigns › Push (M07-07): every push of the company (Agency: their brands). */
export default async function PushListRoute() {
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const answer = await serverGet<{ items: PushSummary[] }>('/v1/push/sends');
  if (!answer) notFound();
  return <PushList items={answer.items} canSend={can(session, 'sends:send')} timeZone={session.company?.timeZone ?? 'UTC'} grouping={session.company?.numberFormat ?? 'international'} />;
}
