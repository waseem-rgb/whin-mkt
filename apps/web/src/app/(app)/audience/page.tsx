import './contacts.css';
import './segments.css';
import { ErrorState } from '@whinora/whin-ui';
import { ContactsList } from '@/components/contacts/contacts-list';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { type ContactPage, contactQueryOf, contactsApiPath } from '@/lib/contacts';
import { loadFormContext } from '@/lib/contacts-server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Contacts (M01-01): /audience?q=&tag=&brand=&purpose=&consent=&sort= */
export default async function AudiencePage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = contactQueryOf(await props.searchParams);
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('contacts.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'contacts:view')) return <NoAccess session={session} />;
  const [page, context, tagSource] = await Promise.all([
    serverGet<ContactPage>(contactsApiPath(query)),
    loadFormContext(session),
    serverGet<ContactPage>('/v1/contacts?limit=200&sort=updated'),
  ]);
  // M01-06: "View members" names the list or segment.
  const segment = query.segment
    ? ((await serverGet<{ name: string }>(`/v1/segments/${query.segment}`)) ?? (await serverGet<{ name: string }>(`/v1/lists/${query.segment}`)))
    : null;
  const tags = [...new Set((tagSource?.items ?? []).flatMap((contact) => contact.tags))].sort();
  return (
    <ContactsList
      key={JSON.stringify(query)}
      query={query}
      page={page}
      tags={tags}
      context={context}
      companyCountry={session.company?.country ?? 'IN'}
      timeZone={session.company?.timeZone ?? 'UTC'}
      canEdit={can(session, 'contacts:edit')}
      segmentName={segment?.name ?? null}
    />
  );
}
