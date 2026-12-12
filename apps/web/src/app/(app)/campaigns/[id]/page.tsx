import '../campaigns.css';
// M27: the A/B tab shows what a test's numbers say (styles shared with the Experiments page).
import '../../experiments/experiments.css';
import { notFound } from 'next/navigation';
import { CampaignRecord } from '@/components/campaigns/campaign-record';
import { NoAccess } from '@/components/no-access';
import { type Campaign, RECORD_TABS, type RecordTab } from '@/lib/campaigns';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One campaign (M04-01): /campaigns/<id>?tab=activities|abTests|audience|assets|log */
export default async function CampaignPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, query] = await Promise.all([props.params, props.searchParams]);
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  if (!can(result.session, 'campaigns:view')) return <NoAccess session={result.session} />;
  const campaign = await serverGet<Campaign>(`/v1/campaigns/${encodeURIComponent(id)}`);
  if (!campaign) notFound();
  const tab = (RECORD_TABS as readonly string[]).includes(query.tab as string) ? (query.tab as RecordTab) : 'activities';
  return <CampaignRecord key={`${campaign.id}-${campaign.updatedAt}`} campaign={campaign} tab={tab} userId={result.session.user.id} />;
}
