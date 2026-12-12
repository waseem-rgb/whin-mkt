'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api } from '@/lib/api-client';
import { keyPart, type PersonReco, type Product, type RecoOverview } from '@/lib/personal';

const stateKey = (row: Product): MessageKey => (row.neverRecommend ? 'personal.reco.never' : row.active ? 'personal.reco.on' : 'personal.reco.off');
const percent = (value: number) => `${Math.round(value * 1000) / 10}%`;

/** M26-03: the products the engine may recommend, the model and its measured accuracy, a person's picks. */
export function ProductsTab(props: { data: RecoOverview }) {
  const { t, locale } = useI18n();
  const formatNumber = (value: number) => new Intl.NumberFormat(locale).format(value);
  const toast = useToast();
  const [data, setData] = useState(props.data);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ product: Product; marginPct: string; stock: string } | null>(null);
  const [person, setPerson] = useState<{ contact: string; answer: PersonReco | null; problem: ApiProblem | null }>({ contact: '', answer: null, problem: null });
  const can = data.can;

  async function reload() {
    const result = await api<RecoOverview>('/v1/personal/products');
    if (result.ok) setData(result.data);
  }

  async function run(name: string, path: string, done: (body: unknown) => string) {
    setBusy(name);
    const result = await api<unknown>(path, { method: 'POST' });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: done(result.data) });
    await reload();
  }

  async function saveProduct() {
    if (!editing) return;
    setBusy('product');
    const body = { marginPct: editing.marginPct === '' ? null : Number(editing.marginPct), stock: editing.stock === '' ? null : Number(editing.stock) };
    const result = await api<Product>(`/v1/personal/products/${editing.product.id}`, { method: 'PUT', body });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setData((current) => ({ ...current, products: current.products.map((item) => (item.id === result.data.id ? result.data : item)) }));
    setEditing(null);
    toast.show({ tone: 'success', message: t('personal.saved') });
  }

  async function toggle(product: Product, field: 'neverRecommend' | 'active') {
    const result = await api<Product>(`/v1/personal/products/${product.id}`, { method: 'PUT', body: { [field]: !product[field] } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setData((current) => ({ ...current, products: current.products.map((item) => (item.id === result.data.id ? result.data : item)) }));
  }

  async function setting(change: { marginWeight?: number; controlPct?: number }) {
    const result = await api<RecoOverview['settings']>('/v1/personal/recommendations/settings', { method: 'PUT', body: change });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setData((current) => ({ ...current, settings: result.data }));
    toast.show({ tone: 'success', message: t('personal.saved') });
  }

  async function lookUp() {
    setBusy('person');
    const result = await api<PersonReco>(`/v1/personal/recommendations/person?contact=${encodeURIComponent(person.contact)}`);
    setBusy(null);
    setPerson({ ...person, answer: result.ok ? result.data : null, problem: result.ok ? null : result.problem });
  }

  const columns: GridColumn<Product>[] = [
    { id: 'name', header: t('personal.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'source', header: t('personal.reco.source'), value: (row) => row.source, render: (row) => t(`personal.reco.source.${row.source}` as MessageKey), desktopOnly: true },
    { id: 'margin', header: t('personal.reco.margin'), value: (row) => row.marginPct ?? -1, render: (row) => (row.marginPct === null ? '–' : `${formatNumber(row.marginPct)}%`) },
    { id: 'stock', header: t('personal.reco.stock'), value: (row) => row.stock ?? -1, render: (row) => (row.stock === null ? t('personal.reco.stockUnknown') : row.stock === 0 ? <StatusChip tone="error">{t('personal.reco.soldOut')}</StatusChip> : formatNumber(row.stock)) },
    {
      id: 'state',
      header: t('personal.col.status'),
      value: (row) => (row.neverRecommend ? 'never' : row.active ? 'on' : 'off'),
      render: (row) => (
        <span className="personal-actions">
          {row.practice && <StatusChip tone="warning">{t('personal.practice')}</StatusChip>}
          <StatusChip tone={row.neverRecommend || !row.active ? 'neutral' : 'success'}>{t(stateKey(row))}</StatusChip>
        </span>
      ),
      mobile: 'subtitle',
    },
    {
      id: 'actions',
      header: t('personal.col.actions'),
      render: (row) =>
        can.edit ? (
          <span className="personal-actions">
            <Button size="sm" variant="tertiary" onClick={() => setEditing({ product: row, marginPct: row.marginPct === null ? '' : String(row.marginPct), stock: row.stock === null ? '' : String(row.stock) })}>
              {t('personal.edit')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void toggle(row, 'neverRecommend')}>
              {row.neverRecommend ? t('personal.reco.allow') : t('personal.reco.neverButton')}
            </Button>
          </span>
        ) : null,
    },
  ];

  const model = data.model;
  return (
    <div className="personal-stack">
      <Card
        title={t('personal.reco.modelTitle')}
        titleAs="h2"
        actions={
          can.train ? (
            <Button variant="primary" loading={busy === 'fit'} onClick={() => void run('fit', '/v1/personal/recommendations/recompute', () => t('personal.reco.recomputed'))}>
              {t('personal.reco.recompute')}
            </Button>
          ) : undefined
        }
      >
        <p className="personal-muted">{t('personal.reco.intro')}</p>
        {!model ? (
          <p>{t('personal.reco.noModel')}</p>
        ) : model.outcome === 'refused' && model.refusal ? (
          <p role="status">
            <StatusChip tone="warning">{t('personal.reco.refused')}</StatusChip> {t(`personal.reco.refusal.${keyPart(model.refusal.code)}` as MessageKey, { have: model.refusal.have, need: model.refusal.need })}
          </p>
        ) : null}
        {model?.outcome === 'refused' && data.inUse !== null && <p className="personal-muted">{t('personal.reco.stillUsing', { version: data.inUse })}</p>}
        {model?.outcome !== 'fitted' ? null : model.metrics ? (
          <ul className="personal-list">
            <li>{t('personal.reco.fitted', { version: model.version, buyers: model.metrics.buyers, products: model.metrics.products })}</li>
            <li>{t('personal.reco.holdout', { judged: model.metrics.holdout.judged, rate: percent(model.metrics.holdout.hitRate), baseline: percent(model.metrics.holdout.baselineHitRate) })}</li>
          </ul>
        ) : null}
        <div className="personal-row">
          <SelectField label={t('personal.reco.marginWeight')} help={t('personal.reco.marginWeightHint')} disabled={!can.edit} value={String(data.settings.marginWeight)} onChange={(event) => void setting({ marginWeight: Number(event.target.value) })} options={[0, 10, 20, 30, 50, 75, 100].map((n) => ({ value: String(n), label: `${n}%` }))} />
          <SelectField label={t('personal.field.control')} disabled={!can.edit} value={String(data.settings.controlPct)} onChange={(event) => void setting({ controlPct: Number(event.target.value) })} options={[5, 10, 15, 20, 25, 30, 40, 50].map((n) => ({ value: String(n), label: t('personal.reco.controlShare', { n }) }))} />
        </div>
      </Card>

      {can.contacts && (
        <Card title={t('personal.reco.personTitle')} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              <TextField label={t('personal.preview.contact')} value={person.contact} onChange={(event) => setPerson({ contact: event.target.value, answer: null, problem: null })} error={person.problem ? person.problem.message : undefined} />
            </div>
            <div className="personal-actions">
              <Button variant="primary" loading={busy === 'person'} disabled={!person.contact.trim()} onClick={() => void lookUp()}>
                {t('personal.preview.run')}
              </Button>
            </div>
            {person.answer && (
              <div className="personal-version" aria-live="polite">
                <StatusChip tone={person.answer.arm === 'personal' ? 'success' : 'neutral'}>{t(`personal.arm.${person.answer.arm}` as MessageKey)}</StatusChip>
                {person.answer.items.length === 0 ? (
                  <p>{t('personal.reco.nothing')}</p>
                ) : (
                  <ol className="personal-list">
                    {person.answer.items.map((item) => (
                      <li key={item.key}>
                        <strong>{item.name}</strong>
                        {item.because.length > 0 && <span className="personal-muted"> · {t('personal.reco.because', { items: item.because.join(', ') })}</span>}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      <Card
        title={t('personal.reco.productsTitle')}
        titleAs="h2"
        actions={
          can.edit ? (
            <span className="personal-actions">
              <Button variant="outline" loading={busy === 'sync'} onClick={() => void run('sync', '/v1/personal/products/sync', (body) => t('personal.reco.synced', { n: (body as { added: number }).added }))}>
                {t('personal.reco.sync')}
              </Button>
              <Button variant="tertiary" loading={busy === 'practice'} onClick={() => void run('practice', '/v1/personal/products/practice', () => t('personal.reco.practiceDone'))}>
                {t('personal.reco.practiceButton')}
              </Button>
            </span>
          ) : undefined
        }
      >
        {data.products.length === 0 ? <EmptyState title={t('personal.reco.empty')} text={t('personal.reco.emptyText')} /> : <DataGrid label={t('personal.reco.productsTitle')} columns={columns} rows={data.products} rowKey={(row) => row.id} total={data.products.length} />}
      </Card>

      {editing && (
        <Card title={t('personal.reco.editTitle', { name: editing.product.name })} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              <TextField type="number" min={0} max={100} step="0.5" label={t('personal.reco.margin')} value={editing.marginPct} onChange={(event) => setEditing({ ...editing, marginPct: event.target.value })} />
              <TextField type="number" min={0} label={t('personal.reco.stock')} help={t('personal.reco.stockHint')} value={editing.stock} onChange={(event) => setEditing({ ...editing, stock: event.target.value })} />
            </div>
            <div className="personal-actions">
              <Button variant="tertiary" onClick={() => setEditing(null)}>
                {t('personal.cancel')}
              </Button>
              <Button variant="primary" loading={busy === 'product'} onClick={() => void saveProduct()}>
                {t('personal.save')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
