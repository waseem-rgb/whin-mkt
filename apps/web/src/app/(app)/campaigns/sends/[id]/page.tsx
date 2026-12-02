import '../sends.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { EmailSendPage } from '@/components/sends/email-send';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { Send, SendOptions } from '@/lib/sends';

export const dynamic = 'force-dynamic';

/** One email send (M06-03): set-up while a draft, then schedule, progress and recipients. */
export default async function EmailSendRoute(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const send = await serverGet<Send>(`/v1/email/sends/${encodeURIComponent(id)}`);
  if (!send) notFound();
  const options = await serverGet<SendOptions>('/v1/email/send-options');
  if (!options) notFound();
  return (
    <EmailSendPage
      key={`${send.id}-${send.status}`}
      send={send}
      options={options}
      userId={session.user.id}
      timeZone={session.company?.timeZone ?? 'UTC'}
      grouping={session.company?.numberFormat ?? 'international'}
    />
  );
}
