import '../../campaigns.css';
import { ErrorState } from '@whinora/whin-ui';
import { notFound } from 'next/navigation';
import { CampaignWizard } from '@/components/campaigns/campaign-wizard';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { Campaign, CampaignOptions } from '@/lib/campaigns';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Edit a campaign in the same four steps (M04-01). */
export default async function EditCampaignPage(props: { params: Promise<{ id: string }> }) {
  const [{ id }, { t }, result] = await Promise.all([props.params, getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('campaigns.loadFailed')} />;
  if (!can(result.session, 'campaigns:edit')) return <NoAccess session={result.session} />;
  const [campaign, options] = await Promise.all([serverGet<Campaign>(`/v1/campaigns/${encodeURIComponent(id)}`), serverGet<CampaignOptions>(`/v1/campaigns/options?campaign=${encodeURIComponent(id)}`)]);
  if (!campaign) notFound();
  if (!options) return <ErrorState title={t('campaigns.loadFailed')} />;
  return <CampaignWizard key={`${campaign.id}-${campaign.updatedAt}`} options={options} campaign={campaign} />;
}
