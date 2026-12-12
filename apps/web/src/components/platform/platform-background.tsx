'use client';

// M19-01: the platform admin's view of the background loops (sending, journeys, checks…).
import { Card, DataGrid, EmptyState, PageHeader, StatusChip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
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

/** M21-08: the last load-test run of a kind (`pnpm load:test`): each measure against its target. */
export type SpeedMeasure = { code: string; value: number | null; unit: 'ms' | 'min' | 'per_hour' | 'count'; target: number; size?: number; pass: boolean };
export type SpeedRun = { kind: string; ranAt: string; machine: string; results: SpeedMeasure[] };

const MEASURE_KEYS: Record<string, MessageKey> = {
  cdp_lookup: 'platform.speed.measure.cdpLookup',
  cdp_realtime: 'platform.speed.measure.cdpRealtime',
  cdp_batch: 'platform.speed.measure.cdpBatch',
  messages: 'platform.speed.measure.messages',
  profile: 'platform.speed.measure.profile',
  event_to_action: 'platform.speed.measure.eventToAction',
  decision: 'platform.speed.measure.decision',
  // M20-13: the send path through the Send Governor.
  channels_messages: 'platform.speed.measure.channelsMessages',
  governor_decision: 'platform.speed.measure.governorDecision',
  governor_correct: 'platform.speed.measure.governorCorrect',
  // M26-07: personalisation decisions per kind.
  personal_block: 'platform.speed.measure.personalBlock',
  personal_offer: 'platform.speed.measure.personalOffer',
  personal_recommendation: 'platform.speed.measure.personalRecommendation',
  personal_discount: 'platform.speed.measure.personalDiscount',
};
const UNIT_KEYS: Record<SpeedMeasure['unit'], MessageKey> = { ms: 'platform.speed.unit.ms', min: 'platform.speed.unit.min', per_hour: 'platform.speed.unit.perHour', count: 'platform.speed.unit.count' };
const KIND_KEYS: Record<string, MessageKey> = { cdp: 'platform.speed.kind.cdp', channels: 'platform.speed.kind.channels', decisions: 'platform.speed.kind.decisions' };
const kindKey = (kind: string): MessageKey => KIND_KEYS[kind] ?? 'platform.speed.kind.core';

type T = ReturnType<typeof useI18n>['t'];

/** M21-08: Platform admin › Background work shows the numbers of the last load-test run (CDP first). */
function SpeedRuns(props: { runs: SpeedRun[] }) {
  const { t } = useI18n();
  const runs = [...props.runs].sort((a, b) => (a.kind === 'cdp' ? -1 : b.kind === 'cdp' ? 1 : a.kind.localeCompare(b.kind)));
  const amount = (unit: SpeedMeasure['unit'], value: number | null) => (value === null ? '—' : t(UNIT_KEYS[unit], { n: value.toLocaleString('en-US') }));
  return (
    <Card title={t('platform.speed.title')}>
      <p>{t('platform.speed.help')}</p>
      {runs.length === 0 ? (
        <EmptyState title={t('platform.speed.none')} />
      ) : (
        runs.map((run) => (
          <section key={run.kind} className="platform-speed">
            <h3>{t(kindKey(run.kind))}</h3>
            <p className="muted small">{t('platform.speed.ranOn', { at: formatDateTime(t, run.ranAt, 'UTC'), machine: run.machine })}</p>
            <DataGrid
              label={t(kindKey(run.kind))}
              rows={run.results}
              rowKey={(row) => row.code}
              columns={[
                { id: 'measure', header: t('platform.speed.col.measure'), value: (row) => row.code, render: (row) => (MEASURE_KEYS[row.code] ? t(MEASURE_KEYS[row.code]!) : row.code), mobile: 'title' },
                { id: 'result', header: t('platform.speed.col.result'), value: (row) => row.value ?? -1, render: (row) => amount(row.unit, row.value), align: 'end', mobile: 'subtitle' },
                { id: 'target', header: t('platform.speed.col.target'), value: (row) => row.target, render: (row) => amount(row.unit, row.target), align: 'end' },
                { id: 'size', header: t('platform.speed.col.size'), value: (row) => row.size ?? 0, render: (row) => (row.size ? row.size.toLocaleString('en-US') : '—'), align: 'end' },
                {
                  id: 'pass',
                  header: t('platform.speed.col.pass'),
                  value: (row) => (row.pass ? 1 : 0),
                  render: (row) => (row.pass ? <StatusChip tone="success">{t('platform.speed.pass')}</StatusChip> : <StatusChip tone="error">{t('platform.speed.fail')}</StatusChip>),
                  mobile: true,
                },
              ]}
            />
          </section>
        ))
      )}
    </Card>
  );
}

function every(t: T, ms: number): string {
  if (ms % 3_600_000 === 0) return t('platform.background.hours', { n: ms / 3_600_000 });
  if (ms % 60_000 === 0) return t('platform.background.minutes', { n: ms / 60_000 });
  return t('platform.background.seconds', { n: Math.round(ms / 1000) });
}

/** Above this, the oldest open write transaction is shown as a warning (event delivery waits for it). */
const OLDEST_TRANSACTION_WARN_SECONDS = 60;

export function PlatformBackground(props: { items: LoopHealth[]; subscribers: SubscriberHealth[]; oldestOpenTransactionSeconds?: number | null; speedRuns?: SpeedRun[] }) {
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
      <SpeedRuns runs={props.speedRuns ?? []} />
    </>
  );
}
