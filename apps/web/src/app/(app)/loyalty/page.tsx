import './loyalty.css';
import { ErrorState } from '@whinora/whin-ui';
import { LoyaltyHome } from '@/components/loyalty/loyalty-home';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { LoyaltyOverview, MemberRow, ReferralReport } from '@/lib/loyalty';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/**
 * Loyalty & referrals (M15): loyalty:view reads; members' names and balances need contacts:view;
 * loyalty:edit / loyalty:manage change things (the API decides; `can` only hides buttons).
 */
export default async function LoyaltyPage(props: { searchParams: Promise<{ member?: string }> }) {
  const [{ t }, result, { member }] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('loyalty.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'loyalty:view')) return <NoAccess session={session} />;
  const overview = await serverGet<LoyaltyOverview>('/v1/loyalty');
  if (!overview) return <ErrorState title={t('loyalty.loadFailed')} />;
  const [members, referrals] = await Promise.all([
    overview.programme && can(session, 'contacts:view') ? serverGet<{ items: MemberRow[] }>('/v1/loyalty/members') : Promise.resolve(null),
    overview.programme ? serverGet<ReferralReport>('/v1/loyalty/referrals') : Promise.resolve(null),
  ]);
  return (
    <LoyaltyHome
      overview={overview}
      members={members?.items ?? null}
      referrals={referrals}
      grouping={session.company?.numberFormat ?? 'international'}
      openMember={typeof member === 'string' && /^[0-9a-f-]{36}$/.test(member) ? member : null}
    />
  );
}
