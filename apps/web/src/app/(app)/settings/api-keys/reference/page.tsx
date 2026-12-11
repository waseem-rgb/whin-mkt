import { ErrorState } from '@whinora/whin-ui';
import { ApiReference } from '@/components/connectors/api-keys';
import { getI18n } from '@/i18n/server';
import { loadSession, SERVER_API_URL } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → API keys → API reference (M22-09): the endpoints, their scopes and the rules. */
export default async function ApiReferencePage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const apiUrl = (process.env.API_PUBLIC_URL ?? SERVER_API_URL).replace(/\/$/, '');
  return <ApiReference apiUrl={apiUrl} />;
}
