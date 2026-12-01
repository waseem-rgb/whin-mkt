import './shell.css';
import { ErrorState } from '@whinora/whin-ui';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { getI18n } from '@/i18n/server';
import { currentTheme } from '@/lib/appearance-server';
import { currentPath, loadSession, serverGet } from '@/lib/request-context';

// Every app page sits in the WHIN shell (header, Menu, phone tab bar) and needs a session (M00-04):
// without one, sign in first and come back. Sign-in pages live outside this group, in (auth).
// The Inbox count (M00-08) comes from the Inbox API; the shell asks again on every page.
export default async function AppLayout({ children }: { children: ReactNode }) {
  const [result, theme] = await Promise.all([loadSession(), currentTheme()]);
  if (result.status === 'signed-out') {
    const path = await currentPath();
    redirect(path === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(path)}`);
  }
  if (result.status === 'unreachable') {
    const { t } = await getI18n();
    return (
      <main className="page" id="main">
        <ErrorState titleAs="h1" title={t('shell.unreachableTitle')} text={t('shell.unreachableText')} />
      </main>
    );
  }
  const inbox = await serverGet<{ count: number }>('/v1/inbox/count');
  return (
    <AppShell theme={theme} session={result.session} inboxCount={inbox?.count ?? 0}>
      {children}
    </AppShell>
  );
}
