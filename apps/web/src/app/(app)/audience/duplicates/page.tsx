import '../contacts.css';
import { ErrorState } from '@whinora/whin-ui';
import { DuplicatesList } from '@/components/contacts/duplicates-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { DuplicatePair } from '@/lib/contacts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Possible duplicates and merge (M01-01). */
export default async function DuplicatesPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('contacts.loadFailed')} />;
  if (!can(result.session, 'contacts:view')) return <NoAccess session={result.session} />;
  const pairs = await serverGet<{ items: DuplicatePair[] }>('/v1/contacts/duplicates');
  if (!pairs) return <ErrorState title={t('contacts.loadFailed')} />;
  return <DuplicatesList pairs={pairs.items} canEdit={can(result.session, 'contacts:edit')} />;
}
