'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type Language, LANGUAGES, LIVE_KINDS, type LiveItem, type LiveKind, type LiveList, NEXT_STATUS, type PersonalOptions, type Product, STATUS_TONE } from '@/lib/personal';

type Draft = { brandId: string; key: string; name: string; kind: LiveKind; endsAt: string; productId: string; lowAt: string; city: string; caption: Record<Language, string> };
const localInput = (value: string | null) => (value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
const blank = (brandId: string, city: string): Draft => ({ brandId, key: '', name: '', kind: 'countdown', endsAt: '', productId: '', lowAt: '10', city, caption: { en: '', ar: '', hi: '' } });
const toDraft = (item: LiveItem): Draft => ({
  brandId: item.brandId,
  key: item.key,
  name: item.name,
  kind: item.kind,
  endsAt: localInput(item.endsAt),
  productId: item.productId ?? '',
  lowAt: String(item.lowAt),
  city: item.city ?? '',
  caption: { en: item.caption.en?.text ?? '', ar: item.caption.ar?.text ?? '', hi: item.caption.hi?.text ?? '' },
});

/** M26-06: countdown, stock and weather pictures drawn when the email is opened. */
export function LiveTab(props: { list: LiveList; products: Product[]; options: PersonalOptions }) {
  const { t, locale } = useI18n();
  const formatNumber = (value: number) => new Intl.NumberFormat(locale).format(value);
  const toast = useToast();
  const [items, setItems] = useState(props.list.items);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [preview, setPreview] = useState<{ item: LiveItem; url: string } | null>(null);
  const errors = fieldErrors(problem);
  const canEdit = props.options.can.edit;

  function replace(item: LiveItem) {
    setItems((list) => (item.status === 'archived' ? list.filter((row) => row.id !== item.id) : list.some((row) => row.id === item.id) ? list.map((row) => (row.id === item.id ? item : row)) : [item, ...list]));
  }

  async function save() {
    if (!editing) return;
    const draft = editing.draft;
    setBusy('save');
    setProblem(null);
    const body = {
      ...(editing.id ? {} : { brandId: draft.brandId, key: draft.key, kind: draft.kind }),
      name: draft.name,
      ...(draft.kind === 'countdown' ? { endsAt: draft.endsAt ? new Date(draft.endsAt).toISOString() : null } : {}),
      ...(draft.kind === 'stock' ? { productId: draft.productId || null, lowAt: Number(draft.lowAt) } : {}),
      ...(draft.kind === 'weather' ? { city: draft.city } : {}),
      caption: draft.caption,
    };
    const result = await api<LiveItem>(editing.id ? `/v1/personal/live/${editing.id}` : '/v1/personal/live', { method: editing.id ? 'PUT' : 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    replace(result.data);
    setEditing(null);
    toast.show({ tone: 'success', message: t('personal.saved') });
  }

  async function move(item: LiveItem, status: Exclude<LiveItem['status'], 'draft'>) {
    setBusy(`${item.id}:${status}`);
    const result = await api<LiveItem>(`/v1/personal/live/${item.id}/status`, { method: 'POST', body: { status } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    replace(result.data);
  }

  function describe(item: LiveItem): string {
    if (item.kind === 'countdown') return t('personal.live.until', { when: item.endsAt ? new Date(item.endsAt).toLocaleString() : '–' });
    if (item.kind === 'stock') return t('personal.live.stockOf', { name: item.product?.name ?? '–' });
    return t('personal.live.weatherIn', { city: item.city ?? '–' });
  }

  const columns: GridColumn<LiveItem>[] = [
    { id: 'name', header: t('personal.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'variable', header: t('personal.col.variable'), value: (row) => row.variable, render: (row) => <span className="personal-code">{row.variable}</span>, desktopOnly: true },
    { id: 'kind', header: t('personal.live.kind'), value: (row) => row.kind, render: (row) => t(`personal.live.kind.${row.kind}` as MessageKey) },
    { id: 'what', header: t('personal.live.what'), value: (row) => describe(row) },
    { id: 'opens', header: t('personal.live.opens'), value: (row) => row.opens, render: (row) => formatNumber(row.opens) },
    { id: 'status', header: t('personal.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONE[row.status]}>{t(`personal.status.${row.status}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
    {
      id: 'actions',
      header: t('personal.col.actions'),
      render: (row) => (
        <span className="personal-actions">
          <Button size="sm" variant="outline" onClick={() => setPreview({ item: row, url: `/api/v1/personal/live/${row.id}/picture?at=${Date.now()}` })}>
            {t('personal.live.previewNow')}
          </Button>
          {canEdit && (
            <Button size="sm" variant="tertiary" onClick={() => setEditing({ id: row.id, draft: toDraft(row) })}>
              {t('personal.edit')}
            </Button>
          )}
          {canEdit &&
            NEXT_STATUS[row.status].map((status) => (
              <Button key={status} size="sm" variant="outline" loading={busy === `${row.id}:${status}`} onClick={() => void move(row, status)}>
                {t(`personal.to.${status}` as MessageKey)}
              </Button>
            ))}
        </span>
      ),
    },
  ];

  const draft = editing?.draft;
  const set = (change: Partial<Draft>) => setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...change } } : current));
  return (
    <div className="personal-stack">
      <Card
        title={t('personal.live.title')}
        titleAs="h2"
        actions={
          canEdit && !editing && props.options.brands.length > 0 ? (
            <Button variant="primary" onClick={() => setEditing({ id: null, draft: blank(props.options.brands[0]!.id, props.list.cities[0] ?? '') })}>
              {t('personal.live.new')}
            </Button>
          ) : undefined
        }
      >
        <p className="personal-muted">{t('personal.live.intro')}</p>
        {props.list.practiceWeather && (
          <p>
            <StatusChip tone="warning">{t('personal.practice')}</StatusChip> {t('personal.live.practiceWeather')}
          </p>
        )}
        {items.length === 0 ? <EmptyState title={t('personal.live.empty')} text={t('personal.live.emptyText')} /> : <DataGrid label={t('personal.live.title')} columns={columns} rows={items} rowKey={(row) => row.id} total={items.length} />}
      </Card>

      {preview && (
        <Card title={t('personal.live.previewTitle', { name: preview.item.name })} titleAs="h2" actions={<Button size="sm" variant="tertiary" onClick={() => setPreview(null)}>{t('personal.close')}</Button>}>
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn by the API on each request */}
          <img className="personal-live-picture" src={preview.url} alt={preview.item.caption.en?.text ?? preview.item.name} width={480} height={120} />
          <p className="personal-muted">{t('personal.live.previewAbout')}</p>
        </Card>
      )}

      {editing && draft && (
        <Card title={editing.id ? t('personal.live.editTitle') : t('personal.live.new')} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              {!editing.id && <SelectField label={t('personal.col.brand')} value={draft.brandId} onChange={(event) => set({ brandId: event.target.value })} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} error={errors.brandId} />}
              {!editing.id && <TextField label={t('personal.field.key')} help={t('personal.live.keyHint')} value={draft.key} maxLength={30} onChange={(event) => set({ key: event.target.value.toLowerCase() })} error={errors.key} />}
              <TextField label={t('personal.col.name')} value={draft.name} maxLength={120} onChange={(event) => set({ name: event.target.value })} error={errors.name} />
              {!editing.id && <SelectField label={t('personal.live.kind')} value={draft.kind} onChange={(event) => set({ kind: event.target.value as LiveKind })} options={LIVE_KINDS.map((kind) => ({ value: kind, label: t(`personal.live.kind.${kind}` as MessageKey) }))} error={errors.kind} />}
            </div>
            <div className="personal-row">
              {draft.kind === 'countdown' && <TextField type="datetime-local" label={t('personal.live.endsAt')} value={draft.endsAt} onChange={(event) => set({ endsAt: event.target.value })} error={errors.endsAt} />}
              {draft.kind === 'stock' && (
                <>
                  <SelectField label={t('personal.live.product')} value={draft.productId} onChange={(event) => set({ productId: event.target.value })} options={[{ value: '', label: t('personal.live.chooseProduct') }, ...props.products.map((product) => ({ value: product.id, label: product.name }))]} error={errors.productId} />
                  <TextField type="number" min={0} max={10000} label={t('personal.live.lowAt')} help={t('personal.live.lowAtHint')} value={draft.lowAt} onChange={(event) => set({ lowAt: event.target.value })} error={errors.lowAt} />
                </>
              )}
              {draft.kind === 'weather' && <SelectField label={t('personal.live.city')} help={t('personal.live.cityHint')} value={draft.city} onChange={(event) => set({ city: event.target.value })} options={props.list.cities.map((city) => ({ value: city, label: city }))} error={errors.city} />}
            </div>
            <div className="personal-row">
              {LANGUAGES.map((language) => (
                <TextField key={language} label={t(`personal.live.caption.${language}` as MessageKey)} value={draft.caption[language]} maxLength={120} dir={language === 'ar' ? 'rtl' : 'ltr'} onChange={(event) => set({ caption: { ...draft.caption, [language]: event.target.value } })} error={errors[`caption.${language}`]} />
              ))}
            </div>
            <div className="personal-actions">
              <Button variant="tertiary" onClick={() => setEditing(null)}>
                {t('personal.cancel')}
              </Button>
              <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
                {t('personal.save')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
