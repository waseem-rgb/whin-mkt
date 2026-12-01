import { PageHeader } from '@whinora/whin-ui';
import { LanguageSwitch } from '@/components/language-switch';
import { readHealth, SampleFigures, SystemStatus } from '@/components/system-status';
import { getI18n } from '@/i18n/server';

export const dynamic = 'force-dynamic';

// Skeleton home: proves the web app, the WHIN design kit, the API, the database and the three
// languages work together. The real Home (hero + Top apps) replaces it in M00-03.
export default async function HomePage() {
  const [{ t }, health] = await Promise.all([getI18n(), readHealth()]);
  return (
    <main className="mkt-skeleton">
      <PageHeader title={t('meta.title')} subtitle={t('system.subtitle')} actions={<LanguageSwitch />} />
      <SystemStatus t={t} api={health.api} database={health.database} />
      <SampleFigures t={t} />
    </main>
  );
}
