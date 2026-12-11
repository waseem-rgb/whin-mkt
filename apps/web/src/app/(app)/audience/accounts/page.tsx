import '../contacts.css';
import '../segments.css';
import { ErrorState } from '@whinora/whin-ui';
import { AccountsList } from '@/components/accounts/accounts-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import type { Account, AccountSuggestion } from '@/lib/accounts';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Audience › Accounts (M21-05): /audience/accounts?q=&industry=&size=&minScore= */
export default async function AccountsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await props.searchParams;
  const one = (key: string) => (typeof search[key] === 'string' ? (search[key] as string) : '');
  const query = { q: one('q'), industry: one('industry'), size: one('size'), minScore: one('minScore') };
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('contacts.loadFailed')} />;
  if (!can(result.session, 'contacts:view')) return <NoAccess session={result.session} />;
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== ''));
  const [page, suggestions] = await Promise.all([
    serverGet<{ items: Account[]; industries: string[]; canEdit: boolean }>(`/v1/accounts${params.size ? `?${params}` : ''}`),
    serverGet<{ items: AccountSuggestion[] }>('/v1/accounts/suggestions'),
  ]);
  if (!page) return <ErrorState title={t('contacts.loadFailed')} />;
  return <AccountsList items={page.items} industries={page.industries} suggestions={suggestions?.items ?? []} canEdit={page.canEdit} query={query} />;
}
