'use client';

import { BarChart, buttonClass, DateField, SelectField } from '@whinora/whin-ui';
import type { ComponentProps } from 'react';
import Link from 'next/link';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type Brand, MODELS, type Model } from '@/lib/analytics';

/** Analytics › Campaign ROI | Funnel | Attribution | Dashboards | Weekly report, as links (each its own address). */
export function AnalyticsNav(props: { current: 'roi' | 'funnel' | 'attribution' | 'dashboards' | 'reports' | 'measure' }) {
  const { t } = useI18n();
  const items = [
    { id: 'roi', href: '/analytics', label: t('analytics.nav.roi') },
    { id: 'funnel', href: '/analytics/funnel', label: t('analytics.nav.funnel') },
    { id: 'attribution', href: '/analytics/attribution', label: t('analytics.nav.attribution') },
    // M10-01, M10-05.
    { id: 'dashboards', href: '/analytics/dashboards', label: t('analytics.nav.dashboards') },
    { id: 'reports', href: '/analytics/reports', label: t('analytics.nav.reports') },
    // M28 Attribution 2.
    { id: 'measure', href: '/analytics/measure', label: t('analytics.nav.measure') },
  ] as const;
  return (
    <nav className="analytics-nav" aria-label={t('analytics.nav.label')}>
      {items.map((item) => (
        <Link key={item.id} href={item.href} className={buttonClass(item.id === props.current ? 'primary' : 'outline', 'sm')} aria-current={item.id === props.current ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/** A code as a message key part: "time_decay" → "timeDecay". */
export const keyPart = (code: string) => code.replace(/_(\w)/g, (_match, letter: string) => letter.toUpperCase());

export function useModelLabel() {
  const { t } = useI18n();
  return (model: Model | 'data_driven') => t(`analytics.model.${keyPart(model)}` as MessageKey);
}

export function useChannelLabel() {
  const { t } = useI18n();
  return (channel: string) => t(`analytics.channel.${keyPart(channel)}` as MessageKey);
}

/** The model picker: every model with its name (the explanation is shown under it). */
export function ModelField(props: { value: Model; onChange: (model: Model) => void }) {
  const { t } = useI18n();
  const label = useModelLabel();
  return <SelectField label={t('analytics.model')} value={props.value} options={MODELS.map((model) => ({ value: model, label: label(model) }))} onChange={(event) => props.onChange(event.target.value as Model)} />;
}

/** Range and brand: the filters every report shares. */
export function RangeFields(props: { from: string; to: string; brandId: string; brands: Brand[]; onChange: (next: { from: string; to: string; brandId: string }) => void }) {
  const { t } = useI18n();
  const current = { from: props.from, to: props.to, brandId: props.brandId };
  return (
    <>
      <DateField label={t('analytics.from')} value={props.from} onChange={(event) => props.onChange({ ...current, from: event.target.value })} />
      <DateField label={t('analytics.to')} value={props.to} onChange={(event) => props.onChange({ ...current, to: event.target.value })} />
      <SelectField label={t('analytics.brand')} value={props.brandId} options={[{ value: '', label: t('analytics.allBrands') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(event) => props.onChange({ ...current, brandId: event.target.value })} />
    </>
  );
}

/** A row key as words: a campaign's name, a channel, "No campaign", "No touchpoint in the window", "Total". */
export function useKeyLabel(by: 'campaign' | 'channel', labels: Record<string, string | null>) {
  const { t } = useI18n();
  const channel = useChannelLabel();
  return (key: string) => {
    if (key === '_none') return t('analytics.noCampaign');
    if (key === '_no_touch') return t('analytics.noTouch');
    if (key === '_unattributed') return t('analytics.unattributed');
    if (key === '_total') return t('analytics.total');
    return by === 'channel' ? channel(key) : (labels[key] ?? key);
  };
}

/** Where a figure comes from (ADR-0002), in words. */
export function useSourceText() {
  const { t } = useI18n();
  return (source: 'mkt' | 'crm' | 'finance') => t(`analytics.origin.${source}` as MessageKey);
}

/** Longest category label under a chart (characters); longer names end in "…". */
export const CHART_LABEL_MAX = 14;

/** A category label short enough to sit under its own bars (CW-6): clipped with "…", never wrapped into the next group. */
export function clipLabel(text: string, max = CHART_LABEL_MAX): string {
  const chars = [...text.trim()];
  if (chars.slice(0, max).length === chars.length) return text.trim();
  return `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/**
 * M10 fix round 1 (CW-6): the WHIN bar chart with category labels clipped, so a long campaign name
 * never shifts the labels under the other groups. The full names stay in the report's table.
 * (The copied Finance chart itself is not changed.)
 */
export function AnalyticsBarChart(props: ComponentProps<typeof BarChart>) {
  return <BarChart {...props} categories={props.categories.map((category) => ({ ...category, label: clipLabel(category.label) }))} />;
}
