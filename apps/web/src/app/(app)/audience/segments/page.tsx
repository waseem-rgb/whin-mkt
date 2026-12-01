import '../contacts.css';
import '../segments.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { SegmentsList } from '@/components/segments/segments-list';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { Segment } from '@/lib/segments';
import { loadBuilderContext } from '@/lib/segments-server';

export const dynamic = 'force-dynamic';

/** Segments (M01-06): /audience/segments?status=archived */
export default async function SegmentsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const status = (await props.searchParams).status === 'archived' ? 'archived' : 'active';
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('segments.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'segments:view')) return <NoAccess session={session} />;
  const [page, context] = await Promise.all([serverGet<{ items: Segment[] }>(`/v1/segments?status=${status}`), loadBuilderContext(session)]);
  return (
    <SegmentsList
      kind="segment"
      items={page?.items ?? null}
      status={status}
      brands={context.brands}
      brandRequired={session.brandIds !== null}
      canEdit={can(session, 'segments:edit')}
      showContactsTab={can(session, 'contacts:view')}
      timeZone={session.company?.timeZone ?? 'UTC'}
      grouping={session.company?.numberFormat ?? 'international'}
    />
  );
}
