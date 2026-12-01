import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { type AuditActor, AuditLog, type AuditPage } from '@/components/settings/audit-log';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Audit log (M00-09): for those with audit:view (Owner, Marketing manager). */
export default async function AuditLogPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  if (!can(result.session, 'audit:view')) return <NoAccess session={result.session} titleAs="h2" />;
  const [page, actors] = await Promise.all([serverGet<AuditPage>('/v1/audit'), serverGet<{ items: AuditActor[] }>('/v1/audit/actors')]);
  if (!page || !actors) return <ErrorState title={t('audit.loadFailed')} />;
  return <AuditLog initial={page} actors={actors.items} />;
}
