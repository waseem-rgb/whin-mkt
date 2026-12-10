'use client';

import { Button, buttonClass, CheckboxField, ConfirmDialog, DataGrid, DateField, EmptyState, ErrorState, Modal, PageHeader, SelectField, SupportBanner, TextAreaField, TextField, TimeField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { CONSENT_CHANNELS, CONSENT_HOW, channelKey, howKey } from '@/lib/prospects';
import { useSourceLabel } from './lead-bits';

type Channel = (typeof CONSENT_CHANNELS)[number];
type How = (typeof CONSENT_HOW)[number];
type Status = 'pending' | 'proved' | 'dismissed';
type Reason = 'no_wording' | 'no_channels' | 'not_confirmed';
export type Claim = {
  id: string;
  leadId: string;
  contactId: string;
  brand: { id: string; name: string };
  name: string | null;
  email: string | null;
  phone: string | null;
  source: string;
  channels: Channel[];
  reason: Reason;
  detail: string | null;
  status: Status;
  decidedByName: string | null;
  decidedAt: string | null;
  createdAt: string;
  passportWording: string | null;
};
export type ClaimList = { items: Claim[]; status: Status; pending: number; canEdit: boolean };

const REASON_KEY: Record<Reason, MessageKey> = { no_wording: 'proofs.reason.noWording', no_channels: 'proofs.reason.noChannels', not_confirmed: 'proofs.reason.notConfirmed' };
const STATUS_KEY: Record<Status, MessageKey> = { pending: 'proofs.status.pending', proved: 'proofs.status.proved', dismissed: 'proofs.status.dismissed' };

const today = () => new Date().toLocaleDateString('en-CA');
const nowTime = () => new Date().toTimeString().slice(0, 5);

/**
 * M18-04 (WD-233): Leads › Proof needed. Leads whose source claimed consent without proof were made
 * with no marketing consent; here someone adds the proof (then the consent is recorded) or
 * dismisses the claim (the lead stays without marketing consent).
 */
export function ProofQueuePage(props: { initial: ClaimList; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const [list, setList] = useState(props.initial);
  const [failed, setFailed] = useState(false);
  const [proving, setProving] = useState<Claim | null>(null);
  const [dismissing, setDismissing] = useState<Claim | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(status: Status) {
    const result = await api<ClaimList>(`/v1/lead-proofs?status=${status}`);
    setFailed(!result.ok);
    if (result.ok) setList(result.data);
  }

  async function dismiss() {
    if (!dismissing) return;
    setBusy(true);
    const result = await api<{ status: string }>(`/v1/lead-proofs/${dismissing.id}/dismiss`, { method: 'POST' });
    setBusy(false);
    setDismissing(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('proofs.failed') });
      return;
    }
    toast.show({ tone: 'success', message: t('proofs.dismissed') });
    await load(list.status);
  }

  const pending = list.status === 'pending';
  return (
    <div className="leads-page">
      <PageHeader
        title={t('proofs.title')}
        subtitle={t('proofs.subtitle')}
        count={list.items.length}
        breadcrumbs={[{ label: t('leads.title'), href: '/leads' }, { label: t('proofs.title') }]}
        actions={
          <Link className={buttonClass()} href="/leads">
            {t('prospects.list.back')}
          </Link>
        }
      />
      <SupportBanner title={t('proofs.noteTitle')} text={t('proofs.noteText')} icon="info" />
      <div className="prospect-filters">
        <SelectField
          label={t('proofs.show')}
          value={list.status}
          options={(['pending', 'proved', 'dismissed'] as Status[]).map((value) => ({ value, label: t(STATUS_KEY[value]) }))}
          onChange={(event) => void load(event.target.value as Status)}
        />
      </div>
      {failed ? (
        <ErrorState title={t('proofs.failed')} />
      ) : !list.items.length ? (
        <EmptyState title={pending ? t('proofs.emptyTitle') : t('proofs.emptyOther')} text={pending ? t('proofs.emptyText') : ''} />
      ) : (
        <DataGrid
          label={t('proofs.title')}
          rows={list.items}
          rowKey={(row) => row.id}
          rowActions={
            list.canEdit && pending
              ? (row) => [
                  { id: 'prove', label: t('proofs.prove'), icon: 'check', onSelect: () => setProving(row) },
                  { id: 'dismiss', label: t('proofs.dismiss'), icon: 'close', danger: true, onSelect: () => setDismissing(row) },
                ]
              : undefined
          }
          columns={[
            {
              id: 'person',
              header: t('proofs.col.person'),
              value: (row) => row.name ?? row.email ?? row.phone ?? '',
              render: (row) => (
                <Link href={`/leads/${row.leadId}`}>
                  <bdi>{row.name ?? row.email ?? row.phone}</bdi>
                </Link>
              ),
            },
            { id: 'contact', header: t('proofs.col.contact'), value: (row) => [row.email, row.phone].filter(Boolean).join(' · '), desktopOnly: true },
            { id: 'source', header: t('passports.col.source'), value: (row) => sourceLabel(row.source), mobile: 'subtitle' },
            { id: 'channels', header: t('proofs.col.channels'), value: (row) => (row.channels.length ? row.channels.map((channel) => t(channelKey(channel))).join(', ') : t('proofs.noChannels')), mobile: true },
            { id: 'reason', header: t('proofs.col.reason'), value: (row) => t(REASON_KEY[row.reason]), mobile: true },
            { id: 'brand', header: t('proofs.col.brand'), value: (row) => row.brand.name, desktopOnly: true },
            {
              id: 'when',
              header: pending ? t('proofs.col.received') : t('proofs.col.decided'),
              value: (row) => (pending ? formatDateTime(t, row.createdAt, props.timeZone) : `${formatDateTime(t, row.decidedAt ?? row.createdAt, props.timeZone)} · ${row.decidedByName ?? ''}`),
              mobile: true,
            },
          ]}
        />
      )}
      {proving && (
        <ProveDialog
          claim={proving}
          onClose={() => setProving(null)}
          onDone={() => {
            setProving(null);
            toast.show({ tone: 'success', message: t('proofs.proved') });
            void load('pending');
          }}
        />
      )}
      <ConfirmDialog open={!!dismissing} busy={busy} title={t('proofs.dismissTitle')} description={t('proofs.dismissText')} confirmLabel={t('proofs.dismiss')} onCancel={() => setDismissing(null)} onConfirm={() => void dismiss()} />
    </div>
  );
}

function ProveDialog(props: { claim: Claim; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [channels, setChannels] = useState<Channel[]>(props.claim.channels);
  const [how, setHow] = useState<How | ''>('');
  const [date, setDate] = useState(today());
  const [time, setTime] = useState(nowTime());
  const [wording, setWording] = useState(props.claim.passportWording ?? '');
  const [reference, setReference] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    const consentAt = date && time ? new Date(date + 'T' + time).toISOString() : null;
    const result = await api<{ status: string }>(`/v1/lead-proofs/${props.claim.id}/prove`, { method: 'POST', body: { channels, consentHow: how || null, consentAt, wording, reference } });
    setBusy(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setProblems(fields);
      if (!Object.keys(fields).length) toast.show({ tone: 'error', message: result.problem.message || t('proofs.failed') });
      return;
    }
    props.onDone();
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('proofs.proveTitle')}
      description={t('proofs.proveText')}
      footer={
        <>
          <Button variant="outline" onClick={props.onClose}>
            {t('prospects.convert.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('proofs.proveSubmit')}
          </Button>
        </>
      }
    >
      <div className="prospect-form">
        <fieldset className="prospect-consents">
          <legend>{t('proofs.col.channels')}</legend>
          {CONSENT_CHANNELS.map((channel) => (
            <CheckboxField key={channel} label={t(channelKey(channel))} checked={channels.includes(channel)} onChange={(event) => setChannels((list) => (event.target.checked ? [...list, channel] : list.filter((item) => item !== channel)))} />
          ))}
          {problems.channels && (
            <p className="field-error" role="alert">
              {problems.channels}
            </p>
          )}
        </fieldset>
        <SelectField label={t('prospects.convert.how')} value={how} error={problems.consentHow} required options={[{ value: '', label: t('prospects.finder.choose') }, ...CONSENT_HOW.map((value) => ({ value, label: t(howKey(value)) }))]} onChange={(event) => setHow(event.target.value as How | '')} />
        <div className="prospect-when">
          <DateField label={t('prospects.convert.date')} value={date} error={problems.consentAt} onChange={(event) => setDate(event.target.value)} />
          <TimeField label={t('prospects.convert.time')} value={time} onChange={(event) => setTime(event.target.value)} />
        </div>
        <TextAreaField label={t('passports.wording')} help={props.claim.passportWording ? t('proofs.wordingFromPassport') : t('passports.wordingHelp')} value={wording} maxLength={800} rows={3} error={problems.wording} required onChange={(event) => setWording(event.target.value)} />
        <TextField label={t('proofs.reference')} help={t('proofs.referenceHelp')} value={reference} maxLength={200} error={problems.reference} required onChange={(event) => setReference(event.target.value)} />
      </div>
    </Modal>
  );
}
