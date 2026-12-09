import '../(app)/shell.css';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { PlatformAuthenticator } from '@/components/platform/platform-authenticator';
import { currentTheme } from '@/lib/appearance-server';
import { platformAuthenticator } from '@/lib/platform-server';
import { currentPath, loadSession, seenByProxy } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

// Hosted test site: the platform admin portal (admin.mkt… sends people here). Platform admins only
// (PLATFORM_ADMIN_EMAILS, checked by the API): everyone else gets "not found".
export default async function PlatformLayout({ children }: { children: ReactNode }) {
  if (!(await seenByProxy())) notFound();
  const [result, theme] = await Promise.all([loadSession(), currentTheme()]);
  if (result.status === 'signed-out') redirect(`/sign-in?next=${encodeURIComponent(await currentPath())}`);
  if (result.status !== 'signed-in' || !result.session.platformAdmin) notFound();
  // On top of the emailed code: the authenticator app, set up on the first visit, then once per session.
  const authenticator = await platformAuthenticator();
  if (!authenticator) notFound();
  return (
    <AppShell theme={theme} session={result.session}>
      {authenticator.verified ? children : <PlatformAuthenticator enrolled={authenticator.enrolled} />}
    </AppShell>
  );
}
