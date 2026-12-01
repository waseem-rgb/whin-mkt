import { ErrorState } from '@whinora/whin-ui';
import { CompanySettings } from '@/components/settings/company-settings';
import { getI18n } from '@/i18n/server';
import { loadSession, serverGet } from '@/lib/request-context';
import type { Company } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Settings → Company (M00-04). Only an owner may edit (the API checks it too). */
export default async function CompanySettingsPage() {
  const [{ t }, session, company] = await Promise.all([getI18n(), loadSession(), serverGet<Company>('/v1/company')]);
  if (!company || session.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  // M00-05: replace with permission company:edit
  return <CompanySettings company={company} canEdit={session.session.role === 'owner'} />;
}
