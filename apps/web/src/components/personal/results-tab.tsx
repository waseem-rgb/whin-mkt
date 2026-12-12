'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, StatusChip, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { Results, UpliftRow } from '@/lib/personal';

const pct = (value: number | null) => (value === null ? '–' : `${Math.round(value * 1000) / 10}%`);
const ms = (value: number | null) => (value === null ? '–' : String(value));
const STATUS_TONES = { proven: 'success', not_proven: 'neutral', not_enough_data: 'warning' } as const;
const STATUS_KEYS: Record<UpliftRow['status'], MessageKey> = { proven: 'personal.results.proven', not_proven: 'personal.results.notProven', not_enough_data: 'personal.results.notEnough' };

/** M26-07: how fast decisions are, and what personalisation adds against the control group (measured only). */
export function ResultsTab(props: { data: Results }) {
  const { t, locale } = useI18n();
  const formatNumber = (value: number) => new Intl.NumberFormat(locale).format(value);
  const toast = useToast();
  const [data, setData] = useState(props.data);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setBusy(true);
    const result = await api<Results>('/v1/personal/results');
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setData(result.data);
  }

  const kindLabel = (kind: string) => t(`personal.results.kind.${kind}` as MessageKey);
  const speed: GridColumn<Results['kinds'][number]>[] = [
    { id: 'kind', header: t('personal.results.col.kind'), value: (row) => row.kind, render: (row) => kindLabel(row.kind), mobile: 'title', pinned: true },
    { id: 'count', header: t('personal.results.col.count'), value: (row) => row.count, render: (row) => formatNumber(row.count) },
    { id: 'p50', header: t('personal.results.col.p50'), value: (row) => row.p50 ?? -1, render: (row) => ms(row.p50) },
    { id: 'p95', header: t('personal.results.col.p95'), value: (row) => row.p95 ?? -1, render: (row) => ms(row.p95) },
    { id: 'p99', header: t('personal.results.col.p99'), value: (row) => row.p99 ?? -1, render: (row) => ms(row.p99), desktopOnly: true },
    { id: 'under', header: t('personal.results.col.under', { n: data.limitMs }), value: (row) => row.underShare ?? -1, render: (row) => pct(row.underShare), mobile: 'subtitle' },
  ];
  const describe = (row: UpliftRow) => {
    if (row.status === 'not_enough_data') return t('personal.results.missing', { list: row.missing.map((item) => t(`personal.results.missing.${item.what}` as MessageKey, { have: item.have, need: item.need })).join('; ') });
    const d = row.difference!;
    return t('personal.results.difference', { diff: pct(d.diff), low: pct(d.low), high: pct(d.high) });
  };
  const uplift: GridColumn<UpliftRow>[] = [
    { id: 'name', header: t('personal.col.name'), value: (row) => row.name ?? '', render: (row) => row.name ?? t('personal.results.removed'), mobile: 'title', pinned: true },
    { id: 'kind', header: t('personal.results.col.kind'), value: (row) => row.kind, render: (row) => kindLabel(row.kind) },
    { id: 'personal', header: t('personal.results.col.personal'), value: (row) => row.personal.people, render: (row) => t('personal.results.group', { people: formatNumber(row.personal.people), buyers: formatNumber(row.personal.buyers), rate: pct(row.personal.rate) }) },
    { id: 'control', header: t('personal.results.col.control'), value: (row) => row.control.people, render: (row) => t('personal.results.group', { people: formatNumber(row.control.people), buyers: formatNumber(row.control.buyers), rate: pct(row.control.rate) }) },
    { id: 'revenue', header: t('personal.results.col.revenue'), value: (row) => row.personal.revenuePerPerson ?? -1, render: (row) => `${row.personal.revenuePerPerson === null ? '–' : formatNumber(row.personal.revenuePerPerson)} / ${row.control.revenuePerPerson === null ? '–' : formatNumber(row.control.revenuePerPerson)}`, desktopOnly: true },
    { id: 'difference', header: t('personal.results.col.difference'), value: (row) => row.difference?.diff ?? -1, render: (row) => describe(row) },
    { id: 'status', header: t('personal.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONES[row.status]}>{t(STATUS_KEYS[row.status])}</StatusChip>, mobile: 'subtitle' },
  ];
  return (
    <div className="personal-stack">
      <Card
        title={t('personal.results.speedTitle')}
        titleAs="h2"
        actions={
          <Button variant="outline" loading={busy} onClick={() => void refresh()}>
            {t('personal.results.refresh')}
          </Button>
        }
      >
        <p className="personal-muted">{t('personal.results.speedAbout', { n: data.limitMs })}</p>
        <DataGrid label={t('personal.results.speedTitle')} columns={speed} rows={data.kinds} rowKey={(row) => row.kind} total={data.kinds.length} />
      </Card>
      <Card title={t('personal.results.upliftTitle', { days: data.upliftDays ?? 90 })} titleAs="h2">
        <p className="personal-muted">{t('personal.results.upliftAbout', { people: data.minPeople, buyers: data.minBuyers })}</p>
        {data.uplift.length === 0 ? <EmptyState title={t('personal.results.empty')} text={t('personal.results.emptyText')} /> : <DataGrid label={t('personal.results.upliftTitle', { days: data.upliftDays ?? 90 })} columns={uplift} rows={data.uplift} rowKey={(row) => `${row.kind}:${row.subjectId}`} total={data.uplift.length} />}
      </Card>
    </div>
  );
}
