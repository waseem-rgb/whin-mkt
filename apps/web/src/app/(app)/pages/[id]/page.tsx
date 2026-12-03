import '../pages.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { PageBuilder } from '@/components/pages/page-builder';
import type { PageDetail, PagesOptions } from '@/lib/pages';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One landing page (M08-02): the builder, settings, versions and results. Another brand's page is "not found". */
export default async function LandingPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [detail, options] = await Promise.all([serverGet<PageDetail>(`/v1/pages/${encodeURIComponent(id)}`), serverGet<PagesOptions>('/v1/pages/options')]);
  if (!detail || !options) notFound();
  return <PageBuilder key={detail.id} initial={detail} options={options} canEdit={can(session, 'content:edit')} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
