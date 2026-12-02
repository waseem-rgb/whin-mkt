import '../campaigns.css';
import { ErrorState } from '@whinora/whin-ui';
import { MarketingCalendar } from '@/components/campaigns/marketing-calendar';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { type CalendarData, rangeOf, readCalendarQuery } from '@/lib/calendar';
import type { CampaignSummary } from '@/lib/campaigns';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** The marketing calendar (M04-03): /campaigns/calendar?view=month|week|agenda&date=&channel=&brand=&campaign= */
export default async function CalendarPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, result, params] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('calendar.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: session.company?.timeZone ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const query = readCalendarQuery(params, today);
  const range = rangeOf(query.view, query.date);
  const api = new URLSearchParams({ from: range.from, to: range.to });
  for (const key of ['channel', 'brand', 'campaign'] as const) if (query[key]) api.set(key, query[key]!);
  const [data, campaigns, brands] = await Promise.all([
    serverGet<CalendarData>(`/v1/calendar?${api.toString()}`),
    serverGet<{ items: CampaignSummary[] }>('/v1/campaigns'),
    serverGet<{ items: { id: string; name: string }[] }>('/v1/brands'),
  ]);
  if (!data) return <ErrorState title={t('calendar.loadFailed')} />;
  const scoped = session.brandIds;
  return (
    <MarketingCalendar
      key={`${range.from}-${query.view}`}
      data={data}
      query={query}
      campaigns={(campaigns?.items ?? []).map((item) => ({ id: item.id, name: item.name }))}
      brands={(brands?.items ?? []).filter((brand) => scoped === null || scoped.includes(brand.id)).map((brand) => ({ id: brand.id, name: brand.name }))}
    />
  );
}
