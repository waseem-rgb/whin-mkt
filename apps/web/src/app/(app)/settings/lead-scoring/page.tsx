import './scoring.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { ScoringSettings } from '@/components/scoring/scoring-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import type { ScoringModel } from '@/lib/scoring';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings › Lead scoring (M08-04): campaigns:view reads; company:edit changes and asks for weights. */
export default async function LeadScoringPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [models, brands] = await Promise.all([serverGet<{ items: ScoringModel[] }>('/v1/scoring/models'), serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands')]);
  if (!models) return <ErrorState title={t('settings.error.loadFailed')} />;
  return (
    <ScoringSettings
      models={models.items}
      canEdit={can(session, 'company:edit')}
      canAi={can(session, 'agents:use')}
      brands={(brands?.items ?? []).filter((brand) => brand.status === 'active').map((brand) => ({ id: brand.id, name: brand.name }))}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
