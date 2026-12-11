import '../../loyalty/loyalty.css';
import '../contacts.css';
import '../segments.css';
import '../../agents/agents.css';
import '../../predictions/predictions.css';
import { ContactMemberships } from '@/components/segments/list-detail';
import type { Segment } from '@/lib/segments';
import { notFound } from 'next/navigation';
import { ContactTagSuggestion } from '@/components/ai/contact-tag-suggestion';
import { ContactProfile } from '@/components/contacts/contact-profile';
import { ContactSendingCard, type PersonSending } from '@/components/sending/contact-sending-card';
import { type PostalAddress, PostalAddressCard } from '@/components/sending/postal-address-card';
import { ContactIdentityCard } from '@/components/identity/identity-card';
import { MergeHistoryCard } from '@/components/identity/merge-history';
import { type ProfileSummary, ProfileSummaryCard } from '@/components/identity/profile-summary';
import { OpenTicketsCard } from '@/components/connectors/open-tickets';
import type { ContactTickets } from '@/lib/connectors';
import type { IdentityCard, MergeView } from '@/lib/identity';
import { ContactLoyaltyCard } from '@/components/loyalty/contact-loyalty';
import type { ContactLoyalty } from '@/lib/loyalty';
import { ContactSurveysCard } from '@/components/surveys/contact-surveys';
import type { ContactSurveys } from '@/lib/surveys';
import { ContactInsightsCard } from '@/components/autopilot/contact-insights';
import { ContactPredictionsCard } from '@/components/predictions/contact-predictions';
import type { ContactPredictions } from '@/lib/predictions';
import type { ContactScores, ContactSendTimes } from '@/lib/autopilot';
import { NoAccess } from '@/components/no-access';
import { ContactScoreCard } from '@/components/scoring/contact-score';
import type { ContactScore, ScoreHistoryItem } from '@/lib/scoring';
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
  const [contact, consent, events, context, crm, score, loyalty, surveys, predicted, sendTimes, identity, merges, aiSummary, tickets, predictions] = await Promise.all([
    serverGet<Contact>(path),
    serverGet<{ current: ConsentSummary; items: ConsentRecord[] }>(`${path}/consent`),
    serverGet<{ items: ContactEvent[]; nextCursor: string | null }>(`${path}/events`),
    loadFormContext(session),
    can(session, 'integrations:view') ? serverGet<{ status: string }>('/v1/integrations/crm') : Promise.resolve(null),
    // M08-04: the lead score and its history.
    serverGet<{ items: ContactScore[]; history: ScoreHistoryItem[] }>(`${path}/score`),
    // M15-01: the loyalty balance and tier.
    can(session, 'loyalty:view') ? serverGet<ContactLoyalty>(`/v1/loyalty/contacts/${encodeURIComponent(id)}`) : Promise.resolve(null),
    // M16-01: the survey answers (latest score and category).
    can(session, 'surveys:view') ? serverGet<ContactSurveys>(`/v1/surveys/contacts/${encodeURIComponent(id)}`) : Promise.resolve(null),
    // M17-03: predicted scores with reasons (profiling consent only); M17-02: best send times.
    can(session, 'scores:view') ? serverGet<ContactScores>(`/v1/scores/contacts/${encodeURIComponent(id)}`) : Promise.resolve(null),
    serverGet<ContactSendTimes>(`/v1/send-times/contacts/${encodeURIComponent(id)}`),
    // M21-03: identifiers and linked profiles.
    serverGet<IdentityCard>(`/v1/identity/contacts/${encodeURIComponent(id)}`),
    // M21-04: the merges this person took part in (undo on the surviving profile).
    serverGet<{ items: MergeView[] }>(`${path}/merges`),
    // M21-07: the cached AI profile summary in the reader's language (no model call here).
    can(session, 'agents:use') ? serverGet<{ summary: ProfileSummary | null }>(`${path}/ai-summary`) : Promise.resolve(null),
    // M22-05: open support tickets from connected help desks.
    serverGet<ContactTickets>(`${path}/tickets`),
    // M24: lifetime value and the other predictions (profiling consent only).
    can(session, 'scores:view') ? serverGet<ContactPredictions>(`/v1/predictions/contacts/${encodeURIComponent(id)}`) : Promise.resolve(null),
  ]);
  if (!contact) notFound();
  // M01-06: the lists and segments the person is in.
  const [memberships, lists] = await Promise.all([
    serverGet<{ items: { id: string; kind: 'list' | 'segment'; name: string }[] }>(`/v1/segments/of-contact/${contact.id}`),
    can(session, 'segments:edit') ? serverGet<{ items: Segment[] }>('/v1/lists') : Promise.resolve(null),
  ]);
  const company = session.company;
  // M20-11: marketing messages this week against the Send Governor's cap, and the person's time zone.
  const sending = await serverGet<PersonSending>(`/v1/sending/people/${contact.id}`);
  // M20-10: the postal address for direct mail.
  const postal = await serverGet<{ address: PostalAddress | null }>(`/v1/contacts/${contact.id}/postal-address`);
  return (
    <>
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
    {/* M21-07: the AI profile summary (AI chip, on demand). */}
    {can(session, 'agents:use') && contact.status === 'active' && <ProfileSummaryCard contactId={contact.id} initial={aiSummary?.summary ?? null} timeZone={company?.timeZone ?? 'UTC'} />}
    {postal && <PostalAddressCard contactId={contact.id} initial={postal.address} canEdit={can(session, 'contacts:edit') && contact.status === 'active'} />}
    {sending && <ContactSendingCard contactId={contact.id} initial={sending} canEdit={can(session, 'contacts:edit') && contact.status === 'active'} companyTimeZone={company?.timeZone ?? 'UTC'} />}
    {/* M21-03: the identity graph. */}
    {/* M22-05: open support tickets (only when a help desk is connected). */}
    {tickets?.connected && <OpenTicketsCard data={tickets} timeZone={company?.timeZone ?? 'UTC'} />}
    {identity && <ContactIdentityCard card={identity} timeZone={company?.timeZone ?? 'UTC'} />}
    {merges && <MergeHistoryCard contactId={contact.id} items={merges.items} canEdit={can(session, 'contacts:edit')} timeZone={company?.timeZone ?? 'UTC'} />}
    {/* M08-04: the lead score, MQL and the history of changes. */}
    {score && <ContactScoreCard items={score.items} history={score.history} timeZone={company?.timeZone ?? 'UTC'} />}
    {/* M17-02, M17-03: predicted scores and the best send times. */}
    <ContactInsightsCard scores={predicted} sendTimes={sendTimes} />
    <ContactPredictionsCard contactId={contact.id} predictions={predictions} timeZone={company?.timeZone ?? 'UTC'} grouping={company?.numberFormat ?? 'international'} />
    {/* M16-01: the survey answers. */}
    {surveys && <ContactSurveysCard data={surveys} timeZone={company?.timeZone ?? 'UTC'} />}
    {/* M15-01: the loyalty balance, tier and referral code. */}
    {loyalty?.programme && <ContactLoyaltyCard contactId={contact.id} data={loyalty} grouping={company?.numberFormat ?? 'international'} active={contact.status === 'active'} />}
    {/* M02-03: AI-suggested tags (the AI chip). */}
    {can(session, 'contacts:edit') && can(session, 'agents:use') && contact.status === 'active' && <ContactTagSuggestion contactId={contact.id} />}
    <ContactMemberships contactId={contact.id} items={memberships?.items ?? []} lists={lists?.items ?? []} canEdit={can(session, 'segments:edit') && contact.status === 'active'} />
    </>
  );
}
