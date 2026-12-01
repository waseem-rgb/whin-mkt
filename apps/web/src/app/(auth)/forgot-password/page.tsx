import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/account-forms';
import { getI18n } from '@/i18n/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: `${t('account.forgot.title')} · ${t('meta.title')}` };
}

/** M00-11: ask for a password reset link. */
export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
