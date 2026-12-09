import './shell.css';
import { ErrorState } from '@whinora/whin-ui';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { CompanyChoice } from '@/components/page-states';
import { COMPANY_META } from '@/lib/api-client';
import { getI18n } from '@/i18n/server';
import { currentTheme } from '@/lib/appearance-server';
import { currentPath, loadSession, seenByProxy, serverGet } from '@/lib/request-context';

// Every app page sits in the WHIN shell (header, Menu, phone tab bar) and needs a session (M00-04):
// without one, sign in first and come back. Sign-in pages live outside this group, in (auth).
// The Inbox count (M00-08) comes from the Inbox API; the shell asks again on every page.
export default async function AppLayout({ children }: { children: ReactNode }) {
  // CW-7: a missing /_next/ file (also on a brand's own domain) answers 404 at once.
  if (!(await seenByProxy())) notFound();
  const [result, theme] = await Promise.all([loadSession(), currentTheme()]);
  if (result.status === 'signed-out') {
    const path = await currentPath();
    redirect(path === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(path)}`);
  }
  if (result.status === 'company-disabled') {
    const { t } = await getI18n();
    return (
      <main className="page" id="main">
        <ErrorState titleAs="h1" title={t('shell.companyDisabledTitle')} text={t('shell.companyDisabledText')} />
      </main>
    );
  }
  if (result.status === 'unreachable') {
    const { t } = await getI18n();
    return (
      <main className="page" id="main">
        <ErrorState titleAs="h1" title={t('shell.unreachableTitle')} text={t('shell.unreachableText')} />
      </main>
    );
  }
  const session = result.session;
  // R1 CW-1: the person left the company the session had open; they choose another explicitly.
  if (!session.company && session.companies.length > 0) return <CompanyChoice companies={session.companies} />;
  const inbox = await serverGet<{ count: number }>('/v1/inbox/count');
  return (
    <AppShell theme={theme} session={session} inboxCount={inbox?.count ?? 0}>
      {/* R1 CW-1: the company this page is loaded for; the API client sends it with every call. */}
      <meta name={COMPANY_META} content={session.company?.id ?? ''} />
      {children}
    </AppShell>
  );
}
