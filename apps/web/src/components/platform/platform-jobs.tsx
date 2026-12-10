'use client';

// M19-02: the platform admin's view of the job queue: counts per type, and the waiting, running and
// failed jobs; a failed job can be tried again or cancelled (both are in the platform audit log).
import { Card, DataGrid, EmptyState, PageHeader, StatusChip, type Tone, useToast } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { PlatformNav } from './platform-admin';

type JobStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';

export type JobRow = {
  id: string;
  type: string;
  companyId: string | null;
  companyName: string | null;
  status: JobStatus;
  runAt: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type JobTypeCounts = { type: string; waiting: number; running: number; done: number; failed: number; cancelled: number };

const STATUS: Record<JobStatus, { tone: Tone; key: MessageKey }> = {
  waiting: { tone: 'neutral', key: 'platform.jobs.status.waiting' },
  running: { tone: 'info', key: 'platform.jobs.status.running' },
  done: { tone: 'success', key: 'platform.jobs.status.done' },
  failed: { tone: 'error', key: 'platform.jobs.status.failed' },
  cancelled: { tone: 'warning', key: 'platform.jobs.status.cancelled' },
};

export function PlatformJobs(props: { types: JobTypeCounts[]; items: JobRow[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();

  async function act(row: JobRow, action: 'retry' | 'cancel') {
    const answer = await api(`/v1/platform/jobs/${row.id}/${action}`, { method: 'POST' });
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message || t('platform.error') });
      return;
    }
    toast.show({ tone: 'success', message: t(action === 'retry' ? 'platform.jobs.retried' : 'platform.jobs.cancelled') });
    router.refresh();
  }

  return (
    <>
      <PageHeader title={t('platform.jobs.title')} subtitle={t('platform.jobs.subtitle')} />
      <PlatformNav current="jobs" />
      <Card title={t('platform.jobs.byType')}>
      <DataGrid
        label={t('platform.jobs.byType')}
        rows={props.types}
        rowKey={(row) => row.type}
        empty={<EmptyState title={t('platform.jobs.noneTypes')} />}
        columns={[
          { id: 'type', header: t('platform.jobs.col.type'), value: (row) => row.type, render: (row) => <span className="ltr">{row.type}</span>, sortable: true, mobile: 'title' },
          { id: 'waiting', header: t('platform.jobs.status.waiting'), value: (row) => row.waiting, align: 'end', sortable: true, mobile: true },
          { id: 'running', header: t('platform.jobs.status.running'), value: (row) => row.running, align: 'end', sortable: true },
          { id: 'failed', header: t('platform.jobs.status.failed'), value: (row) => row.failed, align: 'end', sortable: true, mobile: true },
          { id: 'done', header: t('platform.jobs.status.done'), value: (row) => row.done, align: 'end', sortable: true },
          { id: 'cancelled', header: t('platform.jobs.status.cancelled'), value: (row) => row.cancelled, align: 'end', sortable: true },
        ]}
      />
      </Card>
      <Card title={t('platform.jobs.openTitle')}>
      <DataGrid
        label={t('platform.jobs.openTitle')}
        rows={props.items}
        rowKey={(row) => row.id}
        empty={<EmptyState title={t('platform.jobs.none')} />}
        rowTone={(row) => (row.status === 'failed' ? 'error' : undefined)}
        rowActions={(row) =>
          row.status === 'failed'
            ? [
                { id: 'retry', label: t('platform.jobs.retry'), onSelect: () => void act(row, 'retry') },
                { id: 'cancel', label: t('platform.jobs.cancel'), danger: true, onSelect: () => void act(row, 'cancel') },
              ]
            : []
        }
        columns={[
          { id: 'type', header: t('platform.jobs.col.type'), value: (row) => row.type, render: (row) => <span className="ltr">{row.type}</span>, sortable: true, mobile: 'title' },
          { id: 'company', header: t('platform.jobs.col.company'), value: (row) => row.companyName ?? '', render: (row) => row.companyName ?? t('platform.jobs.siteWide'), sortable: true, mobile: 'subtitle' },
          { id: 'status', header: t('platform.jobs.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS[row.status].tone}>{t(STATUS[row.status].key)}</StatusChip>, sortable: true, mobile: true },
          { id: 'runAt', header: t('platform.jobs.col.runAt'), value: (row) => row.runAt, render: (row) => formatDateTime(t, row.runAt, 'UTC'), sortable: true },
          { id: 'tries', header: t('platform.jobs.col.tries'), value: (row) => row.attempts, render: (row) => t('platform.jobs.tries', { n: row.attempts, max: row.maxAttempts }), align: 'end' },
          { id: 'error', header: t('platform.jobs.col.error'), value: (row) => row.lastError ?? '', render: (row) => <span className="ltr">{row.lastError ?? '—'}</span> },
        ]}
      />
      </Card>
    </>
  );
}
