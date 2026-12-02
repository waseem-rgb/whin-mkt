import '../sends.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { EmailReportList } from '@/components/sends/email-report-list';
import { type ReportList, reportQuery } from '@/lib/email-reports';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

/** Campaigns › Email sends › Email reports (M06-05): every send that started (Agency: their brands). */
export default async function EmailReportsRoute(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const params = await props.searchParams;
  const query = reportQuery({ brandId: one(params.brandId), campaignId: one(params.campaignId), from: one(params.from), to: one(params.to), mpp: one(params.mpp) === 'include' });
  const first = await serverGet<ReportList>(`/v1/email/reports${query}`);
  if (!first) notFound();
  return <EmailReportList first={first} timeZone={session.company?.timeZone ?? 'UTC'} grouping={session.company?.numberFormat ?? 'international'} />;
}
