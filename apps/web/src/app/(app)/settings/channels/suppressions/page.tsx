import '../../../campaigns/sends/sends.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { SuppressionList } from '@/components/sends/suppression-list';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { SuppressionPage } from '@/lib/sends';

export const dynamic = 'force-dynamic';

/**
 * Settings › Channels › Suppression list (M06-04): channels:view reads (addresses masked without
 * contacts:view), contacts:edit adds, Owners and Marketing managers lift with a reason.
 */
export default async function SuppressionsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'channels:view')) return <NoAccess session={session} titleAs="h2" />;
  const [first, brands] = await Promise.all([serverGet<SuppressionPage>('/v1/email/suppressions?state=active'), serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands')]);
  if (!first || !brands) return <ErrorState title={t('settings.error.loadFailed')} />;
  return (
    <SuppressionList
      first={first}
      brands={brands.items.filter((brand) => brand.status === 'active').map(({ id, name }) => ({ id, name }))}
      agency={session.brandIds !== null && session.brandIds !== undefined}
      timeZone={session.company?.timeZone ?? 'UTC'}
      grouping={session.company?.numberFormat ?? 'international'}
    />
  );
}
