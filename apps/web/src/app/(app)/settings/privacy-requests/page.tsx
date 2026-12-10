import '../../audience/contacts.css';
import '../../audience/import.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PrivacyRequests } from '@/components/privacy/privacy-requests';
import { getI18n } from '@/i18n/server';
import type { ContactPage } from '@/lib/contacts';
import { can } from '@/lib/permissions';
import type { RightsRequest } from '@/lib/privacy';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Privacy requests (M01-05): privacy:manage. */
export default async function PrivacyRequestsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('privacy.loadFailed')} />;
  if (!can(result.session, 'privacy:manage')) return <NoAccess session={result.session} titleAs="h2" />;
  const [requests, contacts] = await Promise.all([
    serverGet<{ items: RightsRequest[]; responseDays: number }>('/v1/privacy/requests'),
    serverGet<ContactPage>('/v1/contacts?limit=200&sort=name'),
  ]);
  if (!requests) return <ErrorState title={t('privacy.loadFailed')} />;
  return (
    <PrivacyRequests
      items={requests.items}
      responseDays={requests.responseDays}
      contacts={(contacts?.items ?? []).map((contact) => ({ id: contact.id, displayName: [contact.displayName, contact.email ?? contact.phone].filter(Boolean).join(' · ') }))}
      canTestKeywords={can(result.session, 'integrations:manage')}
      timeZone={result.session.company?.timeZone ?? 'UTC'}
    />
  );
}
