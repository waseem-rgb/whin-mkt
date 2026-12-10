import '../leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { BusinessFinder } from '@/components/prospects/business-finder';
import { getI18n } from '@/i18n/server';
import type { PipelineSettings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import type { FinderStatus } from '@/lib/prospects';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Leads › Find businesses (M18-01, WD-230): campaigns:view opens it; campaigns:edit searches and saves. */
export default async function FindBusinessesRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('prospects.finder.failed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [status, settings, campaigns] = await Promise.all([
    serverGet<FinderStatus>('/v1/prospects/finder'),
    serverGet<PipelineSettings>('/v1/leads/settings'),
    serverGet<{ items: { id: string; name: string; brandId?: string | null; status?: string }[] }>('/v1/campaigns'),
  ]);
  if (!status || !settings) return <ErrorState title={t('prospects.finder.failed')} />;
  const brands = settings.brands.filter((brand) => session.brandIds === null || session.brandIds.includes(brand.id));
  return (
    <BusinessFinder
      status={status}
      brands={brands}
      campaigns={(campaigns?.items ?? []).filter((campaign) => campaign.status !== 'archived').map((campaign) => ({ id: campaign.id, name: campaign.name, brandId: campaign.brandId ?? null }))}
      members={settings.members.filter((member) => member.role !== 'viewer').map((member) => ({ id: member.id, name: member.name }))}
      userId={session.user.id}
    />
  );
}
