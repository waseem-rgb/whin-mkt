import type { Metadata } from 'next';
import { getI18n } from '@/i18n/server';
import { redirect } from 'next/navigation';
import { SignInForm } from '@/components/auth-forms';
import { loadSession } from '@/lib/request-context';
import { safeNext } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** The tab title (also what screen readers hear when this page opens). */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: `${t('auth.signIn.title')} · ${t('meta.title')}` };
}

type Search = Promise<{ next?: string; email?: string; accepted?: string }>;

/** Step 1 of local sign-in: email and password (M00-04). Already signed in: straight on. */
export default async function SignInPage(props: { searchParams: Search }) {
  const search = await props.searchParams;
  if ((await loadSession()).status === 'signed-in') redirect(safeNext(search.next));
  return <SignInForm next={search.next} email={search.email} accepted={search.accepted} />;
}
