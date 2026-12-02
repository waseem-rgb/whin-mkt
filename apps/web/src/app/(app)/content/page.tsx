import './content.css';
import { ErrorState } from '@whinora/whin-ui';
import { AssetLibrary } from '@/components/content/asset-library';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { ASSET_QUERY_KEYS, type AssetList, type AssetQuery, assetQueryString, type Folder } from '@/lib/content';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Content & assets (M05-02): /content?q=&tag=&type=&brand=&folder=&status= */
export default async function ContentPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, result, params] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('content.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const query: AssetQuery = {};
  for (const key of ASSET_QUERY_KEYS) if (typeof params[key] === 'string' && params[key]) query[key] = params[key] as string;
  const [list, folders, brands] = await Promise.all([
    serverGet<AssetList>(`/v1/assets${assetQueryString(query)}`),
    serverGet<{ items: Folder[]; canManage: boolean; canCreate: boolean }>('/v1/asset-folders'),
    serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands'),
  ]);
  const scoped = session.brandIds;
  return (
    <AssetLibrary
      list={list}
      folders={folders?.items ?? []}
      canManageFolders={folders?.canManage ?? false}
      canCreateFolders={folders?.canCreate ?? false}
      brands={(brands?.items ?? []).filter((brand) => brand.status === 'active' && (scoped === null || scoped.includes(brand.id))).map((brand) => ({ id: brand.id, name: brand.name }))}
      brandScoped={scoped !== null}
      query={query}
    />
  );
}
