import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SignUpConfirmForm } from '@/components/account-forms';
import { getI18n } from '@/i18n/server';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: `${t('account.confirm.title')} · ${t('meta.title')}` };
}

/** M00-11: the 6-digit code from the email creates the company. */
export default async function SignUpConfirmPage(props: { searchParams: Promise<{ id?: string }> }) {
  if (!(await serverGet('/v1/sign-up'))) notFound();
  const search = await props.searchParams;
  return <SignUpConfirmForm signUpId={search.id ?? ''} />;
}
