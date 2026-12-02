import '../inbox.css';
import '../../content/content.css';
import '../../content/templates/templates.css';
import { notFound } from 'next/navigation';
import { InboxDetail } from '@/components/inbox/inbox-detail';
import type { InboxDetail as Detail } from '@/lib/inbox';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One request in the Inbox (M00-08). Another company's request, or one the person may not see, is "not found". */
export default async function InboxRequestPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [session, request] = await Promise.all([loadSession(), serverGet<Detail>(`/v1/inbox/${encodeURIComponent(id)}`)]);
  // R3 #1: the API answers 404 for a request this person may not see: the app's not-found page.
  if (!request) notFound();
  const company = session.status === 'signed-in' ? session.session.company : null;
  return (
    <InboxDetail
      key={request.id}
      request={request}
      format={{ numberFormat: company?.numberFormat ?? 'international', timeZone: company?.timeZone ?? 'UTC' }}
    />
  );
}
