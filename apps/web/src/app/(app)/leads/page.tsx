import './leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { LeadInbox } from '@/components/leads/lead-inbox';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { LeadList, PipelineSettings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** The lead inbox (M08-09): campaigns:view reads (masked without contacts:view); contacts:edit assigns and uploads. */
export default async function LeadsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('leads.failed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [list, settings, campaigns, passports, proofs, quality] = await Promise.all([
    serverGet<LeadList>('/v1/leads'),
    serverGet<PipelineSettings>('/v1/leads/settings'),
    serverGet<{ items: { id: string; name: string }[] }>('/v1/campaigns'),
    serverGet<{ missing: number }>('/v1/lead-passports'),
    can(session, 'contacts:view') ? serverGet<{ pending: number }>('/v1/lead-proofs') : Promise.resolve(null),
    serverGet<{ queue: unknown[] }>('/v1/lead-quality'),
  ]);
  if (!list || !settings) return <ErrorState title={t('leads.failed')} />;
  return (
    <LeadInbox
      initial={list}
      settings={settings}
      campaigns={(campaigns?.items ?? []).map((campaign) => ({ id: campaign.id, name: campaign.name }))}
      canAi={can(session, 'agents:use')}
      canRoi={can(session, 'analytics:view')}
      passportsMissing={passports?.missing ?? 0}
      proofsPending={proofs?.pending ?? 0}
      qualityPending={quality?.queue.length ?? 0}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
