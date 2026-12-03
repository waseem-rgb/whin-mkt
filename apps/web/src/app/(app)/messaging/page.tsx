import '../campaigns/sends/sends.css';
import './messaging.css';
import { notFound } from 'next/navigation';
import { ConversationListPage } from '@/components/conversations/conversations';
import { NoAccess } from '@/components/no-access';
import type { ConversationList } from '@/lib/conversations';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Messaging › Conversations (M07-04): the shared inbox for WhatsApp and SMS replies (Agency: their brands). */
export default async function ConversationsRoute() {
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'channels:view')) return <NoAccess session={session} />;
  const [answer, brands] = await Promise.all([serverGet<ConversationList>('/v1/messaging/conversations?view=all&status=open'), serverGet<{ items: { id: string; name: string }[] }>('/v1/brands')]);
  if (!answer) notFound();
  return <ConversationListPage initial={answer} brands={brands?.items ?? []} timeZone={session.company?.timeZone ?? 'UTC'} canSeeText={can(session, 'contacts:view')} />;
}
