import '../../contacts.css';
import '../../segments.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { ListDetail } from '@/components/segments/list-detail';
import type { ContactPage } from '@/lib/contacts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { Segment } from '@/lib/segments';

export const dynamic = 'force-dynamic';

/** One static list (M01-06). */
export default async function ListPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'segments:view')) return <NoAccess session={session} />;
  const list = await serverGet<Segment>(`/v1/lists/${encodeURIComponent(id)}`);
  if (!list) notFound();
  const members = can(session, 'contacts:view') ? await serverGet<ContactPage>(`/v1/contacts?segment=${list.id}&limit=200`) : null;
  return <ListDetail key={`${list.id}-${list.updatedAt}-${members?.total}`} list={list} members={members} canEdit={can(session, 'segments:edit') && can(session, 'contacts:view')} />;
}
