import { HomeHero } from '@whinora/whin-ui';
import { HomeTopApps } from '@/components/home-top-apps';
import { readHealth, SampleFigures, SystemStatus } from '@/components/system-status';
import { getI18n } from '@/i18n/server';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

// Home (handbook §6): the hero, then Top apps (your Favourites). The system status and sample
// figures stay until real Home figures arrive (M10-01).
export default async function HomePage() {
  const [{ t }, health, inbox] = await Promise.all([getI18n(), readHealth(), serverGet<{ count: number }>('/v1/inbox/count')]);
  return (
    <>
      <HomeHero
        eyebrow={t('home.eyebrow')}
        title={t('home.title')}
        summary={t('home.summary')}
        // M00-08: "Waiting for you 3", a link to the Inbox (as WHIN-Finance's Home). A plain link: a
        // server page cannot hand Next's Link to this client component.
        count={inbox ? { label: t('inbox.waitingForYou'), value: inbox.count, href: '/inbox' } : undefined}
      />
      <HomeTopApps />
      <SystemStatus t={t} api={health.api} database={health.database} />
      <SampleFigures t={t} />
    </>
  );
}
