import '../leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { ProspectListPage } from '@/components/prospects/prospect-list';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import type { ProspectList } from '@/lib/prospects';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Leads › Prospects (M18-01, WD-230): campaigns:view reads (Agency: their brands); campaigns:edit removes. */
export default async function ProspectsRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('prospects.list.failed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const list = await serverGet<ProspectList>('/v1/prospects');
  if (!list) return <ErrorState title={t('prospects.list.failed')} />;
  return <ProspectListPage initial={list} canEdit={can(session, 'campaigns:edit')} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
