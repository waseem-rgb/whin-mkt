import { HomeHero } from '@whinora/whin-ui';
import { HomeTopApps } from '@/components/home-top-apps';
import { readHealth, SampleFigures, SystemStatus } from '@/components/system-status';
import { getI18n } from '@/i18n/server';

export const dynamic = 'force-dynamic';

// Home (handbook §6): the hero, then Top apps (your Favourites). The system status and sample
// figures stay until real Home figures arrive (M10-01).
export default async function HomePage() {
  const [{ t }, health] = await Promise.all([getI18n(), readHealth()]);
  return (
    <>
      <HomeHero eyebrow={t('home.eyebrow')} title={t('home.title')} summary={t('home.summary')} />
      <HomeTopApps />
      <SystemStatus t={t} api={health.api} database={health.database} />
      <SampleFigures t={t} />
    </>
  );
}
