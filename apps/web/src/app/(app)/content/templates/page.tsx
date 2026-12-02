import '../content.css';
import './templates.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { TemplatesGallery } from '@/components/templates/templates-gallery';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import { type StarterList, TEMPLATE_QUERY_KEYS, type TemplateList, type TemplateQuery, templateQueryString } from '@/lib/templates';

export const dynamic = 'force-dynamic';

/** Templates (M05-03): /content/templates?tab=starters&channel=&language=&status=&season=&q= */
export default async function TemplatesPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, result, params] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('templates.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const query: TemplateQuery = {};
  for (const key of TEMPLATE_QUERY_KEYS) if (typeof params[key] === 'string' && params[key]) query[key] = params[key] as string;
  const { tab: _tab, ...filters } = query;
  const starters = query.tab === 'starters';
  const [list, starterList, brands, settings] = await Promise.all([
    serverGet<TemplateList>(`/v1/templates${templateQueryString(starters ? {} : filters)}`),
    starters ? serverGet<StarterList>(`/v1/templates/starters${templateQueryString(filters)}`) : Promise.resolve(null),
    serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands'),
    serverGet<{ approvedOnly: boolean; canEdit: boolean }>('/v1/content-settings'),
  ]);
  const scoped = session.brandIds;
  return (
    <TemplatesGallery
      list={list}
      starters={starterList}
      brands={(brands?.items ?? []).filter((brand) => brand.status === 'active' && (scoped === null || scoped.includes(brand.id))).map((brand) => ({ id: brand.id, name: brand.name }))}
      query={query}
      settings={settings}
      canDraft={can(session, 'content:edit') && can(session, 'agents:use')}
    />
  );
}
