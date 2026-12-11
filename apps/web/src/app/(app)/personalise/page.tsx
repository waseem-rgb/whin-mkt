import './personalise.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PersonalHome } from '@/components/personal/personal-home';
import { getI18n } from '@/i18n/server';
import type { Block, Offer, OfferSlot, PersonalOptions } from '@/lib/personal';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** M26 Personalise (campaigns:view): content blocks, offers, recommendations, pages, discounts, live content, results. */
export default async function PersonalisePage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('personal.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [options, blocks, offers] = await Promise.all([
    serverGet<PersonalOptions>('/v1/personal/options'),
    serverGet<{ items: Block[] }>('/v1/personal/blocks'),
    serverGet<{ items: Offer[]; slots: OfferSlot[] }>('/v1/personal/offers'),
  ]);
  if (!options || !blocks || !offers) return <ErrorState title={t('personal.loadFailed')} />;
  return <PersonalHome data={{ options, blocks: blocks.items, offers }} initialTab={query.tab} />;
}
