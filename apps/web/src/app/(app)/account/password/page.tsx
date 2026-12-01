import '../../../(auth)/auth.css';
import '../account.css';
import { PageHeader } from '@whinora/whin-ui';
import type { Metadata } from 'next';
import { ChangePasswordForm } from '@/components/account-forms';
import { getI18n } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: `${t('account.change.title')} · ${t('meta.title')}` };
}

/** M00-11: the signed-in person changes their own password (avatar menu). */
export default async function ChangePasswordPage() {
  const { t } = await getI18n();
  return (
    <div className="account-page">
      <PageHeader title={t('account.change.title')} />
      <ChangePasswordForm />
    </div>
  );
}
