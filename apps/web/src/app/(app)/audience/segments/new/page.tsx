import '../../contacts.css';
import '../../segments.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { SegmentBuilder } from '@/components/segments/segment-builder';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession } from '@/lib/request-context';
import { loadBuilderContext } from '@/lib/segments-server';

export const dynamic = 'force-dynamic';

/** A new segment (M01-06). */
export default async function NewSegmentPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('segments.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'segments:edit')) return <NoAccess session={session} />;
  return (
    <SegmentBuilder
      segment={null}
      context={await loadBuilderContext(session)}
      canEdit
      canIncludeNonConsented={can(session, 'segments:include-non-consented')}
      canViewContacts={can(session, 'contacts:view')}
      brandRequired={session.brandIds !== null}
      grouping={session.company?.numberFormat ?? 'international'}
    />
  );
}
