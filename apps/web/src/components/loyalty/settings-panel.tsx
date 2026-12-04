'use client';

import { Button, Card, CheckboxField, SelectField, SupportBanner, TextField, useToast } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { LANGS, type LoyaltyOverview, type Programme, type Texts } from '@/lib/loyalty';

/** The programme's settings (M15-01, M15-03): loyalty:manage changes them; others read them. */
export function SettingsPanel(props: { overview: LoyaltyOverview }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const { overview } = props;
  const programme = overview.programme;
  const canManage = overview.can.manage;
  const [name, setName] = useState<Texts>(programme?.name ?? {});
  const [brandId, setBrandId] = useState(programme?.brand.id ?? overview.brands[0]?.id ?? '');
  const [status, setStatus] = useState<Programme['status']>(programme?.status ?? 'active');
  const [expiryKind, setExpiryKind] = useState<Programme['expiryKind']>(programme?.expiryKind ?? 'fixed');
  const [expiryMonths, setExpiryMonths] = useState(String(programme?.expiryMonths ?? 12));
  const [warnDays, setWarnDays] = useState(String(programme?.warnDays ?? 30));
  const [tierPeriod, setTierPeriod] = useState(String(programme?.tierPeriodMonths ?? 12));
  const [referral, setReferral] = useState(programme?.referral ?? { enabled: true, referrerPoints: 500, friendPoints: 250, refundDays: 14, dailyLimit: 5, yearlyCap: 20 });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const int = (value: string) => (value.trim() === '' ? undefined : Number(value));

  async function save() {
    setBusy('save');
    setProblem(null);
    const result = await api('/v1/loyalty/programme', {
      method: 'PUT',
      body: { name, brandId, status, expiryKind, expiryMonths: int(expiryMonths), warnDays: int(warnDays), tierPeriodMonths: int(tierPeriod), referral },
    });
    setBusy(null);
    if (!result.ok) return setProblem(result.problem);
    toast.show({ tone: 'success', message: t('loyalty.saved') });
    router.refresh();
  }

  async function switchSource(source: 'mkt' | 'finance') {
    setBusy('source');
    const result = await api('/v1/loyalty/programme/source', { method: 'POST', body: { source } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('loyalty.settings.switched') });
    router.refresh();
  }

  const numberField = (label: string, value: string, set: (value: string) => void, error?: string) => (
    <TextField label={label} inputMode="numeric" dir="ltr" value={value} error={error} readOnly={!canManage} onChange={(event) => set(event.target.value)} />
  );

  return (
    <div className="loyalty-stack">
      {!canManage && <SupportBanner title={t('loyalty.settings.title')} text={t('loyalty.settings.readOnly')} />}
      <Card title={programme ? t('loyalty.settings.title') : t('loyalty.settings.setUp')}>
        <div className="loyalty-form">
          {LANGS.map((language) => (
            <TextField
              key={language}
              label={t('loyalty.settings.nameIn', { language: t(`events.languageNative.${language}` as MessageKey) })}
              dir={language === 'ar' ? 'rtl' : 'ltr'}
              lang={language}
              value={name[language] ?? ''}
              error={language === 'en' ? errors.name : undefined}
              maxLength={120}
              readOnly={!canManage}
              onChange={(event) => setName({ ...name, [language]: event.target.value })}
            />
          ))}
          <SelectField label={t('loyalty.settings.brand')} value={brandId} error={errors.brandId} disabled={!canManage} options={overview.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
          <SelectField label={t('loyalty.settings.status')} value={status} disabled={!canManage} options={(['active', 'paused'] as const).map((value) => ({ value, label: t(`loyalty.settings.status.${value}` as MessageKey) }))} onChange={(event) => setStatus(event.target.value as Programme['status'])} />
          <SelectField label={t('loyalty.settings.expiry')} value={expiryKind} disabled={!canManage} options={(['none', 'rolling', 'fixed'] as const).map((value) => ({ value, label: t(`loyalty.settings.expiry.${value}` as MessageKey) }))} onChange={(event) => setExpiryKind(event.target.value as Programme['expiryKind'])} />
          {expiryKind !== 'none' && numberField(t('loyalty.settings.expiryMonths'), expiryMonths, setExpiryMonths, errors.expiryMonths)}
          {expiryKind !== 'none' && numberField(t('loyalty.settings.warnDays'), warnDays, setWarnDays, errors.warnDays)}
          {numberField(t('loyalty.settings.tierPeriod'), tierPeriod, setTierPeriod, errors.tierPeriodMonths)}
        </div>
      </Card>
      <Card title={t('loyalty.settings.referrals')}>
        <div className="loyalty-form">
          <CheckboxField label={t('loyalty.settings.referralOn')} checked={referral.enabled} disabled={!canManage} onChange={(event) => setReferral({ ...referral, enabled: event.target.checked })} />
          {numberField(t('loyalty.settings.referrerPoints'), String(referral.referrerPoints), (v) => setReferral({ ...referral, referrerPoints: Number(v) || 0 }), errors['referral.referrerPoints'])}
          {numberField(t('loyalty.settings.friendPoints'), String(referral.friendPoints), (v) => setReferral({ ...referral, friendPoints: Number(v) || 0 }), errors['referral.friendPoints'])}
          {numberField(t('loyalty.settings.refundDays'), String(referral.refundDays), (v) => setReferral({ ...referral, refundDays: Number(v) || 0 }), errors['referral.refundDays'])}
          {numberField(t('loyalty.settings.dailyLimit'), String(referral.dailyLimit), (v) => setReferral({ ...referral, dailyLimit: Number(v) || 0 }), errors['referral.dailyLimit'])}
          {numberField(t('loyalty.settings.yearlyCap'), String(referral.yearlyCap), (v) => setReferral({ ...referral, yearlyCap: Number(v) || 0 }), errors['referral.yearlyCap'])}
        </div>
      </Card>
      {canManage && (
        <div className="loyalty-actions">
          <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
            {programme ? t('loyalty.save') : t('loyalty.settings.setUp')}
          </Button>
        </div>
      )}
      {programme && (
        <Card title={t('loyalty.settings.source')}>
          <p>
            <strong>{t(programme.source === 'mkt' ? 'loyalty.source.mkt' : 'loyalty.source.finance')}</strong>{' '}
            <span className="muted">{t('loyalty.source.since', { date: formatDateTime(t, programme.sourceSince, programme.timeZone) })}</span>
          </p>
          <p className="muted">{t('loyalty.settings.sourceHelp')}</p>
          {!overview.financeConnected && programme.source === 'mkt' && <p className="muted">{t('loyalty.settings.financeNotConnected')}</p>}
          {canManage && (
            <div className="loyalty-actions">
              {programme.source === 'mkt' ? (
                <Button disabled={!overview.financeConnected} loading={busy === 'source'} onClick={() => void switchSource('finance')}>
                  {t('loyalty.settings.useFinance')}
                </Button>
              ) : (
                <Button loading={busy === 'source'} onClick={() => void switchSource('mkt')}>
                  {t('loyalty.settings.useMkt')}
                </Button>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
