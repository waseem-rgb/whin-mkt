import { AcceptInviteForm } from '@/components/auth-forms';

export const dynamic = 'force-dynamic';

/** The link in an invitation email: set your name and password, then sign in (M00-04). */
export default async function AcceptInvitePage(props: { searchParams: Promise<{ token?: string }> }) {
  const search = await props.searchParams;
  return <AcceptInviteForm token={search.token ?? ''} />;
}
