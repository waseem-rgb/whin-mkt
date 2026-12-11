import '../contacts.css';
import { ErrorState } from '@whinora/whin-ui';
import { MatchesList } from '@/components/identity/matches-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { MatchesPage } from '@/lib/identity';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Audience › Possible matches (M21-03). */
export default async function PossibleMatchesPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('contacts.loadFailed')} />;
  if (!can(result.session, 'contacts:view')) return <NoAccess session={result.session} />;
  const page = await serverGet<MatchesPage>('/v1/identity/matches');
  if (!page) return <ErrorState title={t('contacts.loadFailed')} />;
  return <MatchesList page={page} timeZone={result.session.company?.timeZone ?? 'UTC'} />;
}
