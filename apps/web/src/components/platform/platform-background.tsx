'use client';

// M19-01: the platform admin's view of the background loops (sending, journeys, checks…).
import { Card, DataGrid, EmptyState, PageHeader, StatusChip } from '@whinora/whin-ui';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { PlatformNav } from './platform-admin';

export type LoopHealth = {
  name: string;
  everyMs: number;
  once: boolean;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastOk: boolean | null;
  lastError: string | null;
  lastDurationMs: number | null;
  lastHost: string | null;
  runs: number;
  failures: number;
  running: boolean;
  overdue: boolean;
};

/** M19-03: an event-log subscriber's progress over all companies. */
export type SubscriberHealth = { name: string; companies: number; delivered: number; failing: number; lastError: string | null; lastDeliveryAt: string | null };

type T = ReturnType<typeof useI18n>['t'];

function every(t: T, ms: number): string {
  if (ms % 3_600_000 === 0) return t('platform.background.hours', { n: ms / 3_600_000 });
  if (ms % 60_000 === 0) return t('platform.background.minutes', { n: ms / 60_000 });
  return t('platform.background.seconds', { n: Math.round(ms / 1000) });
}

/** Above this, the oldest open write transaction is shown as a warning (event delivery waits for it). */
const OLDEST_TRANSACTION_WARN_SECONDS = 60;

export function PlatformBackground(props: { items: LoopHealth[]; subscribers: SubscriberHealth[]; oldestOpenTransactionSeconds?: number | null }) {
  const { t } = useI18n();
  const overdue = props.items.filter((item) => item.overdue).length;
  return (
    <>
      <PageHeader
        title={t('platform.background.title')}
        count={props.items.length}
        subtitle={t('platform.background.subtitle')}
        actions={overdue ? <StatusChip tone="warning">{t('platform.background.overdueCount', { count: overdue })}</StatusChip> : undefined}
      />
      <PlatformNav current="background" />
      <DataGrid
        label={t('platform.background.title')}
        rows={props.items}
        rowKey={(row) => row.name}
        empty={<EmptyState title={t('platform.background.none')} />}
        columns={[
          { id: 'name', header: t('platform.background.col.name'), value: (row) => row.name, render: (row) => <span className="ltr">{row.name}</span>, sortable: true, mobile: 'title' },
          { id: 'every', header: t('platform.background.col.every'), value: (row) => row.everyMs, render: (row) => (row.once ? t('platform.background.once') : every(t, row.everyMs)), sortable: true },
          {
            id: 'lastRun',
            header: t('platform.background.col.lastRun'),
            value: (row) => row.lastStartedAt ?? '',
            render: (row) => (row.lastStartedAt ? formatDateTime(t, row.lastStartedAt, 'UTC') : '—'),
            sortable: true,
            mobile: 'subtitle',
          },
          { id: 'duration', header: t('platform.background.col.duration'), value: (row) => row.lastDurationMs ?? -1, render: (row) => (row.lastDurationMs === null ? '—' : t('platform.background.ms', { n: row.lastDurationMs })), align: 'end', sortable: true },
          {
            id: 'result',
            header: t('platform.background.col.result'),
            value: (row) => (row.lastOk === null ? 0 : row.lastOk ? 1 : 2),
            render: (row) =>
              row.lastOk === null ? (
                <StatusChip tone="neutral">{t('platform.background.never')}</StatusChip>
              ) : row.lastOk ? (
                <StatusChip tone="success">{t('platform.background.ok')}</StatusChip>
              ) : (
                <StatusChip tone="error">{t('platform.background.failed')}</StatusChip>
              ),
            sortable: true,
            mobile: true,
          },
          { id: 'error', header: t('platform.background.col.error'), value: (row) => row.lastError ?? '', render: (row) => <span className="ltr">{row.lastError ?? '—'}</span> },
          { id: 'runs', header: t('platform.background.col.runs'), value: (row) => row.runs, render: (row) => `${row.runs} / ${row.failures}`, align: 'end', sortable: true },
          {
            id: 'state',
            header: t('platform.background.col.state'),
            value: (row) => (row.overdue ? 2 : row.running ? 1 : 0),
            render: (row) => (
              <span className="platform-chips">
                {row.running ? <StatusChip tone="info">{t('platform.background.running')}</StatusChip> : null}
                {row.overdue ? <StatusChip tone="warning">{t('platform.background.overdue')}</StatusChip> : null}
                {!row.overdue && !row.running ? <StatusChip tone="success">{t('platform.background.onTime')}</StatusChip> : null}
              </span>
            ),
            sortable: true,
            mobile: true,
          },
        ]}
      />
      <Card title={t('platform.background.subscribers')}>
        {/* M19 fix round 1: event delivery waits for the oldest open write transaction in the database. */}
        <p className="platform-chips">
          <span>{t('platform.background.oldestTransaction')}</span>
          {props.oldestOpenTransactionSeconds == null ? (
            <StatusChip tone="success">{t('platform.background.oldestTransactionNone')}</StatusChip>
          ) : (
            <StatusChip tone={props.oldestOpenTransactionSeconds > OLDEST_TRANSACTION_WARN_SECONDS ? 'warning' : 'neutral'}>
              {t('platform.background.seconds', { n: props.oldestOpenTransactionSeconds })}
            </StatusChip>
          )}
        </p>
        <p>{t('platform.background.oldestTransactionHelp')}</p>
        <DataGrid
          label={t('platform.background.subscribers')}
          rows={props.subscribers}
          rowKey={(row) => row.name}
          empty={<EmptyState title={t('platform.background.noSubscribers')} />}
          rowTone={(row) => (row.failing > 0 ? 'warning' : undefined)}
          columns={[
            { id: 'name', header: t('platform.background.col.subscriber'), value: (row) => row.name, render: (row) => <span className="ltr">{row.name}</span>, sortable: true, mobile: 'title' },
            { id: 'companies', header: t('platform.background.col.companies'), value: (row) => row.companies, align: 'end', sortable: true },
            { id: 'delivered', header: t('platform.background.col.delivered'), value: (row) => row.delivered, align: 'end', sortable: true, mobile: true },
            {
              id: 'failing',
              header: t('platform.background.col.failing'),
              value: (row) => row.failing,
              render: (row) => (row.failing > 0 ? <StatusChip tone="warning">{t('platform.background.failingCount', { count: row.failing })}</StatusChip> : <StatusChip tone="success">{t('platform.background.onTime')}</StatusChip>),
              sortable: true,
              mobile: true,
            },
            { id: 'lastDelivery', header: t('platform.background.col.lastDelivery'), value: (row) => row.lastDeliveryAt ?? '', render: (row) => (row.lastDeliveryAt ? formatDateTime(t, row.lastDeliveryAt, 'UTC') : '—'), sortable: true, mobile: 'subtitle' },
            { id: 'error', header: t('platform.background.col.error'), value: (row) => row.lastError ?? '', render: (row) => <span className="ltr">{row.lastError ?? '—'}</span> },
          ]}
        />
      </Card>
    </>
  );
}
