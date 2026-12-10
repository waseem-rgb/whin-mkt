'use client';

import { buttonClass, Card, ConfirmDialog, DataGrid, EmptyState, PageHeader, SupportBanner, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { useSourceLabel } from './lead-bits';
import { QualityChip } from './quality-bits';

type Problem = { id: string; result: string; reason: string };
export type QueueItem = { id: string; title: string; source: string; brand: { id: string; name: string }; name: string | null; email: string | null; phone: string | null; grade: 'A' | 'B' | 'C' | 'D'; score: number; problems: Problem[]; createdAt: string };
export type SourceQuality = { source: string; leads: number; grades: { A: number; B: number; C: number; D: number }; junk: number; pending: number };
export type QualityOverview = { queue: QueueItem[]; sources: SourceQuality[]; masked: boolean; canEdit: boolean };

const REASON_KEY: Record<string, MessageKey> = {
  email_disposable: 'quality.reason.emailDisposable',
  email_no_mail_server: 'quality.reason.emailNoMailServer',
  phone_invalid: 'quality.reason.phoneInvalid',
  phone_foreign: 'quality.reason.phoneForeign',
  unreachable: 'quality.reason.unreachable',
  name_missing: 'quality.reason.nameMissing',
  name_junk: 'quality.reason.nameJunk',
  earlier_junk: 'quality.reason.earlierJunk',
  repeat_lead: 'quality.reason.repeatLead',
  many_from_address: 'quality.reason.manyFromAddress',
  several_from_address: 'quality.reason.severalFromAddress',
};

/**
 * M18-07 (WD-234): Leads › Lead quality. Doubtful (grade D) leads from automatic sources wait here
 * with no automatic reply until a person marks them fine or junk; below, quality per source for
 * the last 90 days.
 */
export function QualityReviewPage(props: { initial: QualityOverview; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const [data, setData] = useState(props.initial);
  const [junking, setJunking] = useState<QueueItem | null>(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    const result = await api<QualityOverview>('/v1/lead-quality');
    if (result.ok) setData(result.data);
  }

  async function decide(item: QueueItem, decision: 'fine' | 'junk') {
    setBusy(true);
    const result = await api<{ review: string }>(`/v1/lead-quality/${item.id}/review`, { method: 'POST', body: { decision } });
    setBusy(false);
    setJunking(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('qualityReview.failed') });
      return;
    }
    toast.show({ tone: 'success', message: decision === 'fine' ? t('qualityReview.markedFine') : t('qualityReview.markedJunk') });
    await reload();
  }

  const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');

  return (
    <div className="leads-page">
      <PageHeader
        title={t('qualityReview.title')}
        subtitle={t('qualityReview.subtitle')}
        count={data.queue.length}
        breadcrumbs={[{ label: t('leads.title'), href: '/leads' }, { label: t('qualityReview.title') }]}
        actions={
          <Link className={buttonClass()} href="/leads">
            {t('prospects.list.back')}
          </Link>
        }
      />
      <SupportBanner title={t('qualityReview.noteTitle')} text={t('qualityReview.noteText')} icon="info" />
      {data.masked && <p className="muted">{t('leads.masked')}</p>}
      <Card title={t('qualityReview.queueTitle')}>
        {!data.queue.length ? (
          <EmptyState title={t('qualityReview.emptyTitle')} text={t('qualityReview.emptyText')} />
        ) : (
          <DataGrid
            label={t('qualityReview.queueTitle')}
            rows={data.queue}
            rowKey={(row) => row.id}
            rowActions={
              data.canEdit
                ? (row) => [
                    { id: 'fine', label: t('qualityReview.fine'), icon: 'check', onSelect: () => void decide(row, 'fine') },
                    { id: 'junk', label: t('qualityReview.junk'), icon: 'close', danger: true, onSelect: () => setJunking(row) },
                  ]
                : undefined
            }
            columns={[
              {
                id: 'person',
                header: t('proofs.col.person'),
                value: (row) => row.name ?? row.email ?? row.phone ?? '',
                render: (row) => (
                  <Link href={`/leads/${row.id}`}>
                    <bdi>{row.name ?? row.email ?? row.phone ?? t('qualityReview.noName')}</bdi>
                  </Link>
                ),
              },
              { id: 'grade', header: t('quality.col'), value: (row) => row.score, render: (row) => <QualityChip quality={{ grade: row.grade, score: row.score, checks: [], checkedAt: null, review: 'pending', reviewedByName: null, reviewedAt: null }} />, mobile: 'subtitle' },
              { id: 'why', header: t('qualityReview.why'), value: (row) => row.problems.map((problem) => (REASON_KEY[problem.reason] ? t(REASON_KEY[problem.reason]!) : problem.reason)).join(' '), mobile: true },
              { id: 'source', header: t('passports.col.source'), value: (row) => sourceLabel(row.source), mobile: true },
              { id: 'brand', header: t('proofs.col.brand'), value: (row) => row.brand.name, desktopOnly: true },
              { id: 'received', header: t('proofs.col.received'), value: (row) => formatDateTime(t, row.createdAt, props.timeZone), mobile: true },
            ]}
          />
        )}
      </Card>
      <Card title={t('qualityReview.sourcesTitle')}>
        {!data.sources.length ? (
          <p className="muted">{t('qualityReview.sourcesEmpty')}</p>
        ) : (
          <DataGrid
            label={t('qualityReview.sourcesTitle')}
            rows={data.sources}
            rowKey={(row) => row.source}
            columns={[
              { id: 'source', header: t('passports.col.source'), value: (row) => sourceLabel(row.source) },
              { id: 'leads', header: t('qualityReview.col.leads'), value: (row) => row.leads, align: 'end', mobile: 'subtitle' },
              { id: 'a', header: t('quality.grade.a'), value: (row) => row.grades.A, align: 'end', mobile: true },
              { id: 'b', header: t('quality.grade.b'), value: (row) => row.grades.B, align: 'end', mobile: true },
              { id: 'c', header: t('quality.grade.c'), value: (row) => row.grades.C, align: 'end', mobile: true },
              { id: 'd', header: t('quality.grade.d'), value: (row) => row.grades.D, align: 'end', mobile: true },
              { id: 'junk', header: t('qualityReview.col.junk'), value: (row) => row.junk, align: 'end', mobile: true },
              { id: 'share', header: t('qualityReview.col.junkShare'), value: (row) => percent(row.junk, row.leads), align: 'end', mobile: true },
            ]}
          />
        )}
      </Card>
      <ConfirmDialog open={!!junking} busy={busy} title={t('qualityReview.junkTitle')} description={t('qualityReview.junkText')} confirmLabel={t('qualityReview.junk')} onCancel={() => setJunking(null)} onConfirm={() => junking && void decide(junking, 'junk')} />
    </div>
  );
}
