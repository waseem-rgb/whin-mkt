import '../contacts.css';
import { notFound } from 'next/navigation';
import { ContactProfile } from '@/components/contacts/contact-profile';
import { NoAccess } from '@/components/no-access';
import type { ConsentRecord, ConsentSummary, Contact, ContactEvent } from '@/lib/contacts';
import { loadFormContext } from '@/lib/contacts-server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One contact (M01-01, M01-03). Another company's contact, or another brand's for Agency, is "not found". */
export default async function ContactPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'contacts:view')) return <NoAccess session={session} />;
  const path = `/v1/contacts/${encodeURIComponent(id)}`;
  const [contact, consent, events, context, crm] = await Promise.all([
    serverGet<Contact>(path),
    serverGet<{ current: ConsentSummary; items: ConsentRecord[] }>(`${path}/consent`),
    serverGet<{ items: ContactEvent[]; nextCursor: string | null }>(`${path}/events`),
    loadFormContext(session),
    can(session, 'integrations:view') ? serverGet<{ status: string }>('/v1/integrations/crm') : Promise.resolve(null),
  ]);
  if (!contact) notFound();
  const company = session.company;
  return (
    <ContactProfile
      key={contact.id}
      contact={contact}
      consent={consent}
      events={events}
      context={context}
      companyCountry={company?.country ?? 'IN'}
      format={{ timeZone: company?.timeZone ?? 'UTC', grouping: company?.numberFormat ?? 'international' }}
      canEdit={can(session, 'contacts:edit')}
      crmLinked={crm?.status === 'connected'}
    />
  );
}
