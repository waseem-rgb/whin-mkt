import '../content.css';
import './studio.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { ImagesTab } from '@/components/studio/images-tab';
import { VideosTab } from '@/components/studio/videos-tab';
import { BestContentTab } from '@/components/studio/best-content-tab';
import { ScoresTab } from '@/components/studio/scores-tab';
import { KitsTab } from '@/components/studio/kits-tab';
import { VariantsTab } from '@/components/studio/variants-tab';
import { VoicesTab } from '@/components/studio/voices-tab';
import { PiecesTab } from '@/components/studio/pieces-tab';
import { ProductsTab } from '@/components/studio/products-tab';
import { StudioHome } from '@/components/studio/studio-home';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import { type Media, type MediaSetup, type Piece, queryString, type KitSummary, type MemoryView, type ScoreModels, type StudioOverview, type VariantSetSummary } from '@/lib/studio';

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
  const [videos, voices, scripts, variants, readyPieces, memory, scores, kits] = await Promise.all([
    serverGet<{ items: Media[] }>('/v1/studio/media?kind=video'),
    serverGet<{ items: Media[] }>('/v1/studio/media?kind=voice'),
    serverGet<{ items: Piece[] }>('/v1/studio/pieces?kind=video_script'),
    serverGet<{ items: VariantSetSummary[] }>('/v1/studio/variants'),
    serverGet<{ items: Piece[] }>('/v1/studio/pieces?status=ready'),
    serverGet<MemoryView>('/v1/studio/memory'),
    serverGet<ScoreModels>('/v1/studio/scores'),
    serverGet<{ items: KitSummary[]; can: { make: boolean } }>('/v1/studio/kits'),
  ]);
  if (!overview || !setup) return <ErrorState title={t('studio.loadFailed')} />;
  const timeZone = session.company?.timeZone ?? 'UTC';
  return (
    <StudioHome
      initialTab={text('tab')}
      tabs={[
        { id: 'pieces', content: <PiecesTab overview={overview} pieces={pieces?.items ?? []} query={query} timeZone={timeZone} /> },
        { id: 'kits', content: <KitsTab overview={overview} items={kits?.items ?? []} canMake={kits?.can.make ?? false} timeZone={timeZone} /> },
        { id: 'products', content: <ProductsTab overview={overview} grouping={session.company?.numberFormat ?? 'international'} /> },
        { id: 'variants', content: <VariantsTab overview={overview} items={variants?.items ?? []} pieces={readyPieces?.items ?? []} timeZone={timeZone} /> },
        { id: 'memory', content: <BestContentTab view={memory} timeZone={timeZone} /> },
        { id: 'scores', content: <ScoresTab models={scores} timeZone={timeZone} /> },
        { id: 'images', content: <ImagesTab overview={overview} setup={setup} items={images?.items ?? []} timeZone={timeZone} /> },
        { id: 'videos', content: <VideosTab overview={overview} setup={setup} items={videos?.items ?? []} scripts={scripts?.items ?? []} images={images?.items ?? []} timeZone={timeZone} /> },
        { id: 'voices', content: <VoicesTab overview={overview} setup={setup} items={voices?.items ?? []} scripts={scripts?.items ?? []} timeZone={timeZone} /> },
      ]}
    />
  );
}
