import '../leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { type PassportList, SourcePassportsPage } from '@/components/leads/source-passports';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { PipelineSettings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Leads › Source passports (M18-03, WD-232): campaigns:view reads; company:edit saves. */
export default async function SourcePassportsRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('passports.failed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [list, settings] = await Promise.all([serverGet<PassportList>('/v1/lead-passports'), serverGet<PipelineSettings>('/v1/leads/settings')]);
  if (!list) return <ErrorState title={t('passports.failed')} />;
  return <SourcePassportsPage initial={list} members={(settings?.members ?? []).map((member) => ({ id: member.id, name: member.name }))} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
