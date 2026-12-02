import '../campaigns.css';
import { ErrorState } from '@whinora/whin-ui';
import { CampaignWizard } from '@/components/campaigns/campaign-wizard';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { CampaignOptions } from '@/lib/campaigns';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Guided create (M04-01): Goal → Audience → Message → Schedule & budget. */
export default async function NewCampaignPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('campaigns.loadFailed')} />;
  if (!can(result.session, 'campaigns:edit')) return <NoAccess session={result.session} />;
  const options = await serverGet<CampaignOptions>('/v1/campaigns/options');
  if (!options) return <ErrorState title={t('campaigns.loadFailed')} />;
  return <CampaignWizard options={options} />;
}
