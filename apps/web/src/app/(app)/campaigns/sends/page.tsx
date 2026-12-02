import './sends.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { EmailSendList } from '@/components/sends/email-send-list';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { SendSummary } from '@/lib/sends';

export const dynamic = 'force-dynamic';

/** Campaigns › Email sends (M06-03): every email send of the company (Agency: their brands). */
export default async function EmailSendsRoute() {
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const answer = await serverGet<{ items: SendSummary[] }>('/v1/email/sends');
  if (!answer) notFound();
  return <EmailSendList items={answer.items} canSend={can(session, 'sends:send')} timeZone={session.company?.timeZone ?? 'UTC'} grouping={session.company?.numberFormat ?? 'international'} />;
}
