'use client';

import { Card, Chip, DataGrid, EmptyState, ErrorState, type GridColumn, PageHeader, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type PlanSummary, STATUS_TONE, statusKey } from '@/lib/plans';
import { Money, PeriodText } from './plan-editors';

/** M03-01: the company's marketing plans (Plan → Marketing plan). */
export function PlansList(props: { items: PlanSummary[] | null; canEdit: boolean; canDraft?: boolean; grouping: Grouping }) {
  const { t } = useI18n();
  const router = useRouter();
  const columns: GridColumn<PlanSummary>[] = [
    {
      id: 'name',
      header: t('planning.col.name'),
      value: (row) => row.name,
      render: (row) => (
        <span className="contact-name-cell">
          <Link href={`/plan/${row.id}`}>
            <bdi>{row.name}</bdi>
          </Link>
          {row.sample && <Chip>{t('planning.sample')}</Chip>}
        </span>
      ),
      mobile: 'title',
      pinned: true,
    },
    { id: 'status', header: t('planning.col.status'), value: (row) => t(statusKey(row.status)), render: (row) => <StatusChip tone={STATUS_TONE[row.status]}>{t(statusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
    { id: 'period', header: t('planning.col.period'), value: (row) => row.startsOn, render: (row) => <PeriodText startsOn={row.startsOn} endsOn={row.endsOn} />, mobile: true },
    { id: 'brand', header: t('planning.col.brand'), value: (row) => row.brandName ?? t('planning.allBrands'), desktopOnly: true },
    { id: 'total', header: t('planning.col.total'), value: (row) => row.total, render: (row) => <Money value={row.total} currency={row.currency} grouping={props.grouping} />, align: 'end', mobile: true },
    { id: 'allocated', header: t('planning.col.allocated'), value: (row) => row.allocated, render: (row) => <Money value={row.allocated} currency={row.currency} grouping={props.grouping} />, align: 'end', desktopOnly: true },
    { id: 'owner', header: t('planning.col.owner'), value: (row) => row.owner.name, desktopOnly: true },
  ];
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('planning.listTitle')}
        count={props.items?.length}
        subtitle={t('planning.listSubtitle')}
        actions={
          props.canEdit ? (
            <div className="plan-actions-row">
              {/* M03-05: the Strategist agent drafts a plan from a goal and a budget. */}
              {props.canDraft && (
                <Link className="btn btn-outline" href="/plan/draft">
                  {t('strategy.draftWithAi')}
                </Link>
              )}
              <Link className="btn btn-primary" href="/plan/new">
                {t('planning.newPlan')}
              </Link>
            </div>
          ) : undefined
        }
      />
      <Card className="contacts-card">
        {props.items === null ? (
          <ErrorState title={t('planning.loadFailed')} />
        ) : props.items.length === 0 ? (
          <EmptyState icon="empty" title={t('planning.emptyTitle')} text={t('planning.emptyText')} />
        ) : (
          <DataGrid label={t('planning.listTitle')} columns={columns} rows={props.items} rowKey={(row) => row.id} rowLabel={(row) => row.name} onRowOpen={(row) => router.push(`/plan/${row.id}`)} total={props.items.length} />
        )}
      </Card>
    </>
  );
}
