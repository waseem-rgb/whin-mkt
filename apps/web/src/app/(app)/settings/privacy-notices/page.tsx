import '../../audience/contacts.css';
import '../../../privacy/notice.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { PrivacyNotices } from '@/components/settings/privacy-notices';
import { getI18n } from '@/i18n/server';
import type { NoticesOverview, OlderConsent } from '@/lib/contacts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Privacy notices (M01-04): contacts:view reads, notices:manage writes and publishes. */
export default async function PrivacyNoticesPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('notices.loadFailed')} />;
  if (!can(result.session, 'contacts:view')) return <NoAccess session={result.session} titleAs="h2" />;
  const [overview, older] = await Promise.all([serverGet<NoticesOverview>('/v1/notices'), serverGet<{ items: OlderConsent[] }>('/v1/notices/older-consents')]);
  if (!overview) return <ErrorState title={t('notices.loadFailed')} />;
  return <PrivacyNotices overview={overview} older={older?.items ?? []} canEdit={can(result.session, 'notices:manage')} timeZone={result.session.company?.timeZone ?? 'UTC'} />;
}
