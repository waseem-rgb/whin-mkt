import './personalise.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PersonalHome } from '@/components/personal/personal-home';
import { getI18n } from '@/i18n/server';
import type { Block, Ladder, LiveList, Offer, Results, OfferSlot, PersonalOptions, Placement, RecoOverview } from '@/lib/personal';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** M26 Personalise (campaigns:view): content blocks, offers, recommendations, pages, discounts, live content, results. */
export default async function PersonalisePage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('personal.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [options, blocks, offers, reco, placements, ladders, live, results] = await Promise.all([
    serverGet<PersonalOptions>('/v1/personal/options'),
    serverGet<{ items: Block[] }>('/v1/personal/blocks'),
    serverGet<{ items: Offer[]; slots: OfferSlot[] }>('/v1/personal/offers'),
    serverGet<RecoOverview>('/v1/personal/products'),
    serverGet<{ items: Placement[] }>('/v1/personal/placements'),
    serverGet<{ items: Ladder[] }>('/v1/personal/ladders'),
    serverGet<LiveList>('/v1/personal/live'),
    serverGet<Results>('/v1/personal/results'),
  ]);
  if (!options || !blocks || !offers || !reco || !placements || !ladders || !live || !results) return <ErrorState title={t('personal.loadFailed')} />;
  return <PersonalHome data={{ options, blocks: blocks.items, offers, reco, placements: placements.items, ladders: ladders.items, live, results }} initialTab={query.tab} />;
}
