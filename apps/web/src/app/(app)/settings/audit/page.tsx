import { ErrorState, NoPermission } from '@whinora/whin-ui';
import { type AuditActor, AuditLog, type AuditPage } from '@/components/settings/audit-log';
import { getI18n } from '@/i18n/server';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Audit log (M00-09): owners only for now. */
export default async function AuditLogPage() {
  const [{ t }, session] = await Promise.all([getI18n(), loadSession()]);
  if (session.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  // M00-05: permission audit:view
  if (session.session.role !== 'owner') return <NoPermission title={t('audit.noPermissionTitle')} text={t('audit.noPermissionText')} />;
  const [page, actors] = await Promise.all([serverGet<AuditPage>('/v1/audit'), serverGet<{ items: AuditActor[] }>('/v1/audit/actors')]);
  if (!page || !actors) return <ErrorState title={t('audit.loadFailed')} />;
  return <AuditLog initial={page} actors={actors.items} />;
}
