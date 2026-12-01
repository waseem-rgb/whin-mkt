import '../inbox.css';
import { buttonClass, EmptyState } from '@whinora/whin-ui';
import Link from 'next/link';
import { InboxDetail } from '@/components/inbox/inbox-detail';
import { getI18n } from '@/i18n/server';
import type { InboxDetail as Detail } from '@/lib/inbox';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One request in the Inbox (M00-08). Another company's request, or one the person may not see, is "not found". */
export default async function InboxRequestPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [{ t }, session, request] = await Promise.all([getI18n(), loadSession(), serverGet<Detail>(`/v1/inbox/${encodeURIComponent(id)}`)]);
  if (!request) {
    return (
      <EmptyState
        icon="inbox"
        titleAs="h1"
        title={t('inbox.notFound')}
        action={
          <Link className={buttonClass('outline')} href="/inbox">
            {t('inbox.backToInbox')}
          </Link>
        }
      />
    );
  }
  const company = session.status === 'signed-in' ? session.session.company : null;
  return (
    <InboxDetail
      key={request.id}
      request={request}
      format={{ numberFormat: company?.numberFormat ?? 'international', timeZone: company?.timeZone ?? 'UTC' }}
    />
  );
}
