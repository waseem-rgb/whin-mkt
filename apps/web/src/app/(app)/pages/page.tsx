import './pages.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PagesHome } from '@/components/pages/pages-home';
import { getI18n } from '@/i18n/server';
import type { DomainView, PageSummary, PagesOptions, PopupSummary } from '@/lib/pages';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

const TABS = ['pages', 'popups', 'domains', 'script'] as const;

/** Landing pages (M08-02, M08-03): content:view reads; content:edit makes and changes (Agency: their brands). */
export default async function LandingPagesPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('pages.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [pages, popups, domains, options] = await Promise.all([
    serverGet<{ items: PageSummary[] }>('/v1/pages'),
    serverGet<{ items: PopupSummary[] }>('/v1/popups'),
    serverGet<{ items: DomainView[]; cnameTarget: string }>('/v1/pages-domains'),
    serverGet<PagesOptions>('/v1/pages/options'),
  ]);
  if (!pages || !popups || !domains || !options) return <ErrorState title={t('pages.loadFailed')} />;
  const tab = (TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as (typeof TABS)[number]) : 'pages';
  return <PagesHome key={tab} tab={tab} pages={pages.items} popups={popups.items} domains={domains} options={options} canEdit={can(session, 'content:edit')} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
