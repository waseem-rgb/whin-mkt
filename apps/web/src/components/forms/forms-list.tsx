'use client';

import { Button, DataGrid, EmptyState, Modal, PageHeader, SelectField, StatusChip, TextField } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type FormDetail, type FormOptions, type FormSummary, STATUS_TONE } from '@/lib/forms';

/** Forms (M08-01): every form of the brands the person sees, with its answers and leads; New form. */
export function FormsList(props: { items: FormSummary[]; options: FormOptions; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [brandId, setBrandId] = useState(props.options.brands[0]?.id ?? '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);

  async function create() {
    setBusy(true);
    setProblem(null);
    const result = await api<FormDetail>('/v1/forms', { method: 'POST', body: { brandId, name } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    router.push(`/forms/${result.data.id}`);
  }

  const newButton = props.canEdit && props.options.brands.length > 0 && (
    <Button variant="primary" icon="add" onClick={() => setOpen(true)}>
      {t('forms.list.new')}
    </Button>
  );

  return (
    <>
      <PageHeader title={t('forms.title')} subtitle={t('forms.subtitle')} count={props.items.length} actions={newButton} />
      {props.items.length === 0 ? (
        <EmptyState title={t('forms.list.emptyTitle')} text={t('forms.list.emptyText')} />
      ) : (
        <DataGrid
          label={t('forms.title')}
          rows={props.items}
          rowKey={(row) => row.id}
          onRowOpen={(row) => router.push(`/forms/${row.id}`)}
          columns={[
            { id: 'name', header: t('forms.list.name'), value: (row) => row.name, render: (row) => <Link href={`/forms/${row.id}`}>{row.name}</Link>, mobile: 'title', sortable: true },
            { id: 'brand', header: t('forms.list.brand'), value: (row) => row.brand.name, mobile: 'subtitle', sortable: true },
            {
              id: 'status',
              header: t('forms.list.status'),
              value: (row) => t(`forms.status.${row.status}` as MessageKey),
              render: (row) => (
                <span className="forms-status">
                  <StatusChip tone={STATUS_TONE[row.status]}>{t(`forms.status.${row.status}` as MessageKey)}</StatusChip>
                  {row.draftChanged && row.publishedVersion !== null && <span className="muted">{t('forms.list.unpublishedChanges')}</span>}
                </span>
              ),
              mobile: true,
            },
            { id: 'version', header: t('forms.list.version'), value: (row) => row.publishedVersion ?? '', align: 'end', desktopOnly: true },
            { id: 'submissions', header: t('forms.list.submissions'), value: (row) => row.submissions, align: 'end', sortable: true, mobile: true },
            { id: 'leads', header: t('forms.list.leads'), value: (row) => row.leads, align: 'end', sortable: true },
            { id: 'campaign', header: t('forms.list.campaign'), value: (row) => row.campaign?.name ?? '', desktopOnly: true },
            { id: 'last', header: t('forms.list.lastSubmission'), value: (row) => (row.lastSubmissionAt ? formatDateTime(t, row.lastSubmissionAt, props.timeZone) : ''), desktopOnly: true },
          ]}
        />
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('forms.list.new')}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('forms.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void create()}>
              {t('forms.list.create')}
            </Button>
          </>
        }
      >
        <div className="forms-stack">
          <SelectField label={t('forms.list.brand')} required value={brandId} error={errors.brandId} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
          <TextField label={t('forms.list.name')} required value={name} error={errors.name} maxLength={120} onChange={(event) => setName(event.target.value)} />
          <p className="muted">{t('forms.list.createHelp')}</p>
        </div>
      </Modal>
    </>
  );
}
