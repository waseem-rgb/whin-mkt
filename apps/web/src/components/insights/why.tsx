'use client';

import { Button, StatusChip } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { WhyDriver, WhyResult } from '@/lib/insights';

const DIRECTION = { up: 'success', down: 'error', flat: 'neutral' } as const;

/**
 * M25-09: "Why did this happen?" on an answer, a saved question or an alert. The change is split
 * by brand, campaign, source and channel with the reader's own rights; the Analyst explains the
 * biggest contributors (with the AI chip) and the table shows them.
 */
export function WhyButton(props: { plan: Record<string, unknown> }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState<WhyResult | { problem: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function explain() {
    setBusy(true);
    const result = await api<WhyResult>('/v1/insights/why', { method: 'POST', body: { plan: props.plan } });
    setBusy(false);
    setState(result.ok ? result.data : { problem: result.problem.message });
  }

  return (
    <div className="insights-why">
      {state === null ? (
        <Button variant="outline" size="sm" icon="ai" onClick={() => void explain()} disabled={busy}>
          {busy ? t('insights.why.working') : t('insights.why.button')}
        </Button>
      ) : null}
      {state && 'problem' in state ? <p className="muted">{state.problem}</p> : null}
      {state && 'drivers' in state ? <WhyView why={state} language={locale} /> : null}
    </div>
  );
}

export function WhyView(props: { why: WhyResult; language: string }) {
  const { t } = useI18n();
  const { why } = props;
  return (
    <div className="insights-answer" lang={props.language} dir={props.language === 'ar' ? 'rtl' : 'ltr'}>
      <h4>{t('insights.why.title')}</h4>
      {why.ai ? (
        <AiChip title={t('insights.why.aiTitle')} confidence={why.confidence} reasons={why.reasons} labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') }}>
          <p>{why.summary}</p>
        </AiChip>
      ) : (
        <p>{why.summary}</p>
      )}
      <p className="muted">{t('insights.why.periods', { from: why.range.from, to: why.range.to, beforeFrom: why.previousRange.from, beforeTo: why.previousRange.to })}</p>
      {why.drivers.length ? <DriverTable rows={why.drivers} showDimension /> : <p className="muted">{t('insights.why.none')}</p>}
    </div>
  );
}

function DriverTable(props: { rows: WhyDriver[]; showDimension: boolean }) {
  const { t } = useI18n();
  return (
    <table className="insights-table">
      <thead>
        <tr>
          {props.showDimension ? <th>{t('insights.why.col.by')}</th> : null}
          <th>{t('insights.why.col.name')}</th>
          <th className="num">{t('insights.why.col.before')}</th>
          <th className="num">{t('insights.why.col.now')}</th>
          <th className="num">{t('insights.why.col.contribution')}</th>
          <th className="num">{t('insights.why.col.share')}</th>
        </tr>
      </thead>
      <tbody>
        {props.rows.map((row) => (
          <tr key={`${row.dimension}:${row.key}`}>
            {props.showDimension ? <td>{row.dimensionName}</td> : null}
            <td>
              <bdi>{row.label}</bdi>
            </td>
            <td className="num">
              <bdi>{row.beforeText}</bdi>
            </td>
            <td className="num">
              <bdi>{row.nowText}</bdi>
            </td>
            <td className="num">
              <StatusChip tone={DIRECTION[row.direction]}>
                <bdi>{row.contributionText}</bdi>
              </StatusChip>
            </td>
            <td className="num">
              <bdi>{row.share ?? '—'}</bdi>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
