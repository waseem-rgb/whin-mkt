import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SignUpClosed, type SignUpCountry, SignUpForm } from '@/components/account-forms';
import { getI18n } from '@/i18n/server';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: `${t('account.signUp.title')} · ${t('meta.title')}` };
}

/** M00-11: a company signs up on its own. Off (SIGNUP_ENABLED=false): not found. */
export default async function SignUpPage() {
  const options = await serverGet<{ countries: SignUpCountry[] }>('/v1/sign-up');
  if (!options) {
    // Hosted test site: the platform admin closed sign-up; say so (elsewhere sign-up off is "not found").
    const status = await serverGet<{ open: boolean; pilotMode: boolean }>('/v1/sign-up/status');
    if (status && !status.open && status.pilotMode) return <SignUpClosed />;
    notFound();
  }
  return <SignUpForm countries={options.countries} />;
}
