'use client';

import { Button, Card, CheckboxField, DataGrid, FilterSelect, type GridColumn, KpiCard, KpiStrip, Modal, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { SUPPRESSION_REASONS, SUPPRESSION_TONE, type Suppression, type SuppressionPage, suppressionReasonKey, suppressionSourceKey } from '@/lib/sends';

type Filters = { q: string; reason: string; brandId: string; state: 'active' | 'lifted' | 'all' };

function queryOf(filters: Filters, before?: string | null): string {
  const query = new URLSearchParams();
  if (filters.q.trim()) query.set('q', filters.q.trim());
  if (filters.reason) query.set('reason', filters.reason);
  if (filters.brandId) query.set('brandId', filters.brandId);
  query.set('state', filters.state);
  if (before) query.set('before', before);
  return query.toString();
}

/** Settings › Channels › Suppression list (M06-04). */
export function SuppressionList(props: { first: SuppressionPage; brands: { id: string; name: string }[]; agency: boolean; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [filters, setFilters] = useState<Filters>({ q: '', reason: '', brandId: '', state: 'active' });
  const [page, setPage] = useState<SuppressionPage>(props.first);
  const [items, setItems] = useState<Suppression[]>(props.first.items);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [lifting, setLifting] = useState<Suppression | null>(null);
  const first = useRef(true);
  const can = props.first.can;

  async function load(next: Filters, before?: string | null) {
    setLoading(true);
    const result = await api<SuppressionPage>(`/v1/email/suppressions?${queryOf(next, before)}`);
    setLoading(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setPage(result.data);
    setItems((current) => (before ? [...current, ...result.data.items] : result.data.items));
  }

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => void load(filters), 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  const columns: GridColumn<Suppression>[] = [
    {
      id: 'email',
      header: t('sends.suppression.col.email'),
      value: (row) => row.email,
      render: (row) => (row.contactId ? <Link href={`/contacts/${row.contactId}`}><bdi dir="ltr">{row.email}</bdi></Link> : <bdi dir="ltr">{row.email}</bdi>),
      mobile: 'title',
      pinned: true,
    },
    { id: 'reason', header: t('sends.suppression.col.reason'), value: (row) => row.reason, render: (row) => <StatusChip tone={SUPPRESSION_TONE[row.reason] ?? 'neutral'}>{t(suppressionReasonKey(row.reason))}</StatusChip>, mobile: 'subtitle' },
    { id: 'source', header: t('sends.suppression.col.source'), value: (row) => row.source, render: (row) => t(suppressionSourceKey(row.source)), desktopOnly: true },
    { id: 'brand', header: t('sends.suppression.col.brand'), value: (row) => row.brand?.name ?? '', render: (row) => row.brand?.name ?? t('sends.suppression.allBrands') },
    { id: 'added', header: t('sends.suppression.col.added'), value: (row) => row.createdAt, render: (row) => formatDateTime(t, row.createdAt, props.timeZone) },
    {
      id: 'state',
      header: t('sends.suppression.col.state'),
      value: (row) => (row.liftedAt ? 'lifted' : 'active'),
      render: (row) => (row.liftedAt ? <span title={row.liftReason ?? ''}>{t('sends.suppression.liftedBy', { name: row.liftedBy ?? '–', when: formatDateTime(t, row.liftedAt, props.timeZone) })}</span> : t('sends.suppression.active')),
      desktopOnly: true,
    },
    { id: 'note', header: t('sends.suppression.col.note'), value: (row) => row.note ?? row.liftReason ?? '', desktopOnly: true },
  ];

  const counts = page.counts;
  const n = (value: number | undefined) => formatNumber(value ?? 0, props.grouping);
  return (
    <div className="settings-stack">
      <p className="muted settings-note">
        <Link href="/settings/channels">{t('sends.suppression.back')}</Link>
      </p>
      <Card
        title={t('sends.suppression.title')}
        titleAs="h2"
        icon="lock"
        actions={
          <div className="send-actions">
            {can.export && (
              <a className="btn btn-outline" href={`/api/v1/email/suppressions/export?${queryOf(filters)}`} download>
                {t('sends.suppression.export')}
              </a>
            )}
            {can.add && (
              <Button variant="primary" icon="add" onClick={() => setAdding(true)}>
                {t('sends.suppression.add')}
              </Button>
            )}
          </div>
        }
      >
        <p className="send-muted">{t('sends.suppression.subtitle')}</p>
      </Card>
      <KpiStrip label={t('sends.suppression.counts')}>
        {SUPPRESSION_REASONS.map((reason) => (
          <KpiCard key={reason} label={t(suppressionReasonKey(reason))} value={n(counts[reason])} />
        ))}
      </KpiStrip>
      {!can.search && <p className="send-muted">{t('sends.suppression.masked')}</p>}
      <DataGrid
        label={t('sends.suppression.title')}
        columns={columns}
        rows={items}
        rowKey={(row) => row.id}
        loading={loading}
        total={items.length}
        search={can.search ? { value: filters.q, onChange: (q) => setFilters((current) => ({ ...current, q })), placeholder: t('sends.suppression.search') } : undefined}
        filters={
          <>
            <FilterSelect
              label={t('sends.suppression.col.reason')}
              value={filters.reason}
              onChange={(e) => setFilters((current) => ({ ...current, reason: e.target.value }))}
              options={[{ value: '', label: t('sends.suppression.allReasons') }, ...SUPPRESSION_REASONS.map((value) => ({ value, label: t(suppressionReasonKey(value)) }))]}
            />
            <FilterSelect
              label={t('sends.suppression.col.brand')}
              value={filters.brandId}
              onChange={(e) => setFilters((current) => ({ ...current, brandId: e.target.value }))}
              options={[{ value: '', label: t('sends.suppression.anyBrand') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
            />
            <FilterSelect
              label={t('sends.suppression.col.state')}
              value={filters.state}
              onChange={(e) => setFilters((current) => ({ ...current, state: e.target.value as Filters['state'] }))}
              options={[
                { value: 'active', label: t('sends.suppression.state.active') },
                { value: 'lifted', label: t('sends.suppression.state.lifted') },
                { value: 'all', label: t('sends.suppression.state.all') },
              ]}
            />
          </>
        }
        rowActions={can.lift ? (row) => (row.liftedAt ? [] : [{ id: 'lift', label: t('sends.suppression.lift'), onSelect: () => setLifting(row) }]) : undefined}
        onShowMore={page.next ? () => void load(filters, page.next) : undefined}
      />
      {adding && (
        <AddSuppression
          brands={props.brands}
          agency={props.agency}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            void load(filters);
          }}
        />
      )}
      {lifting && (
        <LiftSuppression
          item={lifting}
          onClose={() => setLifting(null)}
          onDone={() => {
            setLifting(null);
            void load(filters);
          }}
        />
      )}
    </div>
  );
}

function AddSuppression(props: { brands: { id: string; name: string }[]; agency: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [brandId, setBrandId] = useState(props.agency ? (props.brands[0]?.id ?? '') : '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  async function save() {
    setBusy(true);
    const result = await api('/v1/email/suppressions', { method: 'POST', body: { email, brandId: brandId || null, note } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!Object.keys(fieldErrors(result.problem)).length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('sends.suppression.added') });
    props.onDone();
  }
  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('sends.suppression.add')}
      description={t('sends.suppression.addText')}
      footer={
        <>
          <Button variant="outline" onClick={props.onClose}>
            {t('sends.cancel.keep')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('sends.suppression.addConfirm')}
          </Button>
        </>
      }
    >
      <div className="send-form">
        <TextField label={t('sends.suppression.col.email')} value={email} type="email" dir="ltr" required onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <SelectField
          label={t('sends.suppression.col.brand')}
          value={brandId}
          required={props.agency}
          options={[...(props.agency ? [] : [{ value: '', label: t('sends.suppression.allBrands') }]), ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
          onChange={(e) => setBrandId(e.target.value)}
          error={errors.brandId}
          help={t('sends.suppression.brandHelp')}
        />
        <TextAreaField label={t('sends.suppression.col.note')} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
      </div>
    </Modal>
  );
}

function LiftSuppression(props: { item: Suppression; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [confirmComplaint, setConfirmComplaint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const complaint = props.item.reason === 'complaint';
  async function save() {
    setBusy(true);
    const result = await api(`/v1/email/suppressions/${props.item.id}/lift`, { method: 'POST', body: { reason, confirmComplaint } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('sends.suppression.lifted') });
    props.onDone();
  }
  return (
    <Modal
      open
      onClose={props.onClose}
      icon="warning"
      title={t('sends.suppression.liftTitle')}
      description={t('sends.suppression.liftText', { email: props.item.email })}
      footer={
        <>
          <Button variant="outline" onClick={props.onClose}>
            {t('sends.cancel.keep')}
          </Button>
          <Button variant="primary" loading={busy} disabled={reason.trim().length < 5 || (complaint && !confirmComplaint)} onClick={() => void save()}>
            {t('sends.suppression.lift')}
          </Button>
        </>
      }
    >
      <div className="send-form">
        <TextAreaField label={t('sends.suppression.liftReason')} value={reason} required help={t('sends.suppression.liftReasonHelp')} onChange={(e) => setReason(e.target.value)} error={fieldErrors(problem).reason} />
        {complaint && <CheckboxField label={t('sends.suppression.confirmComplaint')} checked={confirmComplaint} onChange={(e) => setConfirmComplaint(e.target.checked)} />}
        <p className="send-muted">{t('sends.suppression.liftNote')}</p>
      </div>
    </Modal>
  );
}
