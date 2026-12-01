import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { CountryPacks, type Pack, type PackSummary } from '@/components/settings/country-packs';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/**
 * Settings → Country packs (M00 system test R3 #7): the packs, read only (country-packs:view),
 * and "Check a message" (country-packs:check). The API checks both permissions too.
 */
export default async function CountryPacksPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  // M02-02: ?pack=&channel=&category=&text= from a WHIN AI button fill in "Check a message".
  const params = (await props.searchParams) ?? {};
  const one = (key: string) => (typeof params[key] === 'string' ? (params[key] as string) : undefined);
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'country-packs:view')) return <NoAccess session={session} titleAs="h2" />;
  const list = await serverGet<{ items: PackSummary[] }>('/v1/country-packs');
  const packs = list ? await Promise.all(list.items.map(packOf)) : [];
  if (!list || packs.length === 0 || packs.some((pack) => !pack)) return <ErrorState title={t('settings.error.loadFailed')} />;
  const asked = one('pack')?.toUpperCase();
  const own = asked && packs.some((pack) => pack!.code === asked) ? asked : session.company?.country;
  const initialCode = packs.some((pack) => pack!.code === own) ? own! : packs[0]!.code;
  const prefill = { channel: one('channel'), category: one('category'), text: one('text') };
  return <CountryPacks packs={packs as Pack[]} canCheck={can(session, 'country-packs:check')} initialCode={initialCode} prefill={prefill} />;
}

function packOf(item: PackSummary) {
  return serverGet<Pack>(`/v1/country-packs/${encodeURIComponent(item.code)}`);
}
