import '@/components/ads/ads.css';
import { ErrorState } from '@whinora/whin-ui';
import { AdsHome, type AdsTab } from '@/components/ads/ads-home';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { AccountsAnswer, AudiencesAnswer, CampaignsAnswer, ConversionsAnswer, PacingAnswer } from '@/lib/ads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ads (M13): campaigns, pacing, audiences, conversions and accounts. campaigns:view opens it; audiences need segments:view; pacing budget:view. */
export default async function AdsRoute(props: { searchParams: Promise<{ tab?: string; connected?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('ads.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [accounts, campaigns, audiences, conversions, pacing] = await Promise.all([
    serverGet<AccountsAnswer>('/v1/ads/accounts'),
    serverGet<CampaignsAnswer>('/v1/ads/campaigns'),
    can(session, 'segments:view') ? serverGet<AudiencesAnswer>('/v1/ads/audiences') : Promise.resolve(null),
    serverGet<ConversionsAnswer>('/v1/ads/conversions'),
    can(session, 'budget:view') ? serverGet<PacingAnswer>('/v1/ads/pacing') : Promise.resolve(null),
  ]);
  if (!accounts || !campaigns) return <ErrorState title={t('ads.loadFailed')} />;
  const connected = query.connected && UUID.test(query.connected) ? query.connected : null;
  const tab: AdsTab =
    query.tab === 'accounts' || connected
      ? 'accounts'
      : query.tab === 'audiences' && audiences
        ? 'audiences'
        : query.tab === 'conversions' && conversions
          ? 'conversions'
          : query.tab === 'pacing' && pacing
            ? 'pacing'
            : 'campaigns';
  const company = session.company;
  return (
    <AdsHome
      key={tab}
      tab={tab}
      accounts={accounts}
      campaigns={campaigns}
      audiences={audiences}
      conversions={conversions}
      pacing={pacing}
      connected={connected}
      currency={company?.currency ?? 'INR'}
      country={company?.country ?? 'IN'}
      timeZone={company?.timeZone ?? 'UTC'}
      grouping={company?.numberFormat ?? 'international'}
    />
  );
}
