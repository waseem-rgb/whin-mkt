import '../content.css';
import './studio.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { ImagesTab } from '@/components/studio/images-tab';
import { PiecesTab } from '@/components/studio/pieces-tab';
import { ProductsTab } from '@/components/studio/products-tab';
import { StudioHome } from '@/components/studio/studio-home';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import { type Media, type MediaSetup, type Piece, queryString, type StudioOverview } from '@/lib/studio';

export const dynamic = 'force-dynamic';

/** M23 Content Studio (content:view): /content/studio?tab=&kind=&status= */
export default async function StudioPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, result, params] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('studio.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const text = (key: string) => (typeof params[key] === 'string' ? (params[key] as string) : undefined);
  const query = { kind: text('kind'), status: text('status') };
  const [overview, pieces, setup, images] = await Promise.all([
    serverGet<StudioOverview>('/v1/studio'),
    serverGet<{ items: Piece[] }>(`/v1/studio/pieces${queryString(query)}`),
    serverGet<MediaSetup>('/v1/studio/media/setup'),
    serverGet<{ items: Media[] }>('/v1/studio/media?kind=image'),
  ]);
  if (!overview || !setup) return <ErrorState title={t('studio.loadFailed')} />;
  const timeZone = session.company?.timeZone ?? 'UTC';
  return (
    <StudioHome
      initialTab={text('tab')}
      tabs={[
        { id: 'pieces', content: <PiecesTab overview={overview} pieces={pieces?.items ?? []} query={query} timeZone={timeZone} /> },
        { id: 'products', content: <ProductsTab overview={overview} grouping={session.company?.numberFormat ?? 'international'} /> },
        { id: 'images', content: <ImagesTab overview={overview} setup={setup} items={images?.items ?? []} timeZone={timeZone} /> },
      ]}
    />
  );
}
