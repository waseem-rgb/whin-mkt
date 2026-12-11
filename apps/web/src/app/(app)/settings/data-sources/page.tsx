import { ErrorState } from '@whinora/whin-ui';
import { DataSources, type DataSourcesAnswer } from '@/components/cdp/data-sources';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, SERVER_API_URL, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Data sources (M21-01): the Events API's sources and write keys. integrations:view reads; integrations:manage changes. */
export default async function DataSourcesPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'integrations:view')) return <NoAccess session={session} titleAs="h2" />;
  const [answer, brands] = await Promise.all([
    serverGet<DataSourcesAnswer>('/v1/cdp/sources'),
    serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands'),
  ]);
  if (!answer) return <ErrorState title={t('cdp.sources.loadFailed')} />;
  // Servers and apps call the API itself; the website SDK may also use the web app's /api address.
  const endpoint = `${(process.env.API_PUBLIC_URL ?? SERVER_API_URL).replace(/\/$/, '')}/v1/public/cdp/batch`;
  // M21-02: a website loads the SDK file from this web app and sends through its /api address.
  const webOrigin = (process.env.WEB_ORIGIN ?? 'http://localhost:3200').replace(/\/$/, '');
  return (
    <DataSources
      browser={{ sdkUrl: `${webOrigin}/sdk/whin-cdp.js`, endpoint: `${webOrigin}/api/v1/public/cdp/batch` }}
      initial={answer}
      brands={(brands?.items ?? []).filter((brand) => brand.status === 'active').map(({ id, name }) => ({ id, name }))}
      timeZone={session.company?.timeZone ?? 'UTC'}
      endpoint={endpoint}
    />
  );
}
