import '../../content.css';
import { notFound } from 'next/navigation';
import { BrandKitEditor } from '@/components/content/brand-kit-editor';
import { NoAccess } from '@/components/no-access';
import type { BrandKitView, KitVersion } from '@/lib/content';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One brand's kit (M05-01): /content/brand-kit/<brandId> */
export default async function BrandKitPage(props: { params: Promise<{ brandId: string }> }) {
  const { brandId } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [view, versions] = await Promise.all([
    serverGet<BrandKitView>(`/v1/brand-kits/${encodeURIComponent(brandId)}`),
    serverGet<{ items: KitVersion[] }>(`/v1/brand-kits/${encodeURIComponent(brandId)}/versions`),
  ]);
  if (!view) notFound();
  return <BrandKitEditor key={`${view.brand.id}-${view.version}`} view={view} versions={versions?.items ?? []} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
