// M00-08: the sentences for the reasons every request type may give, in English, Arabic and Hindi.
// A type adds its own in `describe.reasons`. `{name}` is replaced by the parameter of that name:
// numbers are grouped as the company writes them (lakh or international, Latin digits), money is
// "INR 25,000".
import type { Language } from '../../errors/messages.js';
import type { LocalText, Reason, ReasonParam } from './inbox-types.js';

export const SHARED_REASONS: Record<string, LocalText> = {
  audience_over_limit: {
    en: 'Reaches {audience} people: over the requester’s audience limit of {limit}.',
    ar: 'يصل إلى {audience} شخص: أكثر من حدّ الجمهور المسموح لمقدّم الطلب ({limit}).',
    hi: '{audience} लोगों तक पहुँचता है: अनुरोध करने वाले की ऑडियंस सीमा {limit} से ज़्यादा।',
  },
  spend_over_limit: {
    en: 'Commits {spend}: over the requester’s spend limit of {limit}.',
    ar: 'يلتزم بمبلغ {spend}: أكثر من حدّ الإنفاق المسموح لمقدّم الطلب ({limit}).',
    hi: '{spend} खर्च करता है: अनुरोध करने वाले की खर्च सीमा {limit} से ज़्यादा।',
  },
  contacts_customers: {
    en: 'It contacts customers.',
    ar: 'يتواصل مع العملاء.',
    hi: 'इससे ग्राहकों से संपर्क किया जाएगा।',
  },
  agent_proposal: {
    en: 'An AI agent proposed it: agents propose, people approve.',
    ar: 'اقترحه وكيل ذكاء اصطناعي: الوكلاء يقترحون والأشخاص يوافقون.',
    hi: 'इसे एक AI एजेंट ने प्रस्तावित किया है: एजेंट प्रस्ताव देते हैं, लोग मंज़ूरी देते हैं।',
  },
};

export type NumberFormat = 'lakh' | 'international';

function grouped(value: number | bigint, format: NumberFormat, fractionDigits = 0): string {
  return new Intl.NumberFormat(format === 'lakh' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
    numberingSystem: 'latn',
  }).format(value);
}

/** "25000.5", INR, lakh → "INR 25,000.50" (exact: the decimal string is never a float). */
export function formatMoney(amount: string, currency: string, format: NumberFormat): string {
  const [whole = '0', fraction = ''] = amount.split('.');
  const cents = fraction.replace(/0+$/, '');
  return `${currency} ${grouped(BigInt(whole), format)}${cents ? `.${fraction.padEnd(2, '0').slice(0, Math.max(2, cents.length))}` : ''}`;
}

function paramText(value: ReasonParam, format: NumberFormat): string {
  if (typeof value === 'number') return grouped(value, format);
  if (typeof value === 'string') return value;
  return formatMoney(value.amount, value.currency, format);
}

/** The reason in the reader's language; an unknown code shows as itself. */
export function reasonText(reason: Reason, texts: Record<string, LocalText>, language: Language, format: NumberFormat): string {
  const text = texts[reason.code]?.[language];
  if (!text) return reason.code;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = reason.params?.[name];
    return value === undefined ? whole : paramText(value, format);
  });
}
