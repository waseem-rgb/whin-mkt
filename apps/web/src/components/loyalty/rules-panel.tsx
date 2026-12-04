'use client';

import { Button, Card, CheckboxField, DataGrid, Modal, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatMoney, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type EarnRule, LANGS, type LoyaltyOverview, type Texts, type Tier, textIn } from '@/lib/loyalty';

type RuleDraft = { id: string | null; name: string; kind: 'amount' | 'product'; points: string; perAmount: string; minAmount: string; maxAmount: string; matchField: 'item' | 'category'; matchText: string; multiplier: string; active: boolean };
type TierDraft = { id: string | null; name: Texts; minPoints: string; multiplier: string; benefits: Texts };

/** Earn rules and tiers (M15-01, M15-02). */
export function RulesPanel(props: { overview: LoyaltyOverview; grouping: Grouping }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const { overview } = props;
  const programme = overview.programme!;
  const [rule, setRule] = useState<RuleDraft | null>(null);
  const [tier, setTier] = useState<TierDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const money = (value: string) => formatMoney(value, programme.currency, props.grouping);

  async function send(path: string, method: 'POST' | 'PUT', body: unknown, done: () => void) {
    setBusy(true);
    setProblem(null);
    const result = await api(path, { method, body });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    done();
    toast.show({ tone: 'success', message: t('loyalty.saved') });
    router.refresh();
  }

  const saveRule = () => {
    if (!rule) return;
    const body = {
      name: rule.name,
      kind: rule.kind,
      points: Number(rule.points || 0),
      ...(rule.kind === 'amount' ? { perAmount: rule.perAmount, minAmount: rule.minAmount || null, maxAmount: rule.maxAmount || null } : { matchField: rule.matchField, matchText: rule.matchText, multiplier: rule.multiplier || '1' }),
      active: rule.active,
    };
    void send(rule.id ? `/v1/loyalty/rules/${rule.id}` : '/v1/loyalty/rules', rule.id ? 'PUT' : 'POST', body, () => setRule(null));
  };
  const saveTier = () => {
    if (!tier) return;
    void send(tier.id ? `/v1/loyalty/tiers/${tier.id}` : '/v1/loyalty/tiers', tier.id ? 'PUT' : 'POST', { name: tier.name, minPoints: Number(tier.minPoints), multiplier: tier.multiplier || '1', benefits: tier.benefits }, () => setTier(null));
  };
  const openRule = (row: EarnRule) =>
    setRule({ id: row.id, name: row.name, kind: row.kind, points: String(row.points), perAmount: row.perAmount ?? '', minAmount: row.minAmount ?? '', maxAmount: row.maxAmount ?? '', matchField: row.matchField ?? 'item', matchText: row.matchText ?? '', multiplier: row.multiplier, active: row.active });
  const openTier = (row: Tier) => setTier({ id: row.id, name: row.name, minPoints: String(row.minPoints), multiplier: row.multiplier, benefits: row.benefits });
  const summary = (row: EarnRule) =>
    row.kind === 'amount'
      ? `${t('loyalty.rules.summary.amount', { points: row.points, per: money(row.perAmount ?? '0') })}${row.minAmount ? ` · ≥ ${money(row.minAmount)}` : ''}${row.maxAmount ? ` · < ${money(row.maxAmount)}` : ''}`
      : `${t(`loyalty.rules.match.${row.matchField ?? 'item'}` as MessageKey)} “${row.matchText ?? ''}” · ${t('loyalty.rules.summary.product', { points: row.points, multiplier: row.multiplier })}`;

  return (
    <div className="loyalty-stack">
      <Card
        title={t('loyalty.rules.title')}
        actions={
          overview.can.edit && (
            <Button icon="add" onClick={() => { setProblem(null); setRule({ id: null, name: '', kind: 'amount', points: '1', perAmount: '', minAmount: '', maxAmount: '', matchField: 'category', matchText: '', multiplier: '1', active: true }); }}>
              {t('loyalty.rules.new')}
            </Button>
          )
        }
      >
        <p className="muted">{t('loyalty.rules.help')}</p>
        <DataGrid
          label={t('loyalty.rules.title')}
          rows={overview.rules}
          rowKey={(row) => row.id}
          onRowOpen={overview.can.edit ? openRule : undefined}
          columns={[
            { id: 'name', header: t('loyalty.rules.name'), value: (row) => row.name, mobile: 'title' },
            { id: 'kind', header: t('loyalty.rules.kind'), value: (row) => t(`loyalty.rules.kind.${row.kind}` as MessageKey), desktopOnly: true },
            { id: 'summary', header: t('loyalty.rules.points'), value: summary, mobile: 'subtitle' },
            { id: 'active', header: t('loyalty.rules.active'), value: (row) => (row.active ? 1 : 0), render: (row) => <StatusChip tone={row.active ? 'success' : 'neutral'}>{row.active ? t('loyalty.rules.active') : t('loyalty.rules.off')}</StatusChip>, mobile: true },
          ]}
        />
      </Card>
      <Card
        title={t('loyalty.tiers.title')}
        actions={
          overview.can.edit && (
            <Button icon="add" onClick={() => { setProblem(null); setTier({ id: null, name: {}, minPoints: '', multiplier: '1', benefits: {} }); }}>
              {t('loyalty.tiers.new')}
            </Button>
          )
        }
      >
        <p className="muted">{t('loyalty.tiers.help', { months: programme.tierPeriodMonths })}</p>
        <div className="loyalty-tiers">
          {overview.tiers.map((row) => (
            <section key={row.id} className="loyalty-tier">
              <header>
                <StatusChip tone="info" icon="star">{textIn(row.name, locale)}</StatusChip>
                <span className="muted small">{t('loyalty.tiers.members', { count: formatNumber(row.members, props.grouping) })}</span>
              </header>
              <p>{t('loyalty.tiers.from', { points: formatNumber(row.minPoints, props.grouping), multiplier: row.multiplier })}</p>
              {textIn(row.benefits, locale) && <p className="muted">{textIn(row.benefits, locale)}</p>}
              {overview.can.edit && (
                <Button size="sm" variant="tertiary" icon="edit" onClick={() => { setProblem(null); openTier(row); }}>
                  {t('loyalty.tiers.edit')}
                </Button>
              )}
            </section>
          ))}
        </div>
      </Card>
      {rule && (
        <Modal
          open
          onClose={() => setRule(null)}
          title={rule.id ? t('loyalty.rules.edit') : t('loyalty.rules.new')}
          footer={
            <>
              <Button onClick={() => setRule(null)}>{t('loyalty.cancel')}</Button>
              <Button variant="primary" loading={busy} onClick={saveRule}>
                {t('loyalty.save')}
              </Button>
            </>
          }
        >
          <div className="loyalty-stack">
            <TextField label={t('loyalty.rules.name')} required value={rule.name} error={errors.name} maxLength={120} onChange={(event) => setRule({ ...rule, name: event.target.value })} />
            <SelectField label={t('loyalty.rules.kind')} value={rule.kind} options={(['amount', 'product'] as const).map((kind) => ({ value: kind, label: t(`loyalty.rules.kind.${kind}` as MessageKey) }))} onChange={(event) => setRule({ ...rule, kind: event.target.value as RuleDraft['kind'] })} />
            <TextField label={t('loyalty.rules.points')} inputMode="numeric" dir="ltr" value={rule.points} error={errors.points} onChange={(event) => setRule({ ...rule, points: event.target.value })} />
            {rule.kind === 'amount' ? (
              <>
                <TextField label={`${t('loyalty.rules.perAmount')} (${programme.currency})`} inputMode="decimal" dir="ltr" required value={rule.perAmount} error={errors.perAmount} onChange={(event) => setRule({ ...rule, perAmount: event.target.value })} />
                <TextField label={`${t('loyalty.rules.minAmount')} (${programme.currency})`} inputMode="decimal" dir="ltr" value={rule.minAmount} error={errors.minAmount} onChange={(event) => setRule({ ...rule, minAmount: event.target.value })} />
                <TextField label={`${t('loyalty.rules.maxAmount')} (${programme.currency})`} inputMode="decimal" dir="ltr" value={rule.maxAmount} error={errors.maxAmount} onChange={(event) => setRule({ ...rule, maxAmount: event.target.value })} />
              </>
            ) : (
              <>
                <SelectField label={t('loyalty.rules.matchField')} value={rule.matchField} error={errors.matchField} options={(['item', 'category'] as const).map((field) => ({ value: field, label: t(`loyalty.rules.match.${field}` as MessageKey) }))} onChange={(event) => setRule({ ...rule, matchField: event.target.value as RuleDraft['matchField'] })} />
                <TextField label={t('loyalty.rules.matchText')} required value={rule.matchText} error={errors.matchText} maxLength={120} onChange={(event) => setRule({ ...rule, matchText: event.target.value })} />
                <TextField label={t('loyalty.rules.multiplier')} inputMode="decimal" dir="ltr" value={rule.multiplier} error={errors.multiplier} onChange={(event) => setRule({ ...rule, multiplier: event.target.value })} />
              </>
            )}
            <CheckboxField label={t('loyalty.rules.active')} checked={rule.active} onChange={(event) => setRule({ ...rule, active: event.target.checked })} />
          </div>
        </Modal>
      )}
      {tier && (
        <Modal
          open
          onClose={() => setTier(null)}
          title={tier.id ? t('loyalty.tiers.edit') : t('loyalty.tiers.new')}
          footer={
            <>
              <Button onClick={() => setTier(null)}>{t('loyalty.cancel')}</Button>
              <Button variant="primary" loading={busy} onClick={saveTier}>
                {t('loyalty.save')}
              </Button>
            </>
          }
        >
          <div className="loyalty-stack">
            {LANGS.map((language) => (
              <TextField key={language} label={t('loyalty.settings.nameIn', { language: t(`events.languageNative.${language}` as MessageKey) })} dir={language === 'ar' ? 'rtl' : 'ltr'} lang={language} value={tier.name[language] ?? ''} error={language === 'en' ? errors.name : undefined} maxLength={60} onChange={(event) => setTier({ ...tier, name: { ...tier.name, [language]: event.target.value } })} />
            ))}
            <TextField label={t('loyalty.tiers.minPoints')} inputMode="numeric" dir="ltr" required value={tier.minPoints} error={errors.minPoints} onChange={(event) => setTier({ ...tier, minPoints: event.target.value })} />
            <TextField label={t('loyalty.tiers.multiplier')} inputMode="decimal" dir="ltr" value={tier.multiplier} error={errors.multiplier} onChange={(event) => setTier({ ...tier, multiplier: event.target.value })} />
            {LANGS.map((language) => (
              <TextField key={`b-${language}`} label={t('loyalty.tiers.benefits', { language: t(`events.languageNative.${language}` as MessageKey) })} dir={language === 'ar' ? 'rtl' : 'ltr'} lang={language} value={tier.benefits[language] ?? ''} maxLength={600} onChange={(event) => setTier({ ...tier, benefits: { ...tier.benefits, [language]: event.target.value } })} />
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
