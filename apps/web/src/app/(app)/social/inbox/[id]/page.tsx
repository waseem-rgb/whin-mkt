import '../../../campaigns/sends/sends.css';
import '../../../messaging/messaging.css';
import '@/components/social/social.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { InboxItemPage } from '@/components/social/inbox-item';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { InboxDetail } from '@/lib/social-inbox';

export const dynamic = 'force-dynamic';

/** One social inbox item (M12-03): the thread, the answer box, the AI draft, assign, tags and Create lead. */
export default async function SocialInboxItemRoute(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'channels:view')) return <NoAccess session={session} />;
  const item = await serverGet<InboxDetail>(`/v1/social/inbox/${encodeURIComponent(id)}`);
  if (!item) notFound();
  const team = can(session, 'contacts:edit') ? await serverGet<{ items: { id: string; name: string }[] }>('/v1/social/inbox-team') : null;
  return <InboxItemPage key={item.id} item={item} team={team?.items ?? []} timeZone={session.company?.timeZone ?? 'UTC'} language={session.user.language ?? 'en'} />;
}
