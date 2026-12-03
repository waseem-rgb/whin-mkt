'use client';

import {
  ActionsMenu,
  Avatar,
  Breadcrumbs,
  Button,
  Card,
  Chip,
  ConfirmDialog,
  EmptyState,
  FactList,
  type MenuItem,
  Modal,
  ProfileHeader,
  StatusChip,
  TabPanel,
  Tabs,
  TextAreaField,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { formatMoney, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { LANGUAGE_NAMES } from '@/i18n/locale-basics';
import { api } from '@/lib/api-client';
import {
  CONSENT_TONES,
  type ConsentRecord,
  type ConsentState,
  type ConsentSummary,
  type Contact,
  type ContactEvent,
  consentKey,
  eventKey,
  fieldLabel,
  PURPOSES,
  type Purpose,
  purposeKey,
  keyPart,
  sourceKey,
} from '@/lib/contacts';
import { ContactForm, type FormContext } from './contact-form';
import { ConsentChips } from './contacts-list';

const TABS_ID = 'contact';
const TABS = ['details', 'consent', 'timeline', 'crm'] as const;
type Tab = (typeof TABS)[number];
type ConsentAction = { purpose: Purpose; status: ConsentState };
type Format = { timeZone: string; grouping: Grouping };

const CRM_TONES = { not_linked: 'neutral', pending: 'info', synced: 'success', failed: 'error' } as const;

/**
 * A contact's profile (M01-01, M01-03): the handbook record profile. Header with name, consent chips
 * per purpose and the Actions menu; tabs Details (edit), Consent (one action per purpose to give,
 * withdraw or object, and the full history with proof), Timeline and CRM.
 */
export function ContactProfile(props: {
  contact: Contact;
  consent: { current: ConsentSummary; items: ConsentRecord[] } | null;
  events: { items: ContactEvent[]; nextCursor: string | null } | null;
  context: FormContext;
  companyCountry: string;
  format: Format;
  canEdit: boolean;
  crmLinked: boolean;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [contact, setContact] = useState(props.contact);
  const [tab, setTab] = useState<Tab>('details');
  const [consent, setConsent] = useState(props.consent ?? { current: props.contact.consents, items: [] });
  const [events, setEvents] = useState(props.events?.items ?? []);
  const [eventsCursor, setEventsCursor] = useState(props.events?.nextCursor ?? null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [action, setAction] = useState<ConsentAction | null>(null);
  const [proof, setProof] = useState('');
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState('');
  const editable = props.canEdit && contact.status === 'active';
  const when = (value: string) => formatDateTime(t, value, props.format.timeZone);

  async function refreshEvents() {
    const result = await api<{ items: ContactEvent[]; nextCursor: string | null }>(`/v1/contacts/${contact.id}/events`);
    if (result.ok) {
      setEvents(result.data.items);
      setEventsCursor(result.data.nextCursor);
    }
  }

  async function changeStatus(status: Contact['status']) {
    setBusy(true);
    const result = await api<Contact>(`/v1/contacts/${contact.id}/status`, { method: 'POST', body: { status } });
    setBusy(false);
    setArchiving(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('contacts.saveFailed') });
    setContact(result.data);
    toast.show({ tone: 'success', message: t(status === 'archived' ? 'contacts.archivedToast' : 'contacts.restoredToast', { name: contact.displayName }) });
    router.refresh();
  }

  async function recordConsent() {
    if (!action) return;
    setBusy(true);
    const result = await api<{ current: ConsentSummary; items: ConsentRecord[] }>(`/v1/contacts/${contact.id}/consent`, {
      method: 'POST',
      body: { purpose: action.purpose, status: action.status, source: 'manual', ...(proof.trim() ? { proof: proof.trim() } : {}) },
    });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('contacts.saveFailed') });
    setConsent(result.data);
    setContact((before) => ({ ...before, consents: result.data.current }));
    const done = { given: 'contacts.consentTab.givenToast', withdrawn: 'contacts.consentTab.withdrawnToast', objected: 'contacts.consentTab.objectedToast' } as const;
    toast.show({ tone: 'success', message: t(done[action.status], { purpose: t(purposeKey(action.purpose)) }) });
    setAction(null);
    setProof('');
    void refreshEvents();
  }

  /** "Copy preference link" (M01 system test): the person's own preference page, to send or try by hand (audited). */
  async function copyLink() {
    const result = await api<{ preferencesUrl: string }>(`/v1/contacts/${contact.id}/preference-link/copy`, { method: 'POST', body: {} });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('contacts.linkFailed') });
    try {
      await navigator.clipboard.writeText(result.data.preferencesUrl);
      toast.show({ tone: 'success', message: t('contacts.linkCopied') });
    } catch {
      toast.show({ tone: 'error', message: t('contacts.linkFailed') });
    }
  }

  async function addNote() {
    if (!note.trim()) return;
    setBusy(true);
    const result = await api(`/v1/contacts/${contact.id}/events`, { method: 'POST', body: { type: 'note', summary: { text: note.trim().slice(0, 1000) } } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('contacts.saveFailed') });
    setNoting(false);
    setNote('');
    toast.show({ tone: 'success', message: t('contacts.timeline.noteSaved') });
    void refreshEvents();
  }

  async function olderEvents() {
    if (!eventsCursor) return;
    const result = await api<{ items: ContactEvent[]; nextCursor: string | null }>(`/v1/contacts/${contact.id}/events?cursor=${eventsCursor}`);
    if (result.ok) {
      setEvents((before) => [...before, ...result.data.items]);
      setEventsCursor(result.data.nextCursor);
    }
  }

  async function retryCrm() {
    setBusy(true);
    const result = await api<Contact>(`/v1/contacts/${contact.id}/crm-sync`, { method: 'POST', body: {} });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('contacts.saveFailed') });
    setContact(result.data);
    toast.show({ tone: result.data.crm.status === 'synced' ? 'success' : 'error', message: result.data.crm.status === 'synced' ? t('contacts.crm.retried') : t('contacts.crm.failedText') });
  }

  const menu: MenuItem[] = props.canEdit
    ? contact.status === 'active'
      ? [
          { id: 'edit', label: t('contacts.edit'), icon: 'edit', onSelect: () => (setTab('details'), setEditing(true)) },
          { id: 'copy-link', label: t('contacts.copyLink'), icon: 'copy', onSelect: () => void copyLink() },
          { id: 'archive', label: t('contacts.archive'), icon: 'folder', danger: true, onSelect: () => setArchiving(true) },
        ]
      : contact.mergedInto
        ? []
        : [{ id: 'restore', label: t('contacts.restore'), icon: 'undo', onSelect: () => void changeStatus('active') }]
    : [];

  const brandNames = contact.brandIds.map((id) => props.context.brands.find((brand) => brand.id === id)?.name).filter(Boolean);

  return (
    <>
      <Breadcrumbs linkAs={Link} items={[{ label: t('contacts.title'), href: '/audience' }, { label: contact.displayName }]} />
      <ProfileHeader
        avatar={<Avatar name={contact.displayName} size="xl" />}
        name={contact.displayName}
        subtitle={[contact.companyName, contact.city].filter(Boolean).join(' · ') || undefined}
        facts={[
          ...(contact.email ? [{ id: 'email', icon: 'mail' as const, value: contact.email, ltr: true }] : []),
          ...(contact.phone ? [{ id: 'phone', icon: 'phone' as const, value: contact.phone, ltr: true }] : []),
          ...(contact.whatsapp && contact.whatsapp !== contact.phone ? [{ id: 'whatsapp', icon: 'comment' as const, value: contact.whatsapp, ltr: true }] : []),
        ]}
        status={
          <span className="consent-chips">
            {contact.status === 'archived' && <StatusChip tone="neutral">{t('contacts.archived')}</StatusChip>}
            <ConsentChips contact={contact} showNone />
          </span>
        }
        actions={menu.length > 0 ? <ActionsMenu items={menu} /> : undefined}
      />
      {contact.mergedInto && (
        <p className="contact-merged" role="status">
          {t('contacts.mergedInto')} <Link href={`/audience/${contact.mergedInto}`}>{t('contacts.openSurvivor')}</Link>
        </p>
      )}
      <Tabs id={TABS_ID} label={t('contacts.profile.tabsLabel')} items={TABS.map((id) => ({ id, label: t(`contacts.tab.${id}` as MessageKey) }))} selected={tab} onSelect={(id) => setTab(id as Tab)} />

      <TabPanel tabsId={TABS_ID} id="details" selected={tab === 'details'}>
        <Card
          title={t('contacts.tab.details')}
          actions={
            editable &&
            (editing ? (
              <>
                <Button onClick={() => setEditing(false)}>{t('contacts.cancel')}</Button>
                <Button variant="primary" type="submit" form="edit-contact" loading={busy}>
                  {t('contacts.save')}
                </Button>
              </>
            ) : (
              <Button icon="edit" onClick={() => setEditing(true)}>
                {t('contacts.edit')}
              </Button>
            ))
          }
        >
          {editing ? (
            <ContactForm
              key={contact.updatedAt}
              formId="edit-contact"
              contact={contact}
              context={props.context}
              companyCountry={props.companyCountry}
              onBusy={setBusy}
              onSaved={(saved) => {
                setContact(saved);
                setEditing(false);
                toast.show({ tone: 'success', message: t('contacts.savedToast') });
                void refreshEvents();
              }}
            />
          ) : (
            <FactList
              facts={[
                { id: 'first', label: t('contacts.field.firstName'), value: contact.firstName },
                { id: 'last', label: t('contacts.field.lastName'), value: contact.lastName },
                { id: 'email', label: t('contacts.field.email'), value: contact.email, ltr: true },
                { id: 'phone', label: t('contacts.field.phone'), value: contact.phone, ltr: true },
                { id: 'whatsapp', label: t('contacts.field.whatsapp'), value: contact.whatsapp, ltr: true },
                { id: 'language', label: t('contacts.field.language'), value: LANGUAGE_NAMES[contact.language] },
                { id: 'city', label: t('contacts.field.city'), value: contact.city },
                { id: 'country', label: t('contacts.field.country'), value: contact.country },
                { id: 'company', label: t('contacts.field.companyName'), value: contact.companyName },
                { id: 'source', label: t('contacts.field.source'), value: contact.source },
                { id: 'owner', label: t('contacts.field.owner'), value: contact.owner?.name },
                { id: 'tags', label: t('contacts.field.tags'), value: contact.tags.length ? contact.tags.map((tag) => <Chip key={tag}>{tag}</Chip>) : null },
                { id: 'brands', label: t('contacts.field.brands'), value: brandNames.join(', ') },
                ...props.context.fields
                  .filter((field) => contact.custom[field.key] !== undefined)
                  .map((field) => ({ id: `custom-${field.key}`, label: fieldLabel(field, locale), value: contact.custom[field.key] })),
                { id: 'created', label: t('contacts.field.created'), value: formatDate(t, contact.createdAt, props.format.timeZone) },
                { id: 'updated', label: t('contacts.field.updated'), value: formatDate(t, contact.updatedAt, props.format.timeZone) },
              ]}
            />
          )}
        </Card>
      </TabPanel>

      <TabPanel tabsId={TABS_ID} id="consent" selected={tab === 'consent'}>
        <Card title={t('contacts.consentTab.title')}>
          <p className="muted">{t('contacts.consentTab.intro')}</p>
          <ul className="consent-purposes">
            {PURPOSES.map((purpose) => {
              const state = consent.current[purpose];
              const latest = consent.items.find((item) => item.purpose === purpose);
              return (
                <li key={purpose} className="consent-purpose">
                  <span className="consent-purpose-name">
                    <strong>{t(purposeKey(purpose))}</strong>
                    <StatusChip tone={CONSENT_TONES[state ?? 'none']}>{t(consentKey(state))}</StatusChip>
                    {latest && <span className="muted small">{t('contacts.consentTab.since', { date: formatDate(t, latest.occurredAt, props.format.timeZone) })}</span>}
                  </span>
                  {editable && (
                    <span className="consent-purpose-actions">
                      {state === 'given' ? (
                        <>
                          <Button size="sm" onClick={() => setAction({ purpose, status: 'withdrawn' })}>
                            {t('contacts.consentTab.withdraw')}
                          </Button>
                          <Button size="sm" variant="tertiary" onClick={() => setAction({ purpose, status: 'objected' })}>
                            {t('contacts.consentTab.object')}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button size="sm" onClick={() => setAction({ purpose, status: 'given' })}>
                            {t('contacts.consentTab.give')}
                          </Button>
                          {state !== 'objected' && (
                            <Button size="sm" variant="tertiary" onClick={() => setAction({ purpose, status: 'objected' })}>
                              {t('contacts.consentTab.object')}
                            </Button>
                          )}
                        </>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
        <Card title={t('contacts.consentTab.historyTitle')}>
          <p className="muted">{t('contacts.consentTab.historyIntro')}</p>
          {consent.items.length === 0 ? (
            <EmptyState icon="document" title={t('contacts.consentTab.historyEmpty')} />
          ) : (
            <ol className="consent-history">
              {consent.items.map((record) => (
                <li key={record.id}>
                  <div className="consent-history-head">
                    <strong>{t(purposeKey(record.purpose))}</strong>
                    <StatusChip tone={CONSENT_TONES[record.status]}>{t(consentKey(record.status))}</StatusChip>
                    <span className="muted small">{when(record.occurredAt)}</span>
                    {record.copiedFrom && <Chip icon="info">{t('contacts.record.copied')}</Chip>}
                  </div>
                  <FactList
                    className="consent-proof"
                    facts={[
                      { id: 'source', label: t('contacts.record.source'), value: t(sourceKey(record.source)) },
                      {
                        id: 'notice',
                        label: t('notices.title'),
                        value: record.notice ? t('contacts.record.notice', { language: LANGUAGE_NAMES[record.notice.language], version: record.notice.version }) : t('contacts.record.noNotice'),
                      },
                      { id: 'ip', label: t('contacts.record.ip'), value: record.ip, ltr: true },
                      { id: 'device', label: t('contacts.record.device'), value: record.userAgent, ltr: true },
                      { id: 'proof', label: t('contacts.record.proof'), value: record.proof },
                      { id: 'by', label: t('contacts.record.by'), value: record.recordedBy },
                    ]}
                  />
                </li>
              ))}
            </ol>
          )}
        </Card>
      </TabPanel>

      <TabPanel tabsId={TABS_ID} id="timeline" selected={tab === 'timeline'}>
        <Card
          title={t('contacts.timeline.title')}
          actions={
            editable && (
              <Button icon="add" onClick={() => setNoting(true)}>
                {t('contacts.timeline.addNote')}
              </Button>
            )
          }
        >
          {events.length === 0 ? (
            <EmptyState icon="clock" title={t('contacts.timeline.empty')} />
          ) : (
            <ol className="contact-timeline">
              {events.map((event) => (
                <li key={event.id}>
                  <span className="contact-timeline-what">
                    <strong>{t(eventKey(event.type)) === eventKey(event.type) ? t('contacts.event.other') : t(eventKey(event.type))}</strong>
                    <EventSummary event={event} grouping={props.format.grouping} />
                  </span>
                  <span className="muted small">{when(event.occurredAt)}</span>
                </li>
              ))}
            </ol>
          )}
          {eventsCursor && (
            <Button variant="tertiary" onClick={() => void olderEvents()}>
              {t('contacts.timeline.showMore')}
            </Button>
          )}
        </Card>
      </TabPanel>

      <TabPanel tabsId={TABS_ID} id="crm" selected={tab === 'crm'}>
        <Card title={t('contacts.crm.statusLabel')}>
          {!props.crmLinked && contact.crm.status === 'not_linked' ? (
            <EmptyState icon="external" title={t('contacts.crm.notLinkedTitle')} text={t('contacts.crm.notLinkedText')} />
          ) : (
            <>
              <FactList
                facts={[
                  { id: 'status', label: t('contacts.crm.statusLabel'), value: <StatusChip tone={CRM_TONES[contact.crm.status]}>{t(`contacts.crm.status.${keyPart(contact.crm.status)}` as MessageKey)}</StatusChip> },
                  { id: 'id', label: t('contacts.crm.id'), value: contact.crm.id, ltr: true },
                  { id: 'synced', label: t('contacts.crm.syncedAt'), value: contact.crm.syncedAt ? when(contact.crm.syncedAt) : null },
                ]}
              />
              {contact.crm.status === 'failed' && <p className="muted">{t('contacts.crm.failedText')}</p>}
              {editable && props.crmLinked && contact.crm.status !== 'synced' && (
                <Button icon="refresh" loading={busy} onClick={() => void retryCrm()}>
                  {t('contacts.crm.retry')}
                </Button>
              )}
            </>
          )}
        </Card>
      </TabPanel>

      <ConfirmDialog
        open={archiving}
        title={t('contacts.archiveTitle', { name: contact.displayName })}
        description={t('contacts.archiveText')}
        confirmLabel={t('contacts.archive')}
        busy={busy}
        onCancel={() => setArchiving(false)}
        onConfirm={() => void changeStatus('archived')}
      />
      <Modal
        open={action !== null}
        onClose={() => (setAction(null), setProof(''))}
        title={action ? t(`contacts.consentTab.${action.status === 'given' ? 'give' : action.status === 'withdrawn' ? 'withdraw' : 'object'}Title` as MessageKey, { purpose: t(purposeKey(action.purpose)) }) : ''}
        description={
          action ? t(`contacts.consentTab.${action.status === 'given' ? 'give' : action.status === 'withdrawn' ? 'withdraw' : 'object'}Text` as MessageKey, { purpose: t(purposeKey(action.purpose)) }) : undefined
        }
        footer={
          <>
            <Button onClick={() => (setAction(null), setProof(''))}>{t('contacts.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void recordConsent()}>
              {action ? t(action.status === 'given' ? 'contacts.consentTab.give' : action.status === 'withdrawn' ? 'contacts.consentTab.withdraw' : 'contacts.consentTab.object') : ''}
            </Button>
          </>
        }
      >
        <TextAreaField label={t('contacts.consentTab.proof')} help={t('contacts.consentTab.proofHelp')} value={proof} maxLength={1000} onChange={(e) => setProof(e.target.value)} />
      </Modal>
      <Modal
        open={noting}
        onClose={() => setNoting(false)}
        title={t('contacts.timeline.addNote')}
        footer={
          <>
            <Button onClick={() => setNoting(false)}>{t('contacts.cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={!note.trim()} onClick={() => void addNote()}>
              {t('contacts.save')}
            </Button>
          </>
        }
      >
        <TextAreaField label={t('contacts.timeline.note')} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </Modal>
    </>
  );
}

/** The event's short summary: purpose and status, subject, page, form, order and amount. */
function EventSummary(props: { event: ContactEvent; grouping: Grouping }) {
  const { t } = useI18n();
  const { summary, amount } = props.event;
  const parts: string[] = [];
  if (props.event.type === 'consent_changed' && typeof summary.purpose === 'string' && typeof summary.status === 'string') {
    parts.push(t('contacts.consentChip', { purpose: t(purposeKey(summary.purpose as Purpose)), status: t(consentKey(summary.status as ConsentState)) }));
  } else {
    for (const key of ['subject', 'page', 'event', 'form', 'order', 'text', 'mergedName']) {
      if (typeof summary[key] === 'string') parts.push(summary[key] as string);
    }
  }
  if (amount) parts.push(formatMoney(amount.amount, amount.currency, props.grouping));
  if (!parts.length) return null;
  return (
    <span className="muted">
      {parts.map((part, index) => (
        <span key={`${index}-${part}`}>
          {index > 0 && ' · '}
          <bdi>{part}</bdi>
        </span>
      ))}
    </span>
  );
}
