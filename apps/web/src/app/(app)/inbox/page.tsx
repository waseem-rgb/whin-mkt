import './inbox.css';
import { InboxList } from '@/components/inbox/inbox-list';
import { type InboxPage as Page, inboxApiPath, inboxQueryOf } from '@/lib/inbox';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** The Inbox (M00-08): /inbox (waiting for me), ?view=raised|all, ?status=, ?type=, ?sort=oldest. */
export default async function InboxPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = inboxQueryOf(await props.searchParams);
  const [session, page] = await Promise.all([loadSession(), serverGet<Page>(inboxApiPath(query))]);
  const company = session.status === 'signed-in' ? session.session.company : null;
  return (
    <InboxList
      key={`${query.view}-${query.status}-${query.type}-${query.sort}`}
      query={query}
      page={page}
      format={{ numberFormat: company?.numberFormat ?? 'international', timeZone: company?.timeZone ?? 'UTC' }}
    />
  );
}
