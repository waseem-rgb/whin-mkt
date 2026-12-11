import { ErrorState } from '@whinora/whin-ui';
import { ApiKeys } from '@/components/connectors/api-keys';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { ApiKeysAnswer } from '@/lib/connectors';
import { can } from '@/lib/permissions';
import { loadSession, SERVER_API_URL, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → API keys (M22-09): integrations:manage makes, lists and revokes public API keys. */
export default async function ApiKeysPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'integrations:manage')) return <NoAccess session={session} titleAs="h2" />;
  const answer = await serverGet<ApiKeysAnswer>('/v1/api-keys');
  if (!answer) return <ErrorState title={t('settings.error.loadFailed')} />;
  const apiUrl = (process.env.API_PUBLIC_URL ?? SERVER_API_URL).replace(/\/$/, '');
  return <ApiKeys initial={answer} timeZone={session.company?.timeZone ?? 'UTC'} apiUrl={apiUrl} />;
}
