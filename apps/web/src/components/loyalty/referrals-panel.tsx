'use client';

import { Amount, Button, Card, DataGrid, EmptyState, KpiCard, KpiStrip, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { keyOf, type Programme, REFERRAL_TONE, type ReferralReport } from '@/lib/loyalty';

/** The referral report (M15-03): how many friends joined, bought and were rewarded; flagged ones to review. */
export function ReferralsPanel(props: { report: ReferralReport; programme: Programme; grouping: Grouping; onOpenMember: (id: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const { report } = props;
  const [busy, setBusy] = useState<string | null>(null);
  const number = (value: number) => formatNumber(value, props.grouping);
  const hidden = t('loyalty.referrals.hidden');

  async function review(id: string, decision: 'approve' | 'reject') {
    setBusy(`${id}:${decision}`);
    const result = await api(`/v1/loyalty/referrals/${id}/${decision}`, { method: 'POST' });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('loyalty.saved') });
    router.refresh();
  }

  return (
    <div className="loyalty-stack">
      <KpiStrip label={t('loyalty.tab.referrals')}>
        <KpiCard label={t('loyalty.referrals.signedUp')} value={number(report.totals.all)} unit={t('loyalty.referrals.flaggedUnit', { count: report.totals.flagged })} icon="team" />
        <KpiCard label={t('loyalty.referrals.purchased')} value={number(report.totals.purchased)} unit={t('loyalty.referrals.conversion') + ' ' + report.totals.conversion + '%'} icon="check" />
        <KpiCard label={t('loyalty.kpi.referrals')} value={number(report.totals.rewarded)} icon="mkt-loyalty" />
                {report.revenue && (
          <KpiCard
            label={t('loyalty.referrals.revenue')}
            value={report.revenue.length ? report.revenue.map((money) => <Amount key={money.currency} value={amountDigits(money.amount, money.currency, props.grouping)} currency={money.currency} />) : '—'}
            icon="invoices"
          />
        )}
      </KpiStrip>
      {report.topReferrers.length > 0 && (
        <Card title={t('loyalty.referrals.top')}>
          <ol className="loyalty-list">
            {report.topReferrers.map((top) => (
              <li key={top.memberId}>
                {top.name ? (
                  <Link href={`/loyalty?member=${top.memberId}`} onClick={(event) => { event.preventDefault(); props.onOpenMember(top.memberId); }}>
                    {top.name}
                  </Link>
                ) : (
                  <span className="muted">{hidden}</span>
                )}
                <span className="muted">{t('loyalty.referrals.topValue', { rewarded: top.rewarded, total: top.total })}</span>
              </li>
            ))}
          </ol>
          <p className="muted small">{t('loyalty.referrals.pointsGiven')}: <bdi>{number(report.totals.pointsGiven)}</bdi></p>
        </Card>
      )}
      <Card title={t('loyalty.tab.referrals')}>
        {report.items.length === 0 ? (
          <EmptyState icon="team" title={t('loyalty.referrals.emptyTitle')} text={t('loyalty.referrals.emptyText')} />
        ) : (
          <DataGrid
            label={t('loyalty.tab.referrals')}
            rows={report.items}
            rowKey={(row) => row.id}
            columns={[
              { id: 'friend', header: t('loyalty.referrals.friend'), value: (row) => row.friend.name ?? '', render: (row) => <span className={row.friend.name ? undefined : 'muted'}>{row.friend.name ?? hidden}</span>, mobile: 'title' },
              { id: 'referrer', header: t('loyalty.referrals.referrer'), value: (row) => row.referrer.name ?? '', render: (row) => <span className={row.referrer.name ? undefined : 'muted'}>{row.referrer.name ?? hidden}</span>, mobile: 'subtitle' },
              {
                id: 'status',
                header: t('loyalty.referrals.status'),
                value: (row) => row.status,
                render: (row) => <StatusChip tone={REFERRAL_TONE[row.status]}>{t(`loyalty.referral.status.${keyOf(row.status)}` as MessageKey)}</StatusChip>,
                mobile: true,
              },
              { id: 'flags', header: t('loyalty.referrals.flags'), value: (row) => row.flags.join(','), render: (row) => (row.flags.length ? row.flags.map((flag) => t(`loyalty.referral.flag.${keyOf(flag)}` as MessageKey)).join(' · ') : '—'), desktopOnly: true },
              { id: 'when', header: t('loyalty.referrals.when'), value: (row) => row.signedUpAt, render: (row) => formatDate(t, row.signedUpAt, props.programme.timeZone), desktopOnly: true, sortable: true },
              {
                id: 'purchase',
                header: t('loyalty.referrals.purchase'),
                value: (row) => row.purchaseAt ?? '',
                render: (row) => (row.purchase ? <Amount value={amountDigits(row.purchase.amount, row.purchase.currency, props.grouping)} currency={row.purchase.currency} /> : row.purchaseAt ? formatDate(t, row.purchaseAt, props.programme.timeZone) : '—'),
                align: 'end',
                desktopOnly: true,
              },
              ...(report.can.review
                ? [
                    {
                      id: 'review',
                      header: '',
                      value: () => '',
                      render: (row: ReferralReport['items'][number]) =>
                        row.status === 'flagged' ? (
                          <span className="loyalty-actions">
                            <Button size="sm" variant="primary" loading={busy === `${row.id}:approve`} onClick={() => void review(row.id, 'approve')}>
                              {t('loyalty.referrals.approve')}
                            </Button>
                            <Button size="sm" variant="tertiary" loading={busy === `${row.id}:reject`} onClick={() => void review(row.id, 'reject')}>
                              {t('loyalty.referrals.reject')}
                            </Button>
                          </span>
                        ) : null,
                      mobile: true as const,
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>
    </div>
  );
}
