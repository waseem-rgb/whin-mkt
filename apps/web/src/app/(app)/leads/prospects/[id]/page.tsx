import '../../leads.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { ProspectDetailPage } from '@/components/prospects/prospect-detail';
import { getI18n } from '@/i18n/server';
import type { PipelineSettings } from '@/lib/leads';
import { can } from '@/lib/permissions';
import type { ProspectDetail } from '@/lib/prospects';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Leads › Prospects › one business (M18-02): calls, the invitation link and turning it into a lead. */
export default async function ProspectRoute(props: { params: Promise<{ id: string }> }) {
  const [{ t }, result, { id }] = await Promise.all([getI18n(), loadSession(), props.params]);
  if (result.status !== 'signed-in') return <ErrorState title={t('prospects.detail.failed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [detail, settings, forms] = await Promise.all([
    serverGet<ProspectDetail>(`/v1/prospects/${encodeURIComponent(id)}`),
    serverGet<PipelineSettings>('/v1/leads/settings'),
    serverGet<{ items: { id: string; name: string; status: string; brand: { id: string; name: string } }[] }>('/v1/forms'),
  ]);
  if (!detail || !settings) return <ErrorState title={t('prospects.detail.failed')} />;
  const brands = settings.brands.filter((brand) => session.brandIds === null || session.brandIds.includes(brand.id));
  return (
    <ProspectDetailPage
      initial={detail}
      forms={(forms?.items ?? []).filter((form) => form.status === 'live' && (!detail.brand || form.brand.id === detail.brand.id)).map((form) => ({ id: form.id, name: form.name, brandName: form.brand.name }))}
      brands={brands}
      members={settings.members.filter((member) => member.role !== 'viewer').map((member) => ({ id: member.id, name: member.name }))}
      timeZone={session.company?.timeZone ?? 'UTC'}
      language={session.user.language}
    />
  );
}
