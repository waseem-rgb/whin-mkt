import '../../../audience/contacts.css';
import '../../../audience/import.css';
import { Breadcrumbs, ErrorState } from '@whinora/whin-ui';
import Link from 'next/link';
import { NoAccess } from '@/components/no-access';
import { PrivacyRequestDetail } from '@/components/privacy/privacy-requests';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import type { RequestDetail } from '@/lib/privacy';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One rights request (M01-05). */
export default async function PrivacyRequestPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('privacy.loadFailed')} />;
  if (!can(result.session, 'privacy:manage')) return <NoAccess session={result.session} titleAs="h2" />;
  const detail = await serverGet<RequestDetail>(`/v1/privacy/requests/${encodeURIComponent(id)}`);
  if (!detail) return <ErrorState title={t('privacy.loadFailed')} />;
  return (
    <>
      <Breadcrumbs linkAs={Link} items={[{ label: t('privacy.title'), href: '/settings/privacy-requests' }, { label: `#${detail.request.number}` }]} />
      <PrivacyRequestDetail key={detail.request.id} detail={detail} timeZone={result.session.company?.timeZone ?? 'UTC'} />
    </>
  );
}
