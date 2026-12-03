import './forms.css';
import { ErrorState } from '@whinora/whin-ui';
import { FormsList } from '@/components/forms/forms-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { FormOptions, FormSummary } from '@/lib/forms';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Forms (M08-01): content:view reads; content:edit makes and changes forms (Agency: their brands). */
export default async function FormsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('forms.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [list, options] = await Promise.all([serverGet<{ items: FormSummary[] }>('/v1/forms'), serverGet<FormOptions>('/v1/forms/options')]);
  if (!list || !options) return <ErrorState title={t('forms.loadFailed')} />;
  return <FormsList items={list.items} options={options} canEdit={can(session, 'content:edit')} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
