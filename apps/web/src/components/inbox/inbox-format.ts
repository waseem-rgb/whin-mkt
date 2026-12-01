// M00-08: how the Inbox writes people, numbers, money and times: in the company's number format
// (lakh or international, Latin digits) and time zone.
import { useMemo } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { amountDigits, formatNumber, type NumberFormat } from '@/i18n/format';
import type { Translate } from '@/i18n/translate';
import type { InboxItem, RequesterView } from '@/lib/inbox';

export type InboxFormat = { numberFormat: NumberFormat; timeZone: string };

/** "Strategist agent for Priya Sharma", or the person's name. */
export function requesterText(t: Translate, who: RequesterView): string {
  return who.type === 'agent' && who.agentName ? t('inbox.agentFor', { agent: who.agentName, person: who.name }) : who.name;
}

export function useInboxFormat(format: InboxFormat) {
  const { t, locale } = useI18n();
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: format.timeZone, numberingSystem: 'latn' });
    const people = (count: number) => t('inbox.people', { count: formatNumber(count, format.numberFormat) });
    const money = (spend: { amount: string; currency: string }) => {
      try {
        return `${spend.currency} ${amountDigits(spend.amount, spend.currency, format.numberFormat)}`;
      } catch {
        // More decimals than the currency has: shown exactly as the server sent it.
        return `${spend.currency} ${spend.amount}`;
      }
    };
    return {
      when: (iso: string) => time.format(new Date(iso)),
      people,
      money,
      /** "12,000 people · INR 1,50,000.00": what the approver's limits must cover. */
      reach: (item: Pick<InboxItem, 'audienceSize' | 'spend'>) =>
        [item.audienceSize !== null ? people(item.audienceSize) : null, item.spend ? money(item.spend) : null].filter(Boolean).join(' · '),
    };
  }, [t, locale, format.numberFormat, format.timeZone]);
}
