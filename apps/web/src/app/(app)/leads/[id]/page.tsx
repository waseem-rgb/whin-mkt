import '../leads.css';
import { notFound } from 'next/navigation';
import { LeadDetailView } from '@/components/leads/lead-detail';
import { NoAccess } from '@/components/no-access';
import type { LeadDetail, PipelineSettings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One lead (M08-05): another company's or brand's lead is "not found". */
export default async function LeadPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [lead, settings] = await Promise.all([serverGet<LeadDetail>(`/v1/leads/${encodeURIComponent(id)}`), serverGet<PipelineSettings>('/v1/leads/settings')]);
  if (!lead) notFound();
  return (
    <LeadDetailView
      key={lead.id}
      lead={lead}
      members={(settings?.members ?? []).map((member) => ({ id: member.id, name: member.name }))}
      canAi={can(session, 'agents:use')}
      canSend={can(session, 'sends:send')}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
