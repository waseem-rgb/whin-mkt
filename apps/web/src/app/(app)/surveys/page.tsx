import './surveys.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { SurveysHome } from '@/components/surveys/surveys-home';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { SurveysOverview } from '@/lib/surveys';

export const dynamic = 'force-dynamic';

/** Surveys (M16): surveys:view reads; surveys:edit / surveys:send change and send (the API decides). */
export default async function SurveysPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('surveys.loadFailed')} />;
  if (!can(result.session, 'surveys:view')) return <NoAccess session={result.session} />;
  const overview = await serverGet<SurveysOverview>('/v1/surveys');
  if (!overview) return <ErrorState title={t('surveys.loadFailed')} />;
  return <SurveysHome overview={overview} />;
}
