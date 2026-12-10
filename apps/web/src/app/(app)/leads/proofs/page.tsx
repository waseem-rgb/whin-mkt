import '../leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { type ClaimList, ProofQueuePage } from '@/components/leads/proof-queue';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Leads › Proof needed (M18-04, WD-233): contacts:view reads; contacts:edit adds proof or dismisses. */
export default async function ProofQueueRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('proofs.failed')} />;
  const session = result.session;
  if (!can(session, 'contacts:view')) return <NoAccess session={session} />;
  const list = await serverGet<ClaimList>('/v1/lead-proofs');
  if (!list) return <ErrorState title={t('proofs.failed')} />;
  return <ProofQueuePage initial={list} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
