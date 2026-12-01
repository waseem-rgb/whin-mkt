import '../contacts.css';
import '../import.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { ImportWizard } from '@/components/privacy/import-wizard';
import { getI18n } from '@/i18n/server';
import type { NoticesOverview } from '@/lib/contacts';
import { loadFormContext } from '@/lib/contacts-server';
import { can } from '@/lib/permissions';
import type { ImportSummary } from '@/lib/privacy';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Contacts → Import (M01-02): contacts:edit. */
export default async function ImportPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('imports.loadFailed')} />;
  if (!can(result.session, 'contacts:edit')) return <NoAccess session={result.session} />;
  const [history, context, notices] = await Promise.all([
    serverGet<{ items: ImportSummary[] }>('/v1/contacts/imports'),
    loadFormContext(result.session),
    serverGet<NoticesOverview>('/v1/notices'),
  ]);
  return <ImportWizard history={history?.items ?? []} brands={context.brands} fields={context.fields} notices={notices?.items ?? []} timeZone={result.session.company?.timeZone ?? 'UTC'} />;
}
