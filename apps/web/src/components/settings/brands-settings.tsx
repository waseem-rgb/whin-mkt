'use client';

import {
  Button,
  Card,
  ConfirmDialog,
  DataGrid,
  type GridColumn,
  type MenuItem,
  SelectField,
  SideSheet,
  StatusChip,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { LANGUAGE_NAMES, LOCALES, type Locale } from '@/i18n/locale-basics';
import { api, fieldErrors } from '@/lib/api-client';

export type Brand = { id: string; name: string; defaultLanguage: Locale; status: 'active' | 'archived'; createdAt: string; updatedAt: string };

type Editing = { mode: 'add' } | { mode: 'rename'; brand: Brand } | null;

/** Active brands first, then by name (as the API sorts them). */
function sorted(brands: Brand[]): Brand[] {
  return [...brands].sort((a, b) => a.status.localeCompare(b.status) || a.name.localeCompare(b.name));
}

/**
 * The company's brands (M00-04): list, add, rename, archive and restore. A company always keeps at
 * least one active brand (the API refuses archiving the last one).
 */
export function BrandsSettings(props: { brands: Brand[]; canEdit: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [brands, setBrands] = useState(sorted(props.brands));
  const [editing, setEditing] = useState<Editing>(null);
  const [archiving, setArchiving] = useState<Brand | null>(null);
  const [busy, setBusy] = useState(false);
  const activeCount = brands.filter((brand) => brand.status === 'active').length;

  const replace = (brand: Brand) => setBrands((list) => sorted([...list.filter((other) => other.id !== brand.id), brand]));

  async function changeStatus(brand: Brand, status: Brand['status']) {
    setBusy(true);
    const result = await api<Brand>(`/v1/brands/${brand.id}`, { method: 'PATCH', body: { status } });
    setBusy(false);
    setArchiving(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    replace(result.data);
    toast.show({ tone: 'success', message: t(status === 'archived' ? 'settings.brands.archivedToast' : 'settings.brands.restoredToast', { name: brand.name }) });
  }

  const columns: GridColumn<Brand>[] = [
    { id: 'name', header: t('settings.brands.name'), value: (brand) => brand.name, mobile: 'title', sortable: true },
    {
      id: 'language',
      header: t('settings.brands.language'),
      value: (brand) => LANGUAGE_NAMES[brand.defaultLanguage],
      render: (brand) => <span lang={brand.defaultLanguage}>{LANGUAGE_NAMES[brand.defaultLanguage]}</span>,
      mobile: true,
    },
    {
      id: 'status',
      header: t('settings.brands.status'),
      value: (brand) => brand.status,
      render: (brand) =>
        brand.status === 'active' ? (
          <StatusChip tone="success">{t('settings.status.active')}</StatusChip>
        ) : (
          <StatusChip tone="neutral">{t('settings.status.archived')}</StatusChip>
        ),
      mobile: 'subtitle',
    },
  ];

  const rowActions = (brand: Brand): MenuItem[] =>
    brand.status === 'active'
      ? [
          { id: 'rename', label: t('settings.brands.rename'), icon: 'edit', onSelect: () => setEditing({ mode: 'rename', brand }) },
          {
            id: 'archive',
            label: t('settings.brands.archive'),
            icon: 'folder',
            danger: true,
            disabled: activeCount <= 1,
            hint: activeCount <= 1 ? t('settings.brands.lastActive') : undefined,
            onSelect: () => setArchiving(brand),
          },
        ]
      : [
          { id: 'rename', label: t('settings.brands.rename'), icon: 'edit', onSelect: () => setEditing({ mode: 'rename', brand }) },
          { id: 'restore', label: t('settings.brands.restore'), icon: 'undo', onSelect: () => void changeStatus(brand, 'active') },
        ];

  return (
    <Card
      title={t('settings.brands.title')}
      icon="mkt-plan"
      actions={
        props.canEdit && (
          <Button icon="add" variant="primary" onClick={() => setEditing({ mode: 'add' })}>
            {t('settings.brands.add')}
          </Button>
        )
      }
    >
      <p className="muted settings-note">{props.canEdit ? t('settings.brands.intro') : t('settings.ownerOnly')}</p>
      <DataGrid
        label={t('settings.brands.title')}
        columns={columns}
        rows={brands}
        rowKey={(brand) => brand.id}
        rowLabel={(brand) => brand.name}
        rowActions={props.canEdit ? rowActions : undefined}
      />
      {editing && (
        <BrandSheet
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={(brand) => {
            replace(brand);
            setEditing(null);
            toast.show({ tone: 'success', message: t(editing.mode === 'add' ? 'settings.brands.addedToast' : 'settings.brands.renamedToast', { name: brand.name }) });
          }}
        />
      )}
      <ConfirmDialog
        open={archiving !== null}
        title={t('settings.brands.archiveTitle', { name: archiving?.name ?? '' })}
        description={t('settings.brands.archiveText')}
        confirmLabel={t('settings.brands.archive')}
        busy={busy}
        onCancel={() => setArchiving(null)}
        onConfirm={() => archiving && void changeStatus(archiving, 'archived')}
      />
    </Card>
  );
}

/** Add a brand, or rename one (and change its default language). */
function BrandSheet(props: { editing: NonNullable<Editing>; onClose: () => void; onSaved: (brand: Brand) => void }) {
  const { t } = useI18n();
  const current = props.editing.mode === 'rename' ? props.editing.brand : null;
  const [name, setName] = useState(current?.name ?? '');
  const [language, setLanguage] = useState<Locale>(current?.defaultLanguage ?? 'en');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = name !== (current?.name ?? '') || language !== (current?.defaultLanguage ?? 'en');

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!name.trim()) {
      setErrors({ name: t('settings.error.required') });
      return;
    }
    setBusy(true);
    const body = { name: name.trim(), defaultLanguage: language };
    const result = current
      ? await api<Brand>(`/v1/brands/${current.id}`, { method: 'PATCH', body })
      : await api<Brand>('/v1/brands', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.fields.length ? null : result.problem.message || t('settings.error.saveFailed'));
      return;
    }
    props.onSaved(result.data);
  }

  return (
    <SideSheet
      open
      dirty={dirty}
      onClose={props.onClose}
      title={current ? t('settings.brands.renameTitle') : t('settings.brands.addTitle')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {current ? t('settings.save') : t('settings.brands.add')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        {problem && <p className="settings-problem" role="alert">{problem}</p>}
        <TextField
          label={t('settings.brands.name')}
          value={name}
          required
          maxLength={120}
          error={errors.name}
          onChange={(event) => setName(event.target.value)}
        />
        <SelectField
          label={t('settings.brands.language')}
          help={t('settings.brands.languageHelp')}
          value={language}
          error={errors.defaultLanguage}
          options={LOCALES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
          onChange={(event) => setLanguage(event.target.value as Locale)}
        />
      </form>
    </SideSheet>
  );
}
