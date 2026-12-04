'use client';

import { Button, Card, Chip, ConfirmDialog, DataGrid, DateField, EmptyState, ErrorState, FilterSelect, type GridColumn, Modal, SelectField, SideSheet, Skeleton, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Grouping } from '@/i18n/format';
import { formatDate } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { CHANNELS, channelKey } from '@/lib/plans';
import { type Entry, fileToBase64, type SpendSourceName, type Target } from '@/lib/spend';
import { Money } from '../plans/plan-editors';
import { TargetSelect } from './budget-spend';

type Draft = { date: string; amount: string; vendor: string; description: string; channel: string; status: 'committed' | 'actual'; target: string; originalCurrency: string; originalAmount: string; rateNote: string; receipt: Entry['receipt'] };

const empty = (): Draft => ({ date: new Date().toISOString().slice(0, 10), amount: '', vendor: '', description: '', channel: '', status: 'actual', target: '', originalCurrency: '', originalAmount: '', rateNote: '', receipt: null });

/** M03-04: built-in spend entries — list with filters, add/edit side sheet with receipt, import. */
export function SpendEntries(props: { currency: string; source: SpendSourceName; canEdit: boolean; targets: Target[]; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<Entry[] | null | 'error'>(null);
  const [status, setStatus] = useState('');
  const [tag, setTag] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [removing, setRemoving] = useState<Entry | null>(null);
  const [importing, setImporting] = useState(false);

  const reload = useCallback(() => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (tag) params.set('tag', tag);
    if (query.trim()) params.set('q', query.trim());
    void api<{ items: Entry[] }>(`/v1/spend/entries?${params}`).then((result) => setItems(result.ok ? result.data.items : 'error'));
  }, [status, tag, query]);
  useEffect(reload, [reload]);

  const open = (entry: Entry | null) =>
    setEditing({
      id: entry?.id ?? null,
      draft: entry
        ? { date: entry.date, amount: entry.amount, vendor: entry.vendor, description: entry.description, channel: entry.channel ?? '', status: entry.status, target: entry.planId ? `${entry.planId}|${entry.slotId}` : '', originalCurrency: entry.original?.currency ?? '', originalAmount: entry.original?.amount ?? '', rateNote: entry.original?.rateNote ?? '', receipt: entry.receipt }
        : empty(),
    });

  const columns: GridColumn<Entry>[] = [
    {
      id: 'vendor',
      header: t('spend.col.vendor'),
      value: (row) => row.vendor,
      render: (row) => (
        <span className="spend-line-cell">
          <span>
            <bdi>{row.vendor}</bdi> {row.sample && <Chip>{t('spend.sample')}</Chip>} {row.imported && <Chip>{t('spend.imported')}</Chip>} {row.synced && <Chip>{t('spend.synced')}</Chip>} {!row.counted && <Chip>{t('spend.notCounted')}</Chip>}
          </span>
          {row.description && <span className="spend-muted spend-small"><bdi>{row.description}</bdi></span>}
        </span>
      ),
      mobile: 'title',
      pinned: true,
    },
    { id: 'date', header: t('spend.col.date'), value: (row) => row.date, render: (row) => formatDate(t, `${row.date}T12:00:00Z`, 'UTC'), mobile: true },
    { id: 'status', header: t('spend.col.status'), value: (row) => t(`spend.status.${row.status}` as const), render: (row) => <StatusChip tone={row.status === 'actual' ? 'success' : 'warning'}>{t(`spend.status.${row.status}` as const)}</StatusChip>, mobile: 'subtitle' },
    { id: 'tag', header: t('spend.col.tag'), value: (row) => row.line?.campaignName ?? '', render: (row) => (row.line ? <bdi>{`${row.line.period} · ${row.line.campaignName} · ${t(channelKey(row.line.channel))}`}</bdi> : <span className="spend-muted">{t('spend.untagged')}</span>), desktopOnly: true },
    { id: 'receipt', header: t('spend.col.receipt'), value: (row) => row.receipt?.fileName ?? '', render: (row) => (row.receipt ? <a href={`/api/v1/spend/receipts/${row.receipt.id}`}>{t('spend.receipt.open')}</a> : '—'), desktopOnly: true },
    { id: 'amount', header: t('spend.col.amount'), value: (row) => row.amount, render: (row) => <Money value={row.amount} currency={row.currency} grouping={props.grouping} />, align: 'end', mobile: true },
  ];

  return (
    <Card
      title={t('spend.tab.entries')}
      actions={
        props.canEdit ? (
          <div className="spend-actions">
            <Button icon="upload" onClick={() => setImporting(true)}>
              {t('spend.import')}
            </Button>
            <Button variant="primary" icon="add" onClick={() => open(null)}>
              {t('spend.add')}
            </Button>
          </div>
        ) : undefined
      }
    >
      {props.source === 'finance' && <p className="plan-banner" role="note">{t('spend.notCountedBanner')}</p>}
      {items === null ? (
        <Skeleton lines={5} />
      ) : items === 'error' ? (
        <ErrorState title={t('spend.loadFailed')} />
      ) : (
        <DataGrid
          label={t('spend.tab.entries')}
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          rowLabel={(row) => row.vendor}
          total={items.length}
          onRowOpen={props.canEdit ? (row) => (row.synced ? undefined : open(row)) : undefined}
          search={{ value: query, onChange: setQuery, placeholder: t('spend.search') }}
          filters={
            <>
              <FilterSelect label={t('spend.filter.status')} value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: '', label: t('spend.filter.all') }, { value: 'committed', label: t('spend.status.committed') }, { value: 'actual', label: t('spend.status.actual') }]} />
              <FilterSelect label={t('spend.filter.tag')} value={tag} onChange={(e) => setTag(e.target.value)} options={[{ value: '', label: t('spend.filter.all') }, { value: 'tagged', label: t('spend.filter.tagged') }, { value: 'untagged', label: t('spend.filter.untagged') }]} />
            </>
          }
          rowActions={
            props.canEdit
              ? (row) => row.synced ? [] : [
                  { id: 'edit', label: t('spend.edit'), icon: 'edit', onSelect: () => open(row) },
                  { id: 'remove', label: t('spend.remove'), icon: 'delete', danger: true, onSelect: () => setRemoving(row) },
                ]
              : undefined
          }
          empty={<EmptyState icon="empty" title={t('spend.emptyTitle')} text={t('spend.emptyText')} />}
        />
      )}
      {editing && (
        <EntrySheet
          id={editing.id}
          initial={editing.draft}
          currency={props.currency}
          targets={props.targets}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast.show({ tone: 'success', message: t('spend.saved') });
            reload();
          }}
        />
      )}
      {importing && (
        <ImportModal
          onClose={() => setImporting(false)}
          onDone={(n) => {
            setImporting(false);
            toast.show({ tone: 'success', message: t('spend.import.done', { n: String(n) }) });
            reload();
          }}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t('spend.remove')}
        description={removing ? `${removing.vendor} · ${removing.currency} ${removing.amount}` : ''}
        confirmLabel={t('spend.remove')}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const entry = removing;
          setRemoving(null);
          if (entry)
            void api(`/v1/spend/entries/${entry.id}/remove`, { method: 'POST', body: {} }).then((result) => {
              toast.show(result.ok ? { tone: 'success', message: t('spend.removed') } : { tone: 'error', message: result.problem.message });
              reload();
            });
        }}
      />
    </Card>
  );
}

function EntrySheet(props: { id: string | null; initial: Draft; currency: string; targets: Target[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [draft, setDraft] = useState(props.initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(props.initial);

  async function attach(file: File) {
    setUploading(true);
    const result = await api<NonNullable<Draft['receipt']>>('/v1/spend/receipts', { method: 'POST', body: { fileName: file.name, content: await fileToBase64(file) } });
    setUploading(false);
    if (!result.ok) {
      setErrors((current) => ({ ...current, receiptId: result.problem.message }));
      return;
    }
    setErrors(({ receiptId: _drop, ...rest }) => rest);
    set({ receipt: result.data });
  }

  async function save() {
    const [planId, slotId] = draft.target ? draft.target.split('|') : [null, null];
    const body = {
      date: draft.date,
      amount: draft.amount,
      vendor: draft.vendor,
      description: draft.description,
      channel: draft.channel || null,
      status: draft.status,
      planId,
      slotId,
      originalCurrency: draft.originalCurrency.trim().toUpperCase() || null,
      originalAmount: draft.originalAmount || null,
      rateNote: draft.rateNote || null,
      receiptId: draft.receipt?.id ?? null,
    };
    setBusy(true);
    const result = await api(props.id ? `/v1/spend/entries/${props.id}` : '/v1/spend/entries', { method: props.id ? 'PATCH' : 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onSaved();
  }

  return (
    <SideSheet
      open
      dirty={dirty}
      onClose={props.onClose}
      title={props.id ? t('spend.form.editTitle') : t('spend.form.addTitle')}
      description={t('spend.form.text', { currency: props.currency })}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('spend.cancel')}</Button>
          <Button variant="primary" icon="save" disabled={busy || uploading} onClick={() => void save()}>
            {t('spend.save')}
          </Button>
        </>
      )}
    >
      <div className="spend-form">
        <DateField label={t('spend.form.date')} required value={draft.date} error={errors.date} onChange={(e) => set({ date: e.target.value })} />
        <TextField label={t('spend.form.amount', { currency: props.currency })} required inputMode="decimal" dir="ltr" value={draft.amount} error={errors.amount} onChange={(e) => set({ amount: e.target.value })} />
        <TextField label={t('spend.form.vendor')} required maxLength={120} value={draft.vendor} error={errors.vendor} onChange={(e) => set({ vendor: e.target.value })} />
        <TextField label={t('spend.form.description')} maxLength={500} value={draft.description} error={errors.description} onChange={(e) => set({ description: e.target.value })} />
        <SelectField label={t('spend.form.status')} value={draft.status} options={[{ value: 'actual', label: t('spend.status.actual') }, { value: 'committed', label: t('spend.status.committed') }]} onChange={(e) => set({ status: e.target.value as Draft['status'] })} />
        <SelectField label={t('spend.form.channel')} value={draft.channel} placeholder={t('spend.form.noChannel')} error={errors.channel} options={CHANNELS.map((channel) => ({ value: channel, label: t(channelKey(channel)) }))} onChange={(e) => set({ channel: e.target.value })} />
        <TargetSelect targets={props.targets} value={draft.target} allowNone error={errors.slotId} onChange={(target) => set({ target })} />
        <fieldset className="spend-fieldset">
          <legend>{t('spend.form.original')}</legend>
          <TextField label={t('spend.form.originalCurrency')} maxLength={3} dir="ltr" value={draft.originalCurrency} error={errors.originalCurrency} onChange={(e) => set({ originalCurrency: e.target.value.toUpperCase() })} />
          <TextField label={t('spend.form.originalAmount')} inputMode="decimal" dir="ltr" value={draft.originalAmount} error={errors.originalAmount} onChange={(e) => set({ originalAmount: e.target.value })} />
          <TextField label={t('spend.form.rateNote')} maxLength={120} value={draft.rateNote} error={errors.rateNote} onChange={(e) => set({ rateNote: e.target.value })} />
        </fieldset>
        <div className="spend-receipt">
          <span className="plan-strong">{t('spend.form.receipt')}</span>
          {draft.receipt ? (
            <span className="spend-actions">
              <span>{t('spend.form.receiptAttached', { name: draft.receipt.fileName })}</span>
              <Button icon="delete" onClick={() => set({ receipt: null })}>
                {t('spend.form.receiptRemove')}
              </Button>
            </span>
          ) : (
            <Button icon="attach" disabled={uploading} onClick={() => fileInput.current?.click()}>
              {uploading ? t('spend.form.receiptUploading') : t('spend.form.receiptUpload')}
            </Button>
          )}
          <input ref={fileInput} type="file" hidden accept="application/pdf,image/jpeg,image/png" aria-label={t('spend.form.receiptUpload')} onChange={(e) => e.target.files?.[0] && void attach(e.target.files[0])} />
          {errors.receiptId && <p className="spend-error" role="alert">{errors.receiptId}</p>}
          <p className="spend-muted spend-small">{t('spend.form.noScan')}</p>
        </div>
      </div>
    </SideSheet>
  );
}

type Upload = { id: string; headings: string[]; rowCount: number; suggested: Record<string, string>; targets: string[] };
type Preview = { rows: number; valid: number; total: string; currency: string; errors: { row: number; column: string | null; message: string }[]; errorCount: number };

/** Upload → match columns → check rows → import all or nothing. */
function ImportModal(props: { onClose: () => void; onDone: (n: number) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [upload, setUpload] = useState<Upload | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function pick(file: File) {
    setBusy(true);
    const result = await api<Upload>('/v1/spend/imports', { method: 'POST', body: { fileName: file.name, content: await fileToBase64(file) } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setUpload(result.data);
    setMapping(result.data.suggested);
    setPreview(null);
  }
  async function check() {
    if (!upload) return;
    setBusy(true);
    const result = await api<Preview>(`/v1/spend/imports/${upload.id}/preview`, { method: 'POST', body: { mapping } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setPreview(result.data);
  }
  async function commit() {
    if (!upload) return;
    setBusy(true);
    const result = await api<{ created: number }>(`/v1/spend/imports/${upload.id}/commit`, { method: 'POST', body: { mapping } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    props.onDone(result.data.created);
  }
  const ready = preview && preview.errorCount === 0 && preview.valid > 0;
  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('spend.import.title')}
      description={t('spend.import.text')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('spend.cancel')}</Button>
          {upload && !ready && (
            <Button variant="primary" disabled={busy} onClick={() => void check()}>
              {t('spend.import.preview')}
            </Button>
          )}
          {ready && (
            <Button variant="primary" disabled={busy} onClick={() => void commit()}>
              {t('spend.import.commit', { n: String(preview.valid) })}
            </Button>
          )}
        </>
      }
    >
      <div className="spend-form">
        <Button icon="upload" disabled={busy} onClick={() => fileInput.current?.click()}>
          {t('spend.import.pick')}
        </Button>
        <input ref={fileInput} type="file" hidden accept=".csv,.txt,.xlsx" aria-label={t('spend.import.file')} onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])} />
        {upload && (
          <fieldset className="spend-fieldset">
            <legend>{t('spend.import.mapping')}</legend>
            {upload.headings.map((heading) => (
              <SelectField
                key={heading}
                label={heading}
                value={mapping[heading] ?? ''}
                placeholder={t('spend.import.ignore')}
                options={upload.targets.map((target) => ({ value: target, label: t(`spend.import.target.${target}` as 'spend.import.target.date') }))}
                onChange={(e) => (setMapping((current) => ({ ...current, [heading]: e.target.value })), setPreview(null))}
              />
            ))}
          </fieldset>
        )}
        {preview && (
          <div role="status">
            <p className="plan-strong">{t('spend.import.summary', { valid: String(preview.valid), rows: String(preview.rows), total: `${preview.currency} ${preview.total}` })}</p>
            {preview.errorCount > 0 && (
              <>
                <p className="spend-error">{t('spend.import.errors', { n: String(preview.errorCount) })}</p>
                <ul className="spend-errors">
                  {preview.errors.map((error, index) => (
                    <li key={index}>{t('spend.import.rowError', { row: String(error.row), column: error.column ? ` · ${error.column}` : '', message: error.message })}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
