'use client';

import { Button, Card, Chip, IconButton, PageHeader, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import type { BenchmarkRun, MetricCatalogue, MetricDefinition, MetricWord } from '@/lib/insights';
import { api } from '@/lib/api-client';
import { InsightsNav, useDimensionLabel, useUnitLabel } from './insights-bits';

/**
 * M25-02: Ask your data › Metrics. Every trusted definition the answers use, in plain words with
 * its formula, unit, the ways it can be split and its SQL; the company's own words for a metric
 * (Owners and Marketing managers add and remove them).
 */
export function MetricsPage(props: { first: MetricCatalogue }) {
  const { t } = useI18n();
  const toast = useToast();
  const [catalogue, setCatalogue] = useState(props.first);
  const [metric, setMetric] = useState(props.first.metrics[0]?.key ?? 'leads');
  const [word, setWord] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    const result = await api<MetricCatalogue>('/v1/insights/metrics');
    if (result.ok) setCatalogue(result.data);
  }

  async function add() {
    setBusy(true);
    setProblem(null);
    const result = await api<MetricWord>('/v1/insights/metrics/words', { method: 'POST', body: { metric, word } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.fields[0]?.message ?? result.problem.message);
      return;
    }
    toast.show({ tone: 'success', message: t('insights.metrics.added', { word: result.data.word, metric: catalogue.metrics.find((item) => item.key === metric)?.name ?? metric }) });
    setWord('');
    await reload();
  }

  async function remove(item: MetricWord) {
    const result = await api(`/v1/insights/metrics/words/${item.id}`, { method: 'DELETE' });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.metrics.removed', { word: item.word }) });
    await reload();
  }

  return (
    <div className="insights-page">
      <PageHeader title={t('insights.title')} subtitle={t('insights.metrics.subtitle')} />
      <InsightsNav current="metrics" />
      <BenchmarkCard run={catalogue.benchmark} />
      {catalogue.canEditWords ? (
        <Card title={t('insights.metrics.addTitle')}>
          <p className="muted">{t('insights.metrics.addHint')}</p>
          <div className="insights-form-row">
            <SelectField label={t('insights.metrics.metric')} value={metric} options={catalogue.metrics.map((item) => ({ value: item.key, label: item.name }))} onChange={(event) => setMetric(event.target.value)} />
            <TextField label={t('insights.metrics.word')} value={word} maxLength={60} error={problem ?? undefined} onChange={(event) => setWord(event.target.value)} />
            <Button variant="primary" icon="add" disabled={busy || word.trim().length < 2} onClick={() => void add()}>
              {t('insights.metrics.add')}
            </Button>
          </div>
        </Card>
      ) : null}
      <div className="insights-metrics">
        {catalogue.metrics.map((item) => (
          <MetricCard key={item.key} metric={item} companyCurrency={catalogue.companyCurrency} canEdit={catalogue.canEditWords} onRemove={(each) => void remove(each)} />
        ))}
      </div>
    </div>
  );
}

/** A view's full name (schema and view), as in the SQL. */
const viewName = (view: string) => 'insights.' + view;

function MetricCard(props: { metric: MetricDefinition; companyCurrency: string; canEdit: boolean; onRemove: (word: MetricWord) => void }) {
  const { t } = useI18n();
  const dimension = useDimensionLabel();
  const unit = useUnitLabel();
  const { metric } = props;
  return (
    <Card title={metric.name}>
      <p>{metric.meaning}</p>
      {!metric.visible ? <p className="muted">{t('insights.metrics.moneyHidden')}</p> : null}
      <dl className="insights-facts">
        <dt>{t('insights.metrics.formula')}</dt>
        <dd>{metric.formula}</dd>
        <dt>{t('insights.metrics.unit')}</dt>
        <dd>
          {unit(metric.unit)}
          {metric.money ? (
            <>
              {' '}
              <Chip>{t('insights.metrics.money')}</Chip>{' '}
              <span className="muted">{metric.currency === 'row' ? t('insights.metrics.perCurrency') : t('insights.metrics.companyCurrency', { currency: props.companyCurrency })}</span>
            </>
          ) : null}
        </dd>
        <dt>{t('insights.metrics.splitBy')}</dt>
        <dd>{metric.dimensions.map((each) => dimension(each)).join(' · ')}</dd>
        <dt>{t('insights.metrics.views')}</dt>
        <dd>
          <bdi dir="ltr">{metric.views.map(viewName).join(', ')}</bdi>
        </dd>
        <dt>{t('insights.metrics.words')}</dt>
        <dd>
          <bdi>{metric.builtInWords.join(' · ')}</bdi>
        </dd>
        <dt>{t('insights.metrics.companyWords')}</dt>
        <dd>
          {metric.companyWords.length === 0 ? (
            <span className="muted">{t('insights.metrics.noCompanyWords')}</span>
          ) : (
            <ul className="insights-words">
              {metric.companyWords.map((word) => (
                <li key={word.id}>
                  <bdi>{word.word}</bdi>
                  {props.canEdit ? <IconButton icon="delete" label={t('insights.metrics.remove', { word: word.word })} onClick={() => props.onRemove(word)} /> : null}
                </li>
              ))}
            </ul>
          )}
        </dd>
      </dl>
      <details className="insights-sql">
        <summary>{t('insights.metrics.sql')}</summary>
        <pre dir="ltr">
          <code>{metric.sql}</code>
        </pre>
      </details>
    </Card>
  );
}

/** M25-08: the latest benchmark score and its date (the same questions for every company). */
function BenchmarkCard(props: { run: BenchmarkRun | null }) {
  const { t } = useI18n();
  const { run } = props;
  return (
    <Card title={t('insights.benchmark.title')}>
      {run ? (
        <>
          <p>
            <StatusChip tone={run.passed ? 'success' : 'error'}>{run.passed ? t('insights.benchmark.passed') : t('insights.benchmark.failed')}</StatusChip>{' '}
            {t('insights.benchmark.score', { score: String(Math.round(Number(run.score) * 1000) / 10), right: String(run.right), total: String(run.total) })}
          </p>
          <p className="muted">{t('insights.benchmark.unsafe', { refused: String(run.unsafeRefused), total: String(run.unsafeTotal) })}</p>
          <p className="muted">{run.mode === 'live' ? t('insights.benchmark.live', { date: run.runAt.slice(0, 10) }) : t('insights.benchmark.fake', { date: run.runAt.slice(0, 10) })}</p>
        </>
      ) : (
        <p className="muted">{t('insights.benchmark.none')}</p>
      )}
      <p className="muted">{t('insights.benchmark.hint')}</p>
    </Card>
  );
}
