import '../../pages.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { PopupBuilder } from '@/components/pages/popup-builder';
import type { PagesOptions, PopupDetail } from '@/lib/pages';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One pop-up (M08-03): content and A/B variants, rules, results. Another brand's pop-up is "not found". */
export default async function PopupPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [detail, options] = await Promise.all([serverGet<PopupDetail>(`/v1/popups/${encodeURIComponent(id)}`), serverGet<PagesOptions>('/v1/pages/options')]);
  if (!detail || !options) notFound();
  return <PopupBuilder key={detail.id} initial={detail} options={options} canEdit={can(session, 'content:edit')} timeZone={session.company?.timeZone ?? 'UTC'} />;
}
