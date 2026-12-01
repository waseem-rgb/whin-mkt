import type { Metadata } from 'next';
import { getI18n } from '@/i18n/server';
import { CodeForm } from '@/components/auth-forms';

export const dynamic = 'force-dynamic';

/** The tab title (also what screen readers hear when this page opens). */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: `${t('auth.code.title')} · ${t('meta.title')}` };
}

/** Step 2 of local sign-in: the 6-digit code sent by email (M00-04). */
export default async function SignInCodePage(props: { searchParams: Promise<{ next?: string }> }) {
  const search = await props.searchParams;
  return <CodeForm next={search.next} />;
}
