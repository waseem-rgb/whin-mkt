import '../../campaigns/sends/sends.css';
import '../messaging.css';
import { notFound } from 'next/navigation';
import { ConversationPage } from '@/components/conversations/conversations';
import { NoAccess } from '@/components/no-access';
import type { ConversationDetail } from '@/lib/conversations';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One conversation (M07-04): the thread, the 24-hour window, reply, AI draft, notes, assign, tags, leads and tasks. */
export default async function ConversationRoute(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'channels:view')) return <NoAccess session={session} />;
  const conversation = await serverGet<ConversationDetail>(`/v1/messaging/conversations/${encodeURIComponent(id)}`);
  if (!conversation) notFound();
  const team = can(session, 'contacts:edit') ? await serverGet<{ items: { id: string; name: string }[] }>('/v1/messaging/conversations/team') : null;
  return <ConversationPage key={conversation.id} conversation={conversation} team={team?.items ?? []} timeZone={session.company?.timeZone ?? 'UTC'} language={session.user.language ?? 'en'} />;
}
