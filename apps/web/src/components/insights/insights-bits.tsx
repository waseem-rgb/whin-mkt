'use client';

import { buttonClass } from '@whinora/whin-ui';
import Link from 'next/link';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import type { Dimension, MetricUnit } from '@/lib/insights';

export type InsightsPage = 'ask' | 'briefing' | 'reports' | 'alerts' | 'metrics';

const NAV: { id: InsightsPage; href: string; label: MessageKey }[] = [
  { id: 'ask', href: '/insights', label: 'insights.nav.ask' },
  { id: 'briefing', href: '/insights/briefing', label: 'insights.nav.briefing' },
  { id: 'reports', href: '/insights/reports', label: 'insights.nav.reports' },
  { id: 'alerts', href: '/insights/alerts', label: 'insights.nav.alerts' },
  { id: 'metrics', href: '/insights/metrics', label: 'insights.nav.metrics' },
];

/** Ask your data's pages, as links (each its own address). */
export function InsightsNav(props: { current: InsightsPage }) {
  const { t } = useI18n();
  return (
    <nav className="insights-nav" aria-label={t('insights.nav.label')}>
      {NAV.map((item) => (
        <Link key={item.id} href={item.href} className={buttonClass(item.id === props.current ? 'primary' : 'outline', 'sm')} aria-current={item.id === props.current ? 'page' : undefined}>
          {t(item.label)}
        </Link>
      ))}
    </nav>
  );
}

const DIMENSION_LABELS: Record<Dimension, MessageKey> = {
  brand: 'insights.dim.brand',
  campaign: 'insights.dim.campaign',
  source: 'insights.dim.source',
  channel: 'insights.dim.channel',
  country: 'insights.dim.country',
  day: 'insights.dim.day',
  week: 'insights.dim.week',
  month: 'insights.dim.month',
};

const UNIT_LABELS: Record<MetricUnit, MessageKey> = { count: 'insights.unit.count', money: 'insights.unit.money', percent: 'insights.unit.percent', ratio: 'insights.unit.ratio' };

export function useDimensionLabel() {
  const { t } = useI18n();
  return (dimension: Dimension) => t(DIMENSION_LABELS[dimension]);
}

export function useUnitLabel() {
  const { t } = useI18n();
  return (unit: MetricUnit) => t(UNIT_LABELS[unit]);
}
