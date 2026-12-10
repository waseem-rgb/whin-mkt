import { ErrorState } from '@whinora/whin-ui';
import { DataRegionSettings, type DataRegionAnswer } from '@/components/settings/data-region-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Data region (M19-07): everyone reads it; company:edit changes it (the API checks it too). */
export default async function DataRegionPage() {
  const [{ t }, session, answer] = await Promise.all([getI18n(), loadSession(), serverGet<DataRegionAnswer>('/v1/company/data-region')]);
  if (!answer || session.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  return <DataRegionSettings initial={answer} canEdit={can(session.session, 'company:edit')} />;
}
