'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { OfflineList, OfflineUpload } from '@/lib/attribution';
import type { MeasureProps } from './measure-home';

const MAX_FILE = 2_000_000;
/** The CSV header names (the file's own words, not translated). */
const COLUMNS = 'order id, email, phone, amount, currency, date';

/**
 * M28-06: offline sales (a shop till, phone orders, invoices paid elsewhere) uploaded as CSV. People
 * are matched on hashed email or phone; the file's emails and phones are never stored.
 */
export function OfflineTab(props: MeasureProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<OfflineList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<OfflineUpload | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  const load = useCallback(async () => {
    const result = await api<OfflineList>('/v1/attribution/offline/uploads');
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setData(result.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <EmptyState title={t('attribution.offline.failed')} text={failed} />;
  if (!data) return <p className="muted">{t('analytics.loading')}</p>;

  async function pick(chosen: File | undefined) {
    if (!chosen) return;
    if (chosen.size > MAX_FILE) {
      toast.show({ tone: 'error', message: t('attribution.offline.tooBig') });
      return;
    }
    setFile({ name: chosen.name, text: await chosen.text() });
    if (!name) setName(chosen.name.replace(/\.csv$/i, ''));
  }

  async function upload() {
    if (!file) return;
    setBusy(true);
    const result = await api<OfflineUpload>('/v1/attribution/offline/uploads', { method: 'POST', body: { name: name.trim() || file.name, csv: file.text } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.fields[0]?.message ?? result.problem.message });
    toast.show({ tone: 'success', message: t('attribution.offline.done', { matched: number(result.data.matched), rows: number(result.data.rows) }) });
    setLast(result.data);
    setFile(null);
    setName('');
    if (input.current) input.current.value = '';
    await load();
  }

  async function rematch() {
    setBusy(true);
    const result = await api<{ tried: number; matched: number; noConsent: number; queuedForAds: number }>('/v1/attribution/offline/rematch', { method: 'POST' });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('attribution.offline.rematched', { matched: number(result.data.matched), tried: number(result.data.tried) }) });
    await load();
  }

  const columns: GridColumn<OfflineUpload>[] = [
    { id: 'name', header: t('attribution.offline.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'when', header: t('attribution.offline.col.when'), value: (row) => row.createdAt, render: (row) => `${formatDateTime(t, row.createdAt, props.timeZone)} · ${row.createdBy ?? ''}`, desktopOnly: true },
    { id: 'via', header: t('attribution.offline.col.via'), value: (row) => row.via, render: (row) => t(`attribution.offline.via.${row.via}` as MessageKey), desktopOnly: true },
    { id: 'rows', header: t('attribution.offline.col.rows'), value: (row) => row.rows, render: (row) => <span className="ltr">{number(row.rows)}</span>, align: 'end' },
    { id: 'matched', header: t('attribution.offline.col.matched'), value: (row) => row.matched, render: (row) => <span className="ltr">{number(row.matched)}</span>, align: 'end', mobile: 'subtitle' },
    { id: 'unmatched', header: t('attribution.offline.col.unmatched'), value: (row) => row.unmatched, render: (row) => <span className="ltr">{number(row.unmatched)}</span>, align: 'end' },
    { id: 'noConsent', header: t('attribution.offline.col.noConsent'), value: (row) => row.noConsent, render: (row) => <span className="ltr">{number(row.noConsent)}</span>, align: 'end', desktopOnly: true },
    { id: 'duplicates', header: t('attribution.offline.col.duplicates'), value: (row) => row.duplicates, render: (row) => <span className="ltr">{number(row.duplicates)}</span>, align: 'end', desktopOnly: true },
    { id: 'invalid', header: t('attribution.offline.col.invalid'), value: (row) => row.invalid, render: (row) => <span className="ltr">{number(row.invalid)}</span>, align: 'end', desktopOnly: true },
    { id: 'ads', header: t('attribution.offline.col.ads'), value: (row) => row.queuedForAds, render: (row) => <span className="ltr">{number(row.queuedForAds)}</span>, align: 'end', desktopOnly: true },
  ];

  return (
    <div className="analytics-page">
      <Card title={t('attribution.offline.title')} titleAs="h2">
        <p className="muted">{t('attribution.offline.help', { max: number(data.maxRows) })}</p>
        <p className="muted">
          <code dir="ltr">{COLUMNS}</code>
        </p>
        <p className="muted">{t('attribution.offline.privacy')}</p>
        {data.canUpload ? (
          <div className="analytics-grid">
            <TextField label={t('attribution.offline.name')} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} />
            <label className="leads-file">
              <span>{t('attribution.offline.file')}</span>
              <input ref={input} type="file" accept=".csv,text/csv" disabled={busy} aria-label={t('attribution.offline.file')} onChange={(event) => void pick(event.target.files?.[0])} />
            </label>
            <div className="dash-actions">
              <Button variant="primary" loading={busy} disabled={!file} onClick={() => void upload()}>
                {t('attribution.offline.upload')}
              </Button>
            </div>
          </div>
        ) : (
          <p>{t('attribution.offline.noUpload')}</p>
        )}
      </Card>

      {last && last.problems.length > 0 && (
        <Card title={t('attribution.offline.problems')} titleAs="h2">
          <ul>
            {last.problems.map((item) => (
              <li key={`${item.row}-${item.code}`}>{t('attribution.offline.problem', { row: number(item.row), what: t(`attribution.offline.code.${item.code === 'order_id' ? 'orderId' : item.code}` as MessageKey) })}</li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title={t('attribution.offline.uploads')}
        titleAs="h2"
        actions={
          data.canUpload && data.unmatchedWaiting > 0 ? (
            <Button variant="outline" loading={busy} onClick={() => void rematch()}>
              {t('attribution.offline.rematch', { count: number(data.unmatchedWaiting) })}
            </Button>
          ) : undefined
        }
      >
        {data.items.length === 0 ? <EmptyState title={t('attribution.offline.none')} text={t('attribution.offline.noneHelp')} /> : <DataGrid label={t('attribution.offline.uploads')} columns={columns} rows={data.items} rowKey={(row) => row.id} />}
      </Card>
    </div>
  );
}
