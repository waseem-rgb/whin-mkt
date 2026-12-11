// M25-07: the words of an anomaly alert in one language (also used by the Slack / Teams alerts, M22-08).
import { showValue } from './answer.js';
import { type Lang, metricOf, type MetricKey } from './semantic-layer.js';

export type AnomalyWords = { metric: MetricKey; currency: string; day: string; value: string; low: string; high: string; direction: 'up' | 'down' };

/** "Leads on 2026-12-10: 20, usually 2 – 6 (higher than usual)." */
export function anomalyText(row: AnomalyWords, language: Lang): string {
  const metric = metricOf(row.metric)!;
  const currency = row.currency || null;
  const show = (value: string) => showValue(metric.unit === 'count' ? String(Math.round(Number(value))) : value, metric, currency);
  const value = show(row.value);
  const range = `${show(row.low)} – ${show(row.high)}`;
  const name = metric.name[language];
  if (language === 'ar') return `${name} يوم ${row.day}: ${value}، والمعتاد ${range} (${row.direction === 'up' ? 'أعلى' : 'أقل'} من المعتاد).`;
  if (language === 'hi') return `${row.day} को ${name}: ${value}, आम तौर पर ${range} (सामान्य से ${row.direction === 'up' ? 'ज़्यादा' : 'कम'})।`;
  return `${name} on ${row.day}: ${value}, usually ${range} (${row.direction === 'up' ? 'higher' : 'lower'} than usual).`;
}

/** Without the figures (a money metric in a shared chat channel): "Unusual spend (INR) on 2026-12-10 (higher than usual)." */
export function anomalyHeadline(row: Pick<AnomalyWords, 'metric' | 'currency' | 'day' | 'direction'>, language: Lang): string {
  const name = metricOf(row.metric)!.name[language];
  const currency = row.currency ? ` (${row.currency})` : '';
  if (language === 'ar') return `${name}${currency} غير معتاد يوم ${row.day} (${row.direction === 'up' ? 'أعلى' : 'أقل'} من المعتاد).`;
  if (language === 'hi') return `${row.day} को ${name}${currency} असामान्य (सामान्य से ${row.direction === 'up' ? 'ज़्यादा' : 'कम'})।`;
  return `Unusual ${name.toLowerCase()}${currency} on ${row.day} (${row.direction === 'up' ? 'higher' : 'lower'} than usual).`;
}
