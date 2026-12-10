'use client';

import { Card } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import type { InsightWidget } from '@/lib/analytics';
import { api } from '@/lib/api-client';
import type { AnswerBody, Working } from '@/lib/insights';
import { AnswerView, WorkingView } from './ask';
import { WhyButton } from './why';

/**
 * M25-04: a question saved to a dashboard. Its plan is answered again each time the dashboard
 * opens, with the reader's own rights (Agency: its brands; money only with budget:view) and in the
 * reader's language.
 */
export function InsightWidgetView(props: { widget: InsightWidget }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState<{ answer: AnswerBody; working: Working } | { problem: string } | null>(null);
  const plan = JSON.stringify(props.widget.plan);

  useEffect(() => {
    let live = true;
    void api<{ answer: AnswerBody; working: Working }>('/v1/insights/answer', { method: 'POST', body: { plan: JSON.parse(plan) } }).then((result) => {
      if (live) setState(result.ok ? result.data : { problem: result.problem.message });
    });
    return () => {
      live = false;
    };
  }, [plan]);

  return (
    <Card title={props.widget.title}>
      {state === null ? <p className="muted">{t('insights.widget.loading')}</p> : null}
      {state && 'problem' in state ? <p className="muted">{state.problem}</p> : null}
      {state && 'answer' in state ? (
        <>
          <AnswerView answer={state.answer} language={locale} />
          <WorkingView working={state.working} />
          <WhyButton plan={props.widget.plan} />
        </>
      ) : null}
      <p className="insights-widget-link">
        <Link href="/insights">{t('insights.widget.ask')}</Link>
      </p>
    </Card>
  );
}
