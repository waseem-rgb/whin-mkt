import '../../../leads/leads.css';
import { notFound } from 'next/navigation';
import { SiteConnectionView } from '@/components/leads/site-connection';
import { NoAccess } from '@/components/no-access';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { SiteConnectionDetail } from '@/lib/site-leads';

export const dynamic = 'force-dynamic';

/** One lead site connection (M08-07): its health, paste box and CSV. Another company's or brand's is "not found". */
export default async function SiteConnectionPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const connection = await serverGet<SiteConnectionDetail>(`/v1/site-leads/connections/${encodeURIComponent(id)}`);
  if (!connection) notFound();
  return <SiteConnectionView key={connection.id} connection={connection} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
