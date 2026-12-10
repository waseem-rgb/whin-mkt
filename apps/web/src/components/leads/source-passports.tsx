'use client';

import { Button, buttonClass, CheckboxField, DataGrid, EmptyState, Modal, PageHeader, SelectField, StatusChip, SupportBanner, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { formatDate } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { CONSENT_CHANNELS, channelKey } from '@/lib/prospects';
import { useSourceLabel } from './lead-bits';

type Channel = (typeof CONSENT_CHANNELS)[number];
export const PASSPORT_BASES = ['consent', 'service_reply_only', 'none'] as const;
type Basis = (typeof PASSPORT_BASES)[number];
type Status = 'complete' | 'missing' | 'review_due';
export type Passport = { basis: Basis; channels: Channel[]; wording: string | null; proof: string; ownerId: string | null; ownerName: string | null; reviewedAt: string; reviewedByName: string };
export type PassportItem = { source: string; status: Status; leads90: number; consent90: number; lastLeadAt: string | null; passport: Passport | null };
export type PassportList = { items: PassportItem[]; missing: number; canEdit: boolean };

const TONE: Record<Status, 'success' | 'warning' | 'error'> = { complete: 'success', review_due: 'warning', missing: 'error' };
const BASIS_KEY: Record<Basis, MessageKey> = { consent: 'passports.basis.consent', service_reply_only: 'passports.basis.reply', none: 'passports.basis.none' };
const STATUS_KEY: Record<Status, MessageKey> = { complete: 'passports.status.complete', missing: 'passports.status.missing', review_due: 'passports.status.reviewDue' };
const basisKey = (basis: Basis) => BASIS_KEY[basis];
const statusKey = (status: Status) => STATUS_KEY[status];

/**
 * M18-03 (WD-232): Leads › Source passports. Every source that brought leads in the last 12 months
 * (or has a passport): its legal basis, consent channels and words, where the proof is kept, the
 * owner, and when it was last reviewed. company:edit saves; saving marks it reviewed.
 */
export function SourcePassportsPage(props: { initial: PassportList; members: { id: string; name: string }[]; timeZone: string }) {
  const { t } = useI18n();
  const sourceLabel = useSourceLabel();
  const [list, setList] = useState(props.initial);
  const [editing, setEditing] = useState<PassportItem | null>(null);

  async function reload() {
    const result = await api<PassportList>('/v1/lead-passports');
    if (result.ok) setList(result.data);
  }

  return (
    <div className="leads-page">
      <PageHeader
        title={t('passports.title')}
        subtitle={t('passports.subtitle')}
        count={list.items.length}
        breadcrumbs={[{ label: t('leads.title'), href: '/leads' }, { label: t('passports.title') }]}
        actions={
          <Link className={buttonClass()} href="/leads">
            {t('prospects.list.back')}
          </Link>
        }
      />
      <SupportBanner title={t('passports.noteTitle')} text={t('passports.noteText')} icon="info" />
      {!list.items.length ? (
        <EmptyState title={t('passports.emptyTitle')} text={t('passports.emptyText')} />
      ) : (
        <DataGrid
          label={t('passports.title')}
          rows={list.items}
          rowKey={(row) => row.source}
          onRowOpen={list.canEdit ? (row) => setEditing(row) : undefined}
          rowActions={list.canEdit ? (row) => [{ id: 'edit', label: row.passport ? t('passports.edit') : t('passports.fill'), icon: 'edit', onSelect: () => setEditing(row) }] : undefined}
          columns={[
            { id: 'source', header: t('passports.col.source'), value: (row) => sourceLabel(row.source) },
            { id: 'status', header: t('passports.col.status'), value: (row) => t(statusKey(row.status)), render: (row) => <StatusChip tone={TONE[row.status]}>{t(statusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
            { id: 'basis', header: t('passports.col.basis'), value: (row) => (row.passport ? t(basisKey(row.passport.basis)) : '—') },
            { id: 'leads', header: t('passports.col.leads'), value: (row) => row.leads90, align: 'end' },
            { id: 'consent', header: t('passports.col.consent'), value: (row) => row.consent90, align: 'end', desktopOnly: true },
            { id: 'owner', header: t('passports.col.owner'), value: (row) => row.passport?.ownerName ?? '—', desktopOnly: true },
            { id: 'reviewed', header: t('passports.col.reviewed'), value: (row) => (row.passport ? `${formatDate(t, row.passport.reviewedAt, props.timeZone)} · ${row.passport.reviewedByName}` : '—'), desktopOnly: true },
          ]}
        />
      )}
      {editing && (
        <PassportDialog
          item={editing}
          members={props.members}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}

function PassportDialog(props: { item: PassportItem; members: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const current = props.item.passport;
  const [basis, setBasis] = useState<Basis | ''>(current?.basis ?? '');
  const [channels, setChannels] = useState<Channel[]>(current?.channels ?? []);
  const [wording, setWording] = useState(current?.wording ?? '');
  const [proof, setProof] = useState(current?.proof ?? '');
  const [ownerId, setOwnerId] = useState(current?.ownerId ?? '');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const result = await api<Passport>(`/v1/lead-passports/${props.item.source}`, { method: 'PUT', body: { basis: basis || null, channels, wording, proof, ownerId: ownerId || null } });
    setBusy(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setProblems(fields);
      if (!Object.keys(fields).length) toast.show({ tone: 'error', message: result.problem.message || t('passports.failed') });
      return;
    }
    toast.show({ tone: 'success', message: t('passports.saved') });
    props.onSaved();
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('passports.dialogTitle', { source: sourceLabel(props.item.source) })}
      description={t('passports.dialogText')}
      footer={
        <>
          <Button variant="outline" onClick={props.onClose}>
            {t('prospects.convert.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('passports.save')}
          </Button>
        </>
      }
    >
      <div className="prospect-form">
        <SelectField
          label={t('passports.col.basis')}
          value={basis}
          error={problems.basis}
          required
          options={[{ value: '', label: t('prospects.finder.choose') }, ...PASSPORT_BASES.map((value) => ({ value, label: t(basisKey(value)) }))]}
          onChange={(event) => setBasis(event.target.value as Basis | '')}
        />
        {basis === 'consent' && (
          <>
            <fieldset className="prospect-consents">
              <legend>{t('passports.channels')}</legend>
              {CONSENT_CHANNELS.map((channel) => (
                <CheckboxField key={channel} label={t(channelKey(channel))} checked={channels.includes(channel)} onChange={(event) => setChannels((list) => (event.target.checked ? [...list, channel] : list.filter((item) => item !== channel)))} />
              ))}
              {problems.channels && (
                <p className="field-error" role="alert">
                  {problems.channels}
                </p>
              )}
            </fieldset>
            <TextAreaField label={t('passports.wording')} help={t('passports.wordingHelp')} value={wording} maxLength={2000} rows={3} error={problems.wording} required onChange={(event) => setWording(event.target.value)} />
          </>
        )}
        <TextField label={t('passports.proof')} help={t('passports.proofHelp')} value={proof} maxLength={500} error={problems.proof} required onChange={(event) => setProof(event.target.value)} />
        <SelectField label={t('passports.col.owner')} value={ownerId} error={problems.ownerId} options={[{ value: '', label: t('passports.noOwner') }, ...props.members.map((member) => ({ value: member.id, label: member.name }))]} onChange={(event) => setOwnerId(event.target.value)} />
      </div>
    </Modal>
  );
}
