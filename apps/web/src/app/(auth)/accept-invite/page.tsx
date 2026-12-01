import type { Metadata } from 'next';
import { getI18n } from '@/i18n/server';
import { AcceptInviteForm } from '@/components/auth-forms';

export const dynamic = 'force-dynamic';

/** The tab title (also what screen readers hear when this page opens). */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: `${t('auth.invite.title')} · ${t('meta.title')}` };
}

/** The link in an invitation email: set your name and password, then sign in (M00-04). */
export default async function AcceptInvitePage(props: { searchParams: Promise<{ token?: string }> }) {
  const search = await props.searchParams;
  return <AcceptInviteForm token={search.token ?? ''} />;
}
