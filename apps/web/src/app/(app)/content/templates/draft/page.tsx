import '../../content.css';
import '../templates.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { TemplateDraftAi } from '@/components/templates/template-draft-ai';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import { type Channel, DRAFT_CHANNELS } from '@/lib/templates';

export const dynamic = 'force-dynamic';

/** M05-05: "Draft with AI" (content:edit + agents:use): /content/templates/draft?channel= */
export default async function DraftTemplatePage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, result, params] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('templates.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'content:edit') || !can(session, 'agents:use')) return <NoAccess session={session} />;
  const brands = await serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands');
  const usable = (brands?.items ?? []).filter((brand) => brand.status === 'active' && (session.brandIds === null || session.brandIds.includes(brand.id))).map((brand) => ({ id: brand.id, name: brand.name }));
  const channel = typeof params.channel === 'string' && (DRAFT_CHANNELS as readonly string[]).includes(params.channel) ? (params.channel as Channel) : undefined;
  return <TemplateDraftAi brands={usable} initialChannel={channel} />;
}
