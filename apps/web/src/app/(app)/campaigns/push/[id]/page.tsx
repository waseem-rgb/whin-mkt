import '../../sends/sends.css';
import '../push.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { PushPage } from '@/components/push/push-sends';
import { can } from '@/lib/permissions';
import type { PushOptions, PushSend } from '@/lib/push';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One push (M07-07): set-up while a draft, then schedule, progress, report and CSV. */
export default async function PushRoute(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const push = await serverGet<PushSend>(`/v1/push/sends/${encodeURIComponent(id)}`);
  if (!push) notFound();
  const options = push.status === 'draft' && can(session, 'sends:send') ? await serverGet<PushOptions>('/v1/push/send-options') : null;
  return <PushPage key={`${push.id}-${push.status}`} push={push} options={options} timeZone={session.company?.timeZone ?? 'UTC'} grouping={session.company?.numberFormat ?? 'international'} />;
}
