'use client';

import { Button, Card, CheckboxField, DataGrid, EmptyState, type GridColumn, type MenuItem, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { type FormEvent, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { type CustomField, fieldLabel } from '@/lib/contacts';

const TYPES = ['text', 'number', 'date', 'select'] as const;

/** Settings → Contact fields (M01-01): the company's own fields on every contact. */
export function ContactFieldsSettings(props: { fields: CustomField[]; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [fields, setFields] = useState(props.fields);
  const [editing, setEditing] = useState<CustomField | 'new' | null>(null);

  const replace = (field: CustomField) => setFields((list) => (list.some((item) => item.id === field.id) ? list.map((item) => (item.id === field.id ? field : item)) : [...list, field]));

  async function setStatus(field: CustomField, status: CustomField['status']) {
    const result = await api<CustomField>(`/v1/contacts/custom-fields/${field.id}`, { method: 'PATCH', body: { status } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('contacts.saveFailed') });
    replace(result.data);
    toast.show({ tone: 'success', message: t('contacts.fields.savedToast', { name: fieldLabel(result.data, locale) }) });
  }

  const columns: GridColumn<CustomField>[] = [
    { id: 'label', header: t('contacts.fields.col.label'), value: (field) => fieldLabel(field, locale), mobile: 'title' },
    { id: 'key', header: t('contacts.fields.col.key'), value: (field) => field.key, render: (field) => <code dir="ltr">{field.key}</code>, mobile: 'subtitle' },
    { id: 'type', header: t('contacts.fields.col.type'), value: (field) => t(`contacts.fields.type.${field.type}` as MessageKey), mobile: true },
    { id: 'required', header: t('contacts.fields.col.required'), value: (field) => (field.required ? t('contacts.fields.yes') : t('contacts.fields.no')), mobile: true },
    {
      id: 'status',
      header: t('contacts.fields.col.status'),
      value: (field) => field.status,
      render: (field) => <StatusChip tone={field.status === 'active' ? 'success' : 'neutral'}>{t(field.status === 'active' ? 'contacts.fields.active' : 'contacts.fields.archived')}</StatusChip>,
      mobile: true,
    },
  ];
  const rowActions = (field: CustomField): MenuItem[] => [
    { id: 'edit', label: t('contacts.fields.edit'), icon: 'edit', onSelect: () => setEditing(field) },
    field.status === 'active'
      ? { id: 'archive', label: t('contacts.fields.archive'), icon: 'folder', danger: true, onSelect: () => void setStatus(field, 'archived') }
      : { id: 'restore', label: t('contacts.fields.restore'), icon: 'undo', onSelect: () => void setStatus(field, 'active') },
  ];

  return (
    <Card
      title={t('contacts.fields.title')}
      icon="customers"
      actions={
        props.canEdit && (
          <Button icon="add" variant="primary" onClick={() => setEditing('new')}>
            {t('contacts.fields.add')}
          </Button>
        )
      }
    >
      <p className="muted settings-note">{props.canEdit ? t('contacts.fields.intro') : t('contacts.fields.readOnly')}</p>
      {fields.length === 0 ? (
        <EmptyState icon="document" title={t('contacts.fields.emptyTitle')} text={t('contacts.fields.emptyText')} />
      ) : (
        <DataGrid label={t('contacts.fields.title')} columns={columns} rows={fields} rowKey={(field) => field.id} rowActions={props.canEdit ? rowActions : undefined} />
      )}
      {editing && (
        <FieldSheet
          field={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(field) => {
            replace(field);
            setEditing(null);
            toast.show({ tone: 'success', message: t('contacts.fields.savedToast', { name: fieldLabel(field, locale) }) });
          }}
        />
      )}
    </Card>
  );
}

function FieldSheet(props: { field: CustomField | null; onClose: () => void; onSaved: (field: CustomField) => void }) {
  const { t, locale } = useI18n();
  const current = props.field;
  const [key, setKey] = useState(current?.key ?? '');
  const [labels, setLabels] = useState({ en: current?.labels.en ?? '', ar: current?.labels.ar ?? '', hi: current?.labels.hi ?? '' });
  const [type, setType] = useState<CustomField['type']>(current?.type ?? 'text');
  const [options, setOptions] = useState(current?.options.join('\n') ?? '');
  const [required, setRequired] = useState(current?.required ?? false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const optionList = options
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean);
    const body = current
      ? { labels, required, ...(type === 'select' ? { options: optionList } : {}) }
      : { key: key.trim(), labels, type, required, ...(type === 'select' ? { options: optionList } : {}) };
    const result = current
      ? await api<CustomField>(`/v1/contacts/custom-fields/${current.id}`, { method: 'PATCH', body })
      : await api<CustomField>('/v1/contacts/custom-fields', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) return setErrors(fieldErrors(result.problem));
    props.onSaved(result.data);
  }

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={current ? t('contacts.fields.editTitle', { name: fieldLabel(current, locale) }) : t('contacts.fields.addTitle')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('contacts.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('contacts.save')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          dir="ltr"
          label={t('contacts.fields.key')}
          help={t('contacts.fields.keyHelp')}
          value={key}
          readOnly={Boolean(current)}
          required
          maxLength={40}
          error={errors.key}
          onChange={(e) => setKey(e.target.value.toLowerCase())}
        />
        <TextField label={t('contacts.fields.labelEn')} value={labels.en} required maxLength={80} error={errors['labels.en']} onChange={(e) => setLabels({ ...labels, en: e.target.value })} />
        <TextField lang="ar" dir="rtl" label={t('contacts.fields.labelAr')} value={labels.ar} maxLength={80} onChange={(e) => setLabels({ ...labels, ar: e.target.value })} />
        <TextField lang="hi" label={t('contacts.fields.labelHi')} value={labels.hi} maxLength={80} onChange={(e) => setLabels({ ...labels, hi: e.target.value })} />
        <SelectField
          label={t('contacts.fields.type')}
          value={type}
          readOnly={Boolean(current)}
          disabled={Boolean(current)}
          error={errors.type}
          options={TYPES.map((value) => ({ value, label: t(`contacts.fields.type.${value}` as MessageKey) }))}
          onChange={(e) => setType(e.target.value as CustomField['type'])}
        />
        {type === 'select' && <TextAreaField label={t('contacts.fields.options')} help={t('contacts.fields.optionsHelp')} value={options} error={errors.options} onChange={(e) => setOptions(e.target.value)} />}
        <CheckboxField label={t('contacts.fields.required')} checked={required} onChange={(e) => setRequired(e.target.checked)} />
      </form>
    </SideSheet>
  );
}
