import '../content.css';
import { ErrorState } from '@whinora/whin-ui';
import { BrandKitsList } from '@/components/content/brand-kits-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { BrandKitSummary } from '@/lib/content';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Brand kits (M05-01): every brand this person may see. */
export default async function BrandKitsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('content.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const list = await serverGet<{ items: BrandKitSummary[] }>('/v1/brand-kits');
  if (!list) return <ErrorState title={t('content.loadFailed')} />;
  return <BrandKitsList items={list.items} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
