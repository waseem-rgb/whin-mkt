'use client';

import type { MessageKey } from '@/i18n/catalogue';
import { formatMoney, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { Band } from '@/lib/attribution';

/** An estimated amount (a float from a model), rounded to whole units, with its currency code. */
export function moneyText(value: number, currency: string, grouping: Grouping): string {
  const whole = Math.round(value);
  return whole < 0 ? `-${formatMoney(String(-whole), currency, grouping)}` : formatMoney(String(whole), currency, grouping);
}

/** 0.1234 → "12.3%". */
export function shareText(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : `${(Math.round(value * 1000) / 10).toFixed(1)}%`;
}

/** A ratio with two decimals ("2.35×"). */
export function ratioText(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : `${value.toFixed(2)}×`;
}

/** "value (low – high)" for a band, with the given formatter. */
export function useBandText() {
  const { t } = useI18n();
  return (band: Band | null | undefined, format: (value: number) => string) => (band ? t('attribution.band', { mean: format(band.mean), low: format(band.low), high: format(band.high) }) : '–');
}

/** A channel key of the mix model or costs ("ads_google", "email") as words. */
export function useChannelName() {
  const { t } = useI18n();
  return (key: string) => {
    const known = ['ads_google', 'ads_meta', 'ads_linkedin', 'ads_tiktok', 'email', 'whatsapp', 'sms', 'push', 'social', 'ads', 'events', 'content', 'other', 'paid_search', 'paid_social', 'web', 'directory', 'phone', 'journey'];
    return known.includes(key) ? t(`attribution.channel.${key.replace(/_(\w)/g, (_m, l: string) => l.toUpperCase())}` as MessageKey) : key;
  };
}

/** A 0–100 level ("42.50") of a value against the highest, for whin-ui charts. */
export function levelOf(value: number, max: number): string {
  if (max <= 0 || value <= 0) return '0';
  return (Math.min(100, (value / max) * 100)).toFixed(2);
}
