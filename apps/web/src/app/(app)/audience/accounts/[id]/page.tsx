import '../../contacts.css';
import '../../segments.css';
import { notFound } from 'next/navigation';
import { AccountDetailView } from '@/components/accounts/account-detail';
import { NoAccess } from '@/components/no-access';
import type { AccountDetail } from '@/lib/accounts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One account (M21-05). Another company's, or one with no member in an Agency member's brands, is "not found". */
export default async function AccountPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  if (!can(result.session, 'contacts:view')) return <NoAccess session={result.session} />;
  const account = await serverGet<AccountDetail>(`/v1/accounts/${encodeURIComponent(id)}`);
  if (!account) notFound();
  return <AccountDetailView key={account.id} account={account} timeZone={result.session.company?.timeZone ?? 'UTC'} />;
}
