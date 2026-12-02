import '../../sends.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { EmailReportPage } from '@/components/sends/email-report';
import { reportQuery, type SendReport } from '@/lib/email-reports';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One email send's report (M06-05). */
export default async function EmailReportRoute(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const params = await props.searchParams;
  const report = await serverGet<SendReport>(`/v1/email/sends/${encodeURIComponent(id)}/report${reportQuery({ mpp: params.mpp === 'include' })}`);
  if (!report) notFound();
  return <EmailReportPage key={report.send.id} first={report} grouping={session.company?.numberFormat ?? 'international'} />;
}
