import '../../content.css';
import { notFound } from 'next/navigation';
import { AssetDetailView } from '@/components/content/asset-detail';
import { NoAccess } from '@/components/no-access';
import type { AssetDetail, Folder } from '@/lib/content';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One asset (M05-02): /content/assets/<id> */
export default async function AssetPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [asset, folders, brands] = await Promise.all([
    serverGet<AssetDetail>(`/v1/assets/${encodeURIComponent(id)}`),
    serverGet<{ items: Folder[] }>('/v1/asset-folders'),
    serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands'),
  ]);
  if (!asset) notFound();
  const scoped = session.brandIds;
  return (
    <AssetDetailView
      key={`${asset.id}-${asset.updatedAt}`}
      asset={asset}
      folders={folders?.items ?? []}
      brands={(brands?.items ?? []).filter((brand) => brand.status === 'active' && (scoped === null || scoped.includes(brand.id))).map((brand) => ({ id: brand.id, name: brand.name }))}
      brandScoped={scoped !== null}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
