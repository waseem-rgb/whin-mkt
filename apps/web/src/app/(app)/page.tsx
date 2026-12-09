import './analytics/analytics.css';
import './agents/agents.css';
import { ErrorState, HomeHero } from '@whinora/whin-ui';
import { HomeFiguresCard } from '@/components/analytics/home-figures';
import { HomeProposals } from '@/components/autopilot/home-proposals';
import { HomeTopApps } from '@/components/home-top-apps';
import { readHealth, SystemStatus } from '@/components/system-status';
import { getI18n } from '@/i18n/server';
import type { HomeFigures } from '@/lib/analytics';
import type { AutopilotView, ModeInfo } from '@/lib/autopilot';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

// Home (handbook §6): the hero, then (in Autopilot mode, M17-01) the agents' proposals, then Top apps (your Favourites), then the key figures (M10-01) for
// the last 30 days with the change against the 30 days before. The system status stays below.
export default async function HomePage() {
  const [{ t }, health, inbox, session] = await Promise.all([getI18n(), readHealth(), serverGet<{ count: number }>('/v1/inbox/count'), loadSession()]);
  const signedIn = session.status === 'signed-in' ? session.session : null;
  const figures = signedIn && can(signedIn, 'analytics:view') ? await serverGet<HomeFigures>('/v1/analytics/home') : null;
  // M17-01: in Autopilot mode (the person's own, else the company default) Home leads with the agents' proposals.
  const mode = signedIn?.company ? await serverGet<ModeInfo>('/v1/autopilot/mode') : null;
  const wantsProposals = mode?.mode === 'autopilot' && !!signedIn && can(signedIn, 'autopilot:view');
  const autopilot = wantsProposals ? await serverGet<AutopilotView>('/v1/autopilot') : null;
  // QA-18: something this person may see could not be loaded: say so (it used to just disappear).
  const wantsFigures = !!signedIn && can(signedIn, 'analytics:view');
  const loadFailed = (wantsFigures && !figures) || (wantsProposals && !autopilot) || (!!signedIn?.company && !mode);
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
      {loadFailed && <ErrorState title={t('home.loadFailed')} />}
      {autopilot && <HomeProposals view={autopilot} timeZone={signedIn?.company?.timeZone ?? 'UTC'} />}
      <HomeTopApps />
      {figures && <HomeFiguresCard first={figures} grouping={signedIn?.company?.numberFormat ?? 'international'} />}
      <SystemStatus t={t} api={health.api} database={health.database} />
    </>
  );
}
