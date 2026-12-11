'use client';

import { Amount, Button, Card, CheckboxField, DataGrid, EmptyState, Fieldset, SelectField, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { amountDigits, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { type BatchResult, LANGUAGE_NATIVE, PRODUCT_PARTS, type Product, type ProductsView, partKey, problemCodeKey, type StudioOverview, violationKey } from '@/lib/studio';

const MAX_BATCH = 20;

/**
 * M23-02: product descriptions for many products at once. The brand's product list and, when a
 * store is connected, the products seen on its orders; tick up to 20, choose the language and the
 * parts, and write. Each product shows Written (open it) or Not written with the reasons; the
 * written ones export as a CSV.
 */
export function ProductsTab(props: { overview: StudioOverview; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const { overview } = props;
  const [brandId, setBrandId] = useState(overview.brands[0]?.id ?? '');
  const [language, setLanguage] = useState(overview.brands[0]?.defaultLanguage ?? 'en');
  const [parts, setParts] = useState<string[]>([...PRODUCT_PARTS]);
  const [view, setView] = useState<ProductsView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [batch, setBatch] = useState<BatchResult | null>(null);
  const errors = fieldErrors(problem);

  const load = useCallback(async (brand: string) => {
    if (!brand) return;
    setLoadFailed(false);
    const result = await api<ProductsView>(`/v1/studio/products?brandId=${encodeURIComponent(brand)}`);
    if (!result.ok) return setLoadFailed(true);
    setView(result.data);
  }, []);
  useEffect(() => {
    void load(brandId);
  }, [brandId, load]);

  const products = view ? [...view.catalogue, ...view.store] : [];
  const tooMany = selection.length > MAX_BATCH;

  async function write() {
    setBusy(true);
    setProblem(null);
    setBatch(null);
    const result = await api<BatchResult>('/v1/studio/products/write', { method: 'POST', body: { brandId, language, parts, products: selection } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setBatch(result.data);
    toast.show({ tone: result.data.notWritten ? 'warning' : 'success', message: t('studio.products.batchDone', { written: result.data.written, total: result.data.items.length }) });
  }

  async function exportCsv() {
    if (!batch) return;
    const ids = batch.items.flatMap((item) => (item.status === 'created' ? [item.pieceId] : []));
    try {
      const response = await fetch(`/api/v1/studio/products/export.csv?ids=${ids.join(',')}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'product-descriptions.csv';
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.show({ tone: 'error', message: t('studio.products.exportFailed') });
    }
  }

  const togglePart = (part: string, on: boolean) => setParts(on ? PRODUCT_PARTS.filter((each) => each === part || parts.includes(each)) : parts.filter((each) => each !== part));

  return (
    <div className="studio-stack">
      <Card title={t('studio.products.title')} titleAs="h2">
        <p className="studio-muted">{t('studio.products.intro')}</p>
        <div className="studio-filters">
          <SelectField
            label={t('studio.col.brand')}
            value={brandId}
            onChange={(event) => {
              setBrandId(event.target.value);
              setSelection([]);
              setBatch(null);
            }}
            options={overview.brands.map((brand) => ({ value: brand.id, label: brand.name }))}
          />
          <SelectField label={t('studio.col.language')} value={language} error={errors.language} onChange={(event) => setLanguage(event.target.value)} options={overview.languages.map((value) => ({ value, label: LANGUAGE_NATIVE[value] ?? value }))} />
        </div>
        <Fieldset legend={t('studio.products.parts')}>
          {PRODUCT_PARTS.map((part) => (
            <CheckboxField key={part} label={t(partKey(part))} checked={parts.includes(part)} onChange={(event) => togglePart(part, event.target.checked)} />
          ))}
        </Fieldset>
        {errors.parts && <p className="studio-error" role="alert">{t('studio.products.partsRequired')}</p>}
        {view && !view.storeConnected && (
          <div className="studio-note" role="note">
            <strong>{t('studio.products.noStore')}</strong> {t('studio.products.noStoreText')} <Link href="/settings/connectors">{t('studio.products.connectStore')}</Link>
          </div>
        )}
        {loadFailed ? (
          <EmptyState title={t('studio.products.loadFailed')} text={t('studio.products.loadFailedText')} />
        ) : view && products.length === 0 ? (
          <EmptyState title={t('studio.products.empty')} text={t('studio.products.emptyText')} />
        ) : (
          <DataGrid
            label={t('studio.products.title')}
            rows={products}
            rowKey={(row) => row.key}
            rowLabel={(row) => row.name}
            selection={selection}
            onSelectionChange={setSelection}
            loading={!view}
            bulkActions={
              overview.can.write && (
                <>
                  <span className={tooMany ? 'studio-error' : 'studio-muted'}>{tooMany ? t('studio.products.tooMany', { max: MAX_BATCH }) : t('studio.products.chosen', { count: selection.length, max: MAX_BATCH })}</span>
                  <Button variant="primary" icon="ai" loading={busy} disabled={tooMany || !parts.length} onClick={() => void write()}>
                    {t('studio.products.write')}
                  </Button>
                </>
              )
            }
            columns={[
              { id: 'name', header: t('studio.col.product'), value: (row) => row.name, render: (row) => <bdi>{row.name}</bdi>, mobile: 'title' },
              { id: 'source', header: t('studio.col.source'), value: (row) => row.store ?? '', render: (row) => <StatusChip tone={row.source === 'store' ? 'info' : 'neutral'}>{row.source === 'store' ? (row.store ?? '') : t('studio.products.fromCatalogue')}</StatusChip>, mobile: 'subtitle' },
              { id: 'category', header: t('studio.col.category'), value: (row) => row.category, desktopOnly: true },
              {
                id: 'price',
                header: t('studio.col.price'),
                value: (row) => row.price ?? '',
                render: (row) => (row.price && row.currency ? <Amount value={amountDigits(row.price, row.currency, props.grouping)} currency={row.currency} /> : <span className="studio-muted">{t('studio.products.noPrice')}</span>),
                align: 'end',
                desktopOnly: true,
              },
              { id: 'orders', header: t('studio.col.orders'), value: (row) => row.orders ?? 0, render: (row) => (row.orders === null ? '' : t('studio.products.orders', { count: row.orders })), align: 'end', desktopOnly: true },
            ]}
          />
        )}
      </Card>
      {batch && (
        <Card
          title={t('studio.products.batchTitle')}
          titleAs="h2"
          actions={
            batch.written > 0 && (
              <Button icon="export" onClick={() => void exportCsv()}>
                {t('studio.products.export')}
              </Button>
            )
          }
        >
          <ul className="studio-list studio-batch">
            {batch.items.map((item) => (
              <li key={item.key}>
                <bdi className="studio-batch-name">{item.name}</bdi>{' '}
                {item.status === 'created' ? (
                  <>
                    <StatusChip tone="success">{t('studio.products.written')}</StatusChip> <Link href={`/content/studio/pieces/${item.pieceId}`}>{t('studio.products.open')}</Link>
                  </>
                ) : (
                  <>
                    <StatusChip tone="error">{t('studio.products.notWritten')}</StatusChip>
                    <ul className="studio-list">
                      {item.reasons.map((reason, index) => (
                        <li key={index}>
                          <bdi>{reason.message ?? t(reason.field ? problemCodeKey(reason.code) : violationKey(reason.code), { term: reason.term ?? '', field: reason.field ?? '' })}</bdi>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
