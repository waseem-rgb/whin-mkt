'use client';

import {
  Breadcrumbs,
  Button,
  Card,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  FactList,
  type GridColumn,
  HistoryList,
  Modal,
  PageHeader,
  SelectField,
  StatusChip,
  TextAreaField,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { DUE_TONES, part, RECEIVED_VIA, REQUEST_TYPES, type RequestDetail, type RightsRequest, STATUS_TONES, unconfirmed } from '@/lib/privacy';

const day = (value: string) => `${value}T12:00:00Z`;

function DueChip(props: { request: RightsRequest }) {
  const { t } = useI18n();
  if (props.request.due === 'on_time' || props.request.due === 'closed' || props.request.due === 'not_started') return null;
  return <StatusChip tone={DUE_TONES[props.request.due]}>{t(`privacy.due.${part(props.request.due)}` as MessageKey)}</StatusChip>;
}

/** Settings → Privacy requests (M01-05): the request log; record a request; the STOP test form (M01-08). */
export function PrivacyRequests(props: {
  items: RightsRequest[];
  responseDays: number;
  contacts: { id: string; displayName: string }[];
  canTestKeywords: boolean;
  timeZone: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ contactId: '', type: 'access', receivedVia: 'email', details: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [test, setTest] = useState({ channel: 'sms', from: '', text: 'STOP' });
  const [testResult, setTestResult] = useState<{ keyword: string | null; result: string; contacts: number; reply: string | null } | null>(null);
  const rows = filter === 'open' ? props.items.filter((item) => item.status === 'new' || item.status === 'in_progress') : props.items;
  const overdue = props.items.filter((item) => item.due === 'overdue').length;

  async function save() {
    const result = await api<RightsRequest>('/v1/privacy/requests', { method: 'POST', body: { ...form, details: form.details || null } });
    if (!result.ok) {
      setErrors(Object.fromEntries(result.problem.fields.map((field) => [field.field, field.message])));
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setAdding(false);
    toast.show({ tone: 'success', message: t('privacy.recorded', { number: result.data.number }) });
    router.push(`/settings/privacy-requests/${result.data.id}`);
  }

  async function runTest() {
    const result = await api<NonNullable<typeof testResult>>('/v1/privacy/inbound-test', { method: 'POST', body: test });
    if (!result.ok) toast.show({ tone: 'error', message: result.problem.message });
    else setTestResult(result.data);
  }

  const columns: GridColumn<RightsRequest>[] = [
    { id: 'number', header: t('privacy.col.number'), value: (row) => row.number, render: (row) => <Link href={`/settings/privacy-requests/${row.id}`}>#{row.number}</Link>, mobile: 'title' },
    { id: 'person', header: t('privacy.col.person'), value: (row) => (row.contact.erased ? t('privacy.erasedPerson') : row.contact.displayName), render: (row) => <bdi>{row.contact.erased ? t('privacy.erasedPerson') : row.contact.displayName}</bdi>, mobile: 'subtitle' },
    { id: 'type', header: t('privacy.col.type'), value: (row) => t(`privacy.type.${row.type}` as MessageKey), mobile: true },
    { id: 'received', header: t('privacy.col.received'), value: (row) => formatDate(t, row.receivedAt, props.timeZone) },
    {
      id: 'due',
      header: t('privacy.col.due'),
      value: (row) => row.dueOn ?? '',
      render: (row) => (
        <span className="privacy-due">
          {row.dueOn ? formatDate(t, day(row.dueOn), 'UTC') : t('privacy.dueNotStarted')} <DueChip request={row} />
        </span>
      ),
      mobile: true,
    },
    {
      id: 'status',
      header: t('privacy.col.status'),
      value: (row) => t(`privacy.status.${part(row.status)}` as MessageKey),
      render: (row) => <StatusChip tone={STATUS_TONES[row.status]}>{t(`privacy.status.${part(row.status)}` as MessageKey)}</StatusChip>,
      mobile: true,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('privacy.title')}
        count={rows.length}
        subtitle={t('privacy.subtitle', { days: props.responseDays })}
        actions={
          <Button variant="primary" icon="add" onClick={() => setAdding(true)}>
            {t('privacy.add')}
          </Button>
        }
      />
      {overdue > 0 && (
        <p className="privacy-alert" role="status">
          {t('privacy.overdueBanner', { count: overdue })}
        </p>
      )}
      <Card>
        <DataGrid
          label={t('privacy.title')}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          onRowOpen={(row) => router.push(`/settings/privacy-requests/${row.id}`)}
          filters={
            <SelectField
              label={t('privacy.filter')}
              value={filter}
              onChange={(event) => setFilter(event.target.value as 'open' | 'all')}
              options={[
                { value: 'open', label: t('privacy.filter.open') },
                { value: 'all', label: t('privacy.filter.all') },
              ]}
            />
          }
          empty={<EmptyState icon="success" title={t('privacy.emptyTitle')} text={t('privacy.emptyText')} />}
        />
      </Card>

      {props.canTestKeywords && (
        <Card className="privacy-test">
          <h2>{t('privacy.test.title')}</h2>
          <p className="muted">{t('privacy.test.intro')}</p>
          <div className="privacy-test-fields">
            <SelectField
              label={t('privacy.test.channel')}
              value={test.channel}
              onChange={(event) => setTest({ ...test, channel: event.target.value })}
              options={[
                { value: 'sms', label: 'SMS' },
                { value: 'whatsapp', label: 'WhatsApp' },
              ]}
            />
            <TextField label={t('privacy.test.from')} dir="ltr" value={test.from} onChange={(event) => setTest({ ...test, from: event.target.value })} />
            <TextField label={t('privacy.test.text')} value={test.text} onChange={(event) => setTest({ ...test, text: event.target.value })} />
          </div>
          <div className="import-actions">
            <Button onClick={runTest} disabled={!test.from.trim() || !test.text.trim()}>
              {t('privacy.test.send')}
            </Button>
          </div>
          {testResult && (
            <div className="privacy-test-result" role="status">
              <StatusChip tone={testResult.result === 'opted_out' || testResult.result === 'opted_in' ? 'success' : 'neutral'}>{t(`privacy.test.result.${part(testResult.result)}` as MessageKey)}</StatusChip>
              {testResult.reply && (
                <p>
                  {t('privacy.test.reply')} <q dir="auto">{testResult.reply}</q>
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title={t('privacy.add')}
        footer={
          <>
            <Button onClick={() => setAdding(false)}>{t('contacts.cancel')}</Button>
            <Button variant="primary" onClick={save} disabled={!form.contactId}>
              {t('privacy.save')}
            </Button>
          </>
        }
      >
        <p className="muted">{t('privacy.addIntro', { days: props.responseDays })}</p>
        <SelectField
          label={t('privacy.field.person')}
          required
          placeholder={t('privacy.field.personPick')}
          value={form.contactId}
          error={errors.contactId}
          onChange={(event) => setForm({ ...form, contactId: event.target.value })}
          options={props.contacts.map((contact) => ({ value: contact.id, label: contact.displayName }))}
        />
        <SelectField label={t('privacy.field.type')} value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })} options={REQUEST_TYPES.map((type) => ({ value: type, label: t(`privacy.type.${type}` as MessageKey) }))} />
        <SelectField label={t('privacy.field.via')} value={form.receivedVia} onChange={(event) => setForm({ ...form, receivedVia: event.target.value })} options={RECEIVED_VIA.map((via) => ({ value: via, label: t(`privacy.via.${part(via)}` as MessageKey) }))} />
        <TextAreaField label={t('privacy.field.details')} value={form.details} maxLength={2000} error={errors.details} onChange={(event) => setForm({ ...form, details: event.target.value })} />
      </Modal>
    </>
  );
}

/** One request: facts, actions (export, erase, objection/withdrawal, status) and history. */
export function PrivacyRequestDetail(props: { detail: RequestDetail; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [detail, setDetail] = useState(props.detail);
  const [erasing, setErasing] = useState(false);
  const [closing, setClosing] = useState<'completed' | 'rejected' | null>(null);
  const [outcome, setOutcome] = useState('');
  const [busy, setBusy] = useState(false);
  const request = detail.request;
  const open = request.status === 'new' || request.status === 'in_progress';
  const waiting = unconfirmed(request);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState('');

  async function act(path: string, body?: unknown) {
    setBusy(true);
    const result = await api<RequestDetail>(`/v1/privacy/requests/${request.id}/${path}`, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return false;
    }
    setDetail(result.data);
    router.refresh();
    return true;
  }

  return (
    <>
      {/* In this client component: Next.js cannot hand the Link component across from a server page. */}
      <Breadcrumbs linkAs={Link} items={[{ label: t('privacy.title'), href: '/settings/privacy-requests' }, { label: `#${request.number}` }]} />
      <PageHeader
        title={t('privacy.detailTitle', { number: request.number })}
        subtitle={t(`privacy.type.${request.type}` as MessageKey)}
        actions={
          <span className="privacy-chips">
            <StatusChip tone={STATUS_TONES[request.status]}>{t(`privacy.status.${part(request.status)}` as MessageKey)}</StatusChip>
            <DueChip request={request} />
          </span>
        }
      />
      <div className="privacy-detail">
        <Card>
          <FactList
            facts={[
              {
                id: 'person',
                label: t('privacy.col.person'),
                value: request.contact.erased ? t('privacy.erasedPerson') : <Link href={`/audience/${request.contact.id}`}>{request.contact.displayName}</Link>,
              },
              { id: 'type', label: t('privacy.col.type'), value: t(`privacy.type.${request.type}` as MessageKey) },
              { id: 'via', label: t('privacy.field.via'), value: t(`privacy.via.${part(request.receivedVia)}` as MessageKey) },
              { id: 'received', label: t('privacy.col.received'), value: formatDateTime(t, request.receivedAt, props.timeZone) },
              { id: 'due', label: t('privacy.col.due'), value: request.dueOn ? formatDate(t, day(request.dueOn), 'UTC') : t('privacy.dueNotStarted') },
              { id: 'by', label: t('privacy.recordedBy'), value: request.recordedBy },
              { id: 'details', label: t('privacy.field.details'), value: request.details },
              { id: 'outcome', label: t('privacy.outcome'), value: request.outcome },
            ]}
          />
        </Card>
        <Card className="privacy-actions">
          <h2>{t('privacy.actions')}</h2>
          <p className="muted small">{t(`privacy.help.${request.type}` as MessageKey)}</p>
          {waiting && (
            <div className="privacy-unconfirmed" role="status">
              <p>
                <strong>{t('privacy.notConfirmed')}</strong>
              </p>
              <p className="muted small">{t(request.status === 'awaiting_confirmation' ? 'privacy.awaitingHelp' : 'privacy.identityHelp')}</p>
              <div className="import-actions">
                <Button disabled={busy} onClick={() => setChecking(true)}>
                  {t('privacy.verifyIdentity')}
                </Button>
                <Button disabled={busy} onClick={() => setClosing('rejected')}>
                  {t('privacy.reject')}
                </Button>
              </div>
            </div>
          )}
          {!request.contact.erased && !waiting && (
            <div className="import-actions">
              <a className="btn btn-outline" href={`/api/v1/privacy/requests/${request.id}/export?format=json`} download>
                {t('privacy.exportJson')}
              </a>
              <a className="btn btn-outline" href={`/api/v1/privacy/requests/${request.id}/export?format=pdf`} download>
                {t('privacy.exportPdf')}
              </a>
            </div>
          )}
          {open && !waiting && (
            <div className="import-actions">
              {request.status === 'new' && (
                <Button disabled={busy} onClick={() => act('status', { status: 'in_progress' })}>
                  {t('privacy.start')}
                </Button>
              )}
              {request.type === 'erasure' && !request.contact.erased && (
                <Button variant="danger" disabled={busy} onClick={() => setErasing(true)}>
                  {t('privacy.erase')}
                </Button>
              )}
              {(request.type === 'objection' || request.type === 'withdrawal') && (
                <Button variant="primary" disabled={busy} onClick={() => act('apply-consent')}>
                  {t(`privacy.apply.${request.type}` as MessageKey)}
                </Button>
              )}
              {request.type !== 'erasure' && request.type !== 'objection' && request.type !== 'withdrawal' && (
                <Button variant="primary" disabled={busy} onClick={() => setClosing('completed')}>
                  {t('privacy.complete')}
                </Button>
              )}
              <Button disabled={busy} onClick={() => setClosing('rejected')}>
                {t('privacy.reject')}
              </Button>
            </div>
          )}
        </Card>
        <Card>
          <h2>{t('privacy.history')}</h2>
          <HistoryList
            label={t('privacy.history')}
            entries={detail.history.map((item, index) => ({
              id: String(index),
              who: item.actor ?? t('privacy.system'),
              what: t(`privacy.event.${part(item.event)}` as MessageKey),
              when: formatDateTime(t, item.at, props.timeZone),
              comment: item.note ?? undefined,
            }))}
          />
        </Card>
      </div>
      <ConfirmDialog
        open={erasing}
        onCancel={() => setErasing(false)}
        onConfirm={async () => {
          if (await act('erase', { confirm: 'ERASE' })) toast.show({ tone: 'success', message: t('privacy.erased') });
          setErasing(false);
        }}
        title={t('privacy.eraseTitle')}
        description={t('privacy.eraseText')}
        confirmLabel={t('privacy.erase')}
        typeToConfirm="ERASE"
        busy={busy}
      />
      <Modal
        open={checking}
        onClose={() => setChecking(false)}
        title={t('privacy.verifyIdentity')}
        footer={
          <>
            <Button onClick={() => setChecking(false)}>{t('contacts.cancel')}</Button>
            <Button
              variant="primary"
              disabled={busy || !note.trim()}
              onClick={async () => {
                if (await act('verify-identity', { note: note.trim() })) {
                  setChecking(false);
                  toast.show({ tone: 'success', message: t('privacy.identityChecked') });
                }
              }}
            >
              {t('privacy.verifyIdentity')}
            </Button>
          </>
        }
      >
        <p className="muted small">{t('privacy.verifyIdentityText')}</p>
        <TextAreaField label={t('privacy.verifyIdentityNote')} required value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} />
      </Modal>
      <Modal
        open={closing !== null}
        onClose={() => setClosing(null)}
        title={closing === 'rejected' ? t('privacy.reject') : t('privacy.complete')}
        footer={
          <>
            <Button onClick={() => setClosing(null)}>{t('contacts.cancel')}</Button>
            <Button
              variant="primary"
              disabled={busy || (closing === 'rejected' && !outcome.trim())}
              onClick={async () => {
                if (await act('status', { status: closing, outcome: outcome || null })) setClosing(null);
              }}
            >
              {closing === 'rejected' ? t('privacy.reject') : t('privacy.complete')}
            </Button>
          </>
        }
      >
        <TextAreaField label={closing === 'rejected' ? t('privacy.rejectReason') : t('privacy.outcome')} required={closing === 'rejected'} value={outcome} maxLength={2000} onChange={(event) => setOutcome(event.target.value)} />
      </Modal>
    </>
  );
}
