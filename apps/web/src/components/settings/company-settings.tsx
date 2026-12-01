'use client';

import { Button, Card, Fieldset, ReadOnlyField, SelectField, TextField, useToast } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { type FormEvent, useMemo, useState } from 'react';
import { amountDigits } from '@/i18n/format';
import type { MessageKey } from '@/i18n/catalogue';
import { monthName } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import type { Company } from '@/lib/session';

/** Currencies offered first; the company's own is always in the list. */
const CURRENCIES = ['INR', 'AED', 'USD', 'EUR', 'GBP', 'SAR', 'OMR', 'QAR', 'KWD', 'BHD', 'SGD'];
/** Time zones offered (the company's own is always in the list). */
const TIME_ZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Muscat',
  'Asia/Qatar',
  'Asia/Kuwait',
  'Asia/Bahrain',
  'Asia/Singapore',
  'Europe/London',
  'UTC',
];
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const JURISDICTIONS = ['mainland', 'difc', 'adgm'] as const;

type Draft = Pick<
  Company,
  'legalName' | 'displayName' | 'currency' | 'timeZone' | 'fiscalYearStartMonth' | 'jurisdiction' | 'numberFormat'
>;

function draftOf(company: Company): Draft {
  return {
    legalName: company.legalName,
    displayName: company.displayName,
    currency: company.currency,
    timeZone: company.timeZone,
    fiscalYearStartMonth: company.fiscalYearStartMonth,
    jurisdiction: company.jurisdiction,
    numberFormat: company.numberFormat,
  };
}

/**
 * The company's settings (M00-04): names, country (fixed), currency, time zone, fiscal year start,
 * the UAE jurisdiction and the number format. Owners edit; everyone else reads.
 */
export function CompanySettings(props: { company: Company; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [saved, setSaved] = useState(props.company);
  const [draft, setDraft] = useState<Draft>(draftOf(props.company));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const readOnly = !props.canEdit;

  // R3 #2: names from the message catalogue, so the server and the browser write the same text.
  const monthOf = (month: number) => monthName(t, month);
  const currencyName = (code: string) => {
    const key = `currency.${code}` as MessageKey;
    const name = t(key);
    return name === key ? code : `${code} · ${name}`;
  };

  const currencies = [...new Set([saved.currency, ...CURRENCIES])];
  const zones = [...new Set([saved.timeZone, ...TIME_ZONES])];
  const changed = JSON.stringify(draft) !== JSON.stringify(draftOf(saved));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = {
      legalName: draft.legalName.trim() ? undefined : t('settings.error.required'),
      displayName: draft.displayName.trim() ? undefined : t('settings.error.required'),
    };
    setErrors(found);
    if (found.legalName || found.displayName) return;
    setBusy(true);
    const result = await api<Company>('/v1/company', {
      method: 'PATCH',
      body: { ...draft, legalName: draft.legalName.trim(), displayName: draft.displayName.trim(), ...(saved.country === 'AE' ? {} : { jurisdiction: undefined }) },
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setSaved(result.data);
    setDraft(draftOf(result.data));
    toast.show({ tone: 'success', message: t('settings.company.saved') });
    // The header and avatar menu show the company's name.
    router.refresh();
  }

  return (
    <form className="settings-form" noValidate onSubmit={(event) => void submit(event)}>
      <Card title={t('settings.company.title')} icon="settings">
        {readOnly && <p className="muted settings-note">{t('settings.ownerOnly')}</p>}
        <Fieldset legend={t('settings.company.identity')}>
          <TextField
            label={t('settings.company.legalName')}
            value={draft.legalName}
            readOnly={readOnly}
            required={!readOnly}
            error={errors.legalName}
            maxLength={200}
            onChange={(event) => set('legalName', event.target.value)}
          />
          <TextField
            label={t('settings.company.displayName')}
            help={t('settings.company.displayNameHelp')}
            value={draft.displayName}
            readOnly={readOnly}
            required={!readOnly}
            error={errors.displayName}
            maxLength={120}
            onChange={(event) => set('displayName', event.target.value)}
          />
          <ReadOnlyField
            label={t('settings.company.country')}
            help={t('settings.company.countryHelp')}
            value={t(saved.country === 'IN' ? 'settings.country.IN' : 'settings.country.AE')}
          />
          {saved.country === 'AE' && (
            <SelectField
              label={t('settings.company.jurisdiction')}
              value={draft.jurisdiction ?? 'mainland'}
              readOnly={readOnly}
              error={errors.jurisdiction}
              options={JURISDICTIONS.map((value) => ({ value, label: t(`settings.jurisdiction.${value}`) }))}
              onChange={(event) => set('jurisdiction', event.target.value as Draft['jurisdiction'])}
            />
          )}
        </Fieldset>
        <Fieldset legend={t('settings.company.money')}>
          <SelectField
            label={t('settings.company.currency')}
            value={draft.currency}
            readOnly={readOnly}
            error={errors.currency}
            options={currencies.map((code) => ({ value: code, label: currencyName(code) }))}
            onChange={(event) => set('currency', event.target.value)}
          />
          <SelectField
            label={t('settings.company.fiscalYear')}
            value={String(draft.fiscalYearStartMonth)}
            readOnly={readOnly}
            error={errors.fiscalYearStartMonth}
            options={MONTHS.map((month) => ({ value: String(month), label: monthOf(month) }))}
            onChange={(event) => set('fiscalYearStartMonth', Number(event.target.value))}
          />
          <SelectField
            label={t('settings.company.timeZone')}
            value={draft.timeZone}
            readOnly={readOnly}
            error={errors.timeZone}
            options={zones.map((zone) => ({ value: zone, label: zone }))}
            onChange={(event) => set('timeZone', event.target.value)}
          />
          <SelectField
            label={t('settings.company.numberFormat')}
            value={draft.numberFormat}
            readOnly={readOnly}
            error={errors.numberFormat}
            options={(['lakh', 'international'] as const).map((value) => ({
              value,
              label: t(`settings.numberFormat.${value}`, { sample: amountDigits('1234567', 'INR', value) }),
            }))}
            onChange={(event) => set('numberFormat', event.target.value as Draft['numberFormat'])}
          />
        </Fieldset>
        {!readOnly && (
          <div className="settings-actions">
            <Button disabled={!changed || busy} onClick={() => setDraft(draftOf(saved))}>
              {t('settings.discard')}
            </Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!changed}>
              {t('settings.save')}
            </Button>
          </div>
        )}
      </Card>
      <Card title={t('settings.signIn.title')} icon="lock">
        <p className="settings-note">{t('settings.signIn.local')}</p>
        <p className="muted settings-note">{t('settings.signIn.sso')}</p>
      </Card>
    </form>
  );
}
