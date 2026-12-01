import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/account-forms';
import { getI18n } from '@/i18n/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: `${t('account.reset.title')} · ${t('meta.title')}` };
}

/** M00-11: the emailed link (30 minutes, once): choose a new password. */
export default async function ResetPasswordPage(props: { searchParams: Promise<{ token?: string }> }) {
  const search = await props.searchParams;
  return <ResetPasswordForm token={search.token ?? ''} />;
}
