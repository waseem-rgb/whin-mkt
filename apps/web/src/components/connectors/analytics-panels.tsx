'use client';

import { Card, DataGrid, EmptyState, type GridColumn } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { Ga4Day } from '@/lib/connectors';

/** M22-06: GA4's daily numbers kept by the last runs (newest first). */
export function Ga4DailyPanel() {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<Ga4Day[] | null>(null);
  useEffect(() => {
    let live = true;
    void api<{ items: Ga4Day[] }>('/v1/connectors/ga4/daily').then((result) => {
      if (live && result.ok) setItems(result.data.items);
    });
    return () => {
      live = false;
    };
  }, []);
  const number = new Intl.NumberFormat(locale);
  const columns: GridColumn<Ga4Day>[] = [
    { id: 'date', header: t('hub.ga4.date'), value: (row) => row.date, mobile: 'title' },
    { id: 'sessions', header: t('hub.ga4.sessions'), value: (row) => row.sessions, render: (row) => number.format(row.sessions), align: 'end' },
    { id: 'users', header: t('hub.ga4.users'), value: (row) => row.users, render: (row) => number.format(row.users), align: 'end' },
    { id: 'conversions', header: t('hub.ga4.conversions'), value: (row) => row.conversions, render: (row) => number.format(row.conversions), align: 'end', mobile: 'subtitle' },
    { id: 'revenue', header: t('hub.ga4.revenue'), value: (row) => Number(row.revenue ?? 0), render: (row) => (row.revenue ? number.format(Number(row.revenue)) : '—'), align: 'end' },
  ];
  return (
    <Card title={t('hub.ga4.title')} icon="reports">
      <p className="hub-note">{t('hub.ga4.privacy')}</p>
      {items && items.length === 0 ? <EmptyState icon="reports" title={t('hub.ga4.empty')} /> : <DataGrid rows={items ?? []} columns={columns} rowKey={(row) => row.date} label={t('hub.ga4.title')} />}
    </Card>
  );
}

/** M22-06: how to send Segment's events here (its Webhooks destination). */
export function SegmentGuide() {
  const { t } = useI18n();
  return (
    <Card title={t('hub.segment.title')} icon="help">
      <ol className="hub-rules">
        <li>{t('hub.segment.step1')}</li>
        <li>{t('hub.segment.step2')}</li>
        <li>{t('hub.segment.step3')}</li>
      </ol>
    </Card>
  );
}
