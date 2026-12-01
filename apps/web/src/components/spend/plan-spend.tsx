'use client';

import { Card } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { PlanTotals } from '@/lib/spend';
import { LineTable, PlanFigures, SourceLine } from './budget-spend';
import { PacingAlerts, usePacing } from './pacing';

/** M03-04: on a plan's Budget tab — budget · committed · actual · remaining per line, by source. */
export function PlanSpend(props: { planId: string; grouping: Grouping; timeZone: string }) {
  const { t } = useI18n();
  const [totals, setTotals] = useState<PlanTotals | null>(null);
  // M03-06: pacing chips per line, alerts and suggested fixes.
  const { pacing, reload } = usePacing(props.planId);
  useEffect(() => {
    void api<PlanTotals>(`/v1/spend/plans/${props.planId}`).then((result) => setTotals(result.ok ? result.data : null));
  }, [props.planId]);
  // No budget access, or nothing to show: the tab keeps only the plan's own split.
  if (!totals || !totals.byLine.length) return null;
  return (
    <Card className="plan-spend" title={t('spend.planSpend')} actions={<Link href="/budget">{t('spend.openBudget')}</Link>}>
      <SourceLine view={{ source: totals.source, refreshedAt: totals.refreshedAt, refreshStatus: 'ok', refreshReason: null, financeConnected: true }} timeZone={props.timeZone} />
      <PlanFigures plan={totals} grouping={props.grouping} />
      {pacing && pacing.status === 'approved' && <PacingAlerts pacing={pacing} grouping={props.grouping} onChanged={() => void reload()} />}
      <LineTable plan={totals} grouping={props.grouping} financeConnected={false} canSync={false} onChanged={() => undefined} pacing={pacing} />
    </Card>
  );
}
