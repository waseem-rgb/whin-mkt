import '../surveys.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { SurveyDetailView } from '@/components/surveys/survey-detail';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { ResponseRow, SurveyDetail } from '@/lib/surveys';

export const dynamic = 'force-dynamic';

/** One survey (M16). Another company's or brand's survey is "not found". */
export default async function SurveyPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'surveys:view')) return <NoAccess session={session} />;
  const [detail, responses] = await Promise.all([serverGet<SurveyDetail>(`/v1/surveys/${encodeURIComponent(id)}`), serverGet<{ items: ResponseRow[] }>(`/v1/surveys/${encodeURIComponent(id)}/responses`)]);
  if (!detail) notFound();
  return (
    <SurveyDetailView
      key={detail.survey.updatedAt}
      detail={detail}
      responses={responses?.items ?? []}
      can={{ edit: can(session, 'surveys:edit'), send: can(session, 'surveys:send'), export: can(session, 'contacts:export'), ai: can(session, 'agents:use') }}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
