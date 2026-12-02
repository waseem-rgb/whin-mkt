import './campaigns.css';
import '../audience/contacts.css';
import { ErrorState } from '@whinora/whin-ui';
import { CampaignsList } from '@/components/campaigns/campaigns-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { type CampaignQuery, type CampaignSummary, QUERY_KEYS, queryString, type SavedView } from '@/lib/campaigns';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Campaigns (M04-06): /campaigns?q=&status=&channel=&brand=&plan=&owner=&from=&to= */
export default async function CampaignsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, result, params] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('campaigns.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const query: CampaignQuery = {};
  for (const key of QUERY_KEYS) if (typeof params[key] === 'string' && params[key]) query[key] = params[key] as string;
  const [page, views, plans, brands] = await Promise.all([
    serverGet<{ items: CampaignSummary[] }>(`/v1/campaigns${queryString(query)}`),
    serverGet<{ items: SavedView[] }>('/v1/campaigns/views'),
    can(session, 'plan:view') ? serverGet<{ items: { id: string; name: string }[] }>('/v1/plans') : Promise.resolve(null),
    serverGet<{ items: { id: string; name: string }[] }>('/v1/brands'),
  ]);
  const scoped = session.brandIds;
  return (
    <CampaignsList
      items={page?.items ?? null}
      query={query}
      views={views?.items ?? []}
      plans={(plans?.items ?? []).map((plan) => ({ id: plan.id, name: plan.name }))}
      brands={(brands?.items ?? []).filter((brand) => scoped === null || scoped.includes(brand.id)).map((brand) => ({ id: brand.id, name: brand.name }))}
      canEdit={can(session, 'campaigns:edit')}
      grouping={session.company?.numberFormat ?? 'international'}
    />
  );
}
