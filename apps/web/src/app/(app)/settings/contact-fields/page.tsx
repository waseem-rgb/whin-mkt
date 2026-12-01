import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { ContactFieldsSettings } from '@/components/settings/contact-fields';
import { getI18n } from '@/i18n/server';
import type { CustomField } from '@/lib/contacts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Contact fields (M01-01): contacts:view reads, contacts:fields changes. */
export default async function ContactFieldsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  if (!can(result.session, 'contacts:view')) return <NoAccess session={result.session} titleAs="h2" />;
  const fields = await serverGet<{ items: CustomField[] }>('/v1/contacts/custom-fields');
  if (!fields) return <ErrorState title={t('settings.error.loadFailed')} />;
  return <ContactFieldsSettings fields={fields.items} canEdit={can(result.session, 'contacts:fields')} />;
}
