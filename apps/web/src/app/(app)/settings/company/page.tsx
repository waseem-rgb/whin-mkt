import { ErrorState } from '@whinora/whin-ui';
import { CompanySettings } from '@/components/settings/company-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { Company } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Settings → Company (M00-04). company:edit edits (M00-05; the API checks it too). */
export default async function CompanySettingsPage() {
  const [{ t }, session, company] = await Promise.all([getI18n(), loadSession(), serverGet<Company>('/v1/company')]);
  if (!company || session.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  return <CompanySettings company={company} canEdit={can(session.session, 'company:edit')} />;
}
