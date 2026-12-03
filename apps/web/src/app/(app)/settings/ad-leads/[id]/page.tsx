import '../../../leads/leads.css';
import { notFound } from 'next/navigation';
import { AdConnectionView } from '@/components/leads/ad-connection';
import { NoAccess } from '@/components/no-access';
import type { AdConnectionDetail } from '@/lib/ad-leads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One ad lead form connection (M08-06): its health and mapping. Another company's or brand's is "not found". */
export default async function AdConnectionPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const connection = await serverGet<AdConnectionDetail>(`/v1/ad-leads/connections/${encodeURIComponent(id)}`);
  if (!connection) notFound();
  return <AdConnectionView key={connection.id} connection={connection} preview={connection.preview} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
