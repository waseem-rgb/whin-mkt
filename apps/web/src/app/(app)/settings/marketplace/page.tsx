import { ErrorState } from '@whinora/whin-ui';
import { Marketplace } from '@/components/connectors/marketplace';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { MarketplaceItem } from '@/lib/connectors';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Marketplace (M22-10): integrations:view browses; integrations:manage installs apps. */
export default async function MarketplacePage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'integrations:view')) return <NoAccess session={session} titleAs="h2" />;
  const answer = await serverGet<{ items: MarketplaceItem[] }>('/v1/marketplace');
  if (!answer) return <ErrorState title={t('settings.error.loadFailed')} />;
  return <Marketplace initial={answer.items} manage={can(session, 'integrations:manage')} />;
}
