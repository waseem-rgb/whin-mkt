'use client';

import { Amount, Button, Card, DataGrid, EmptyState, Modal, SelectField, StatusChip, SupportBanner, TextField, useToast } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { keyOf, LANGS, type LoyaltyOverview, REDEMPTION_TONE, type Reward, REWARD_TONE, type Texts, textIn } from '@/lib/loyalty';

type Draft = { id: string | null; name: Texts; pointsCost: string; kind: 'fixed' | 'percent'; value: string; stock: string; codeValidDays: string; minTierId: string; status: 'active' | 'archived' };

const empty: Draft = { id: null, name: {}, pointsCost: '', kind: 'fixed', value: '', stock: '', codeValidDays: '90', minTierId: '', status: 'active' };

/** The reward catalogue (M15-02): what members can redeem, and checking / using a code at the till. */
export function RewardsPanel(props: { overview: LoyaltyOverview; grouping: Grouping }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const { overview } = props;
  const programme = overview.programme!;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [code, setCode] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [checked, setChecked] = useState<{ code: string; status: string; reward: Texts } | null>(null);
  const errors = fieldErrors(problem);
  const value = (reward: Pick<Reward, 'kind' | 'value' | 'currency'>) =>
    reward.kind === 'percent' ? t('loyalty.rewards.percent', { value: reward.value.replace(/\.00$/, '') }) : <Amount value={amountDigits(reward.value, reward.currency, props.grouping)} currency={reward.currency} />;

  async function save() {
    if (!draft) return;
    setBusy(true);
    setProblem(null);
    const body = {
      name: draft.name,
      pointsCost: Number(draft.pointsCost),
      kind: draft.kind,
      value: draft.value,
      stock: draft.stock.trim() ? Number(draft.stock) : null,
      codeValidDays: Number(draft.codeValidDays),
      minTierId: draft.minTierId || null,
      status: draft.status,
    };
    const result = await api(draft.id ? `/v1/loyalty/rewards/${draft.id}` : '/v1/loyalty/rewards', { method: draft.id ? 'PUT' : 'POST', body });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    setDraft(null);
    toast.show({ tone: 'success', message: t('loyalty.saved') });
    router.refresh();
  }

  async function check() {
    setChecked(null);
    const result = await api<{ code: string; status: string; reward: Texts }>(`/v1/loyalty/codes/${encodeURIComponent(code.trim().toUpperCase())}`);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setChecked(result.data);
  }

  async function use() {
    const result = await api('/v1/loyalty/codes/use', { method: 'POST', body: { code: code.trim().toUpperCase(), orderRef } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.fields[0]?.message ?? result.problem.message });
    toast.show({ tone: 'success', message: t('loyalty.codes.used') });
    setChecked(null);
    setCode('');
    setOrderRef('');
  }

  const open = (reward: Reward) =>
    setDraft({ id: reward.id, name: reward.name, pointsCost: String(reward.pointsCost), kind: reward.kind, value: reward.value, stock: reward.stock === null ? '' : String(reward.stock), codeValidDays: String(reward.codeValidDays), minTierId: reward.minTierId ?? '', status: reward.status });

  return (
    <div className="loyalty-stack">
      {overview.financeConnected && <SupportBanner title={t('loyalty.tab.rewards')} text={t('loyalty.rewards.financeNote')} />}
      <Card
        title={t('loyalty.tab.rewards')}
        actions={
          overview.can.edit && (
            <Button icon="add" onClick={() => { setProblem(null); setDraft({ ...empty }); }}>
              {t('loyalty.rewards.new')}
            </Button>
          )
        }
      >
        {overview.rewards.length === 0 ? (
          <EmptyState icon="mkt-loyalty" title={t('loyalty.rewards.emptyTitle')} />
        ) : (
          <DataGrid
            label={t('loyalty.tab.rewards')}
            rows={overview.rewards}
            rowKey={(row) => row.id}
            onRowOpen={overview.can.edit ? open : undefined}
            columns={[
              { id: 'name', header: t('loyalty.rewards.name'), value: (row) => textIn(row.name, locale), mobile: 'title', sortable: true },
              { id: 'cost', header: t('loyalty.rewards.cost'), value: (row) => row.pointsCost, render: (row) => <bdi>{formatNumber(row.pointsCost, props.grouping)}</bdi>, align: 'end', mobile: true, sortable: true },
              { id: 'value', header: t('loyalty.rewards.value'), value: (row) => Number(row.value), render: (row) => value(row), align: 'end', desktopOnly: true },
              { id: 'stock', header: t('loyalty.rewards.stock'), value: (row) => row.stockLeft ?? Number.MAX_SAFE_INTEGER, render: (row) => (row.stock === null ? t('loyalty.rewards.unlimited') : t('loyalty.rewards.left', { left: row.stockLeft ?? 0, stock: row.stock })), desktopOnly: true },
              { id: 'redeemed', header: t('loyalty.rewards.redeemed'), value: (row) => row.redeemed, align: 'end', desktopOnly: true, sortable: true },
              { id: 'state', header: t('loyalty.rewards.state'), value: (row) => row.state, render: (row) => <StatusChip tone={REWARD_TONE[row.state]}>{t(`loyalty.rewards.state.${keyOf(row.state)}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
            ]}
          />
        )}
      </Card>
      <Card title={t('loyalty.codes.title')}>
        <div className="loyalty-inline">
          <TextField label={t('loyalty.codes.code')} dir="ltr" value={code} onChange={(event) => setCode(event.target.value)} />
          <Button disabled={!code.trim()} onClick={() => void check()}>
            {t('loyalty.codes.check')}
          </Button>
        </div>
        {checked && (
          <div className="loyalty-inline">
            <span>
              <strong>{textIn(checked.reward, locale)}</strong>{' '}
              <StatusChip tone={REDEMPTION_TONE[checked.status] ?? 'neutral'}>{t(`loyalty.redemption.${keyOf(checked.status)}` as MessageKey)}</StatusChip>
            </span>
            {overview.can.edit && checked.status === 'issued' && (
              <>
                <TextField label={t('loyalty.codes.order')} value={orderRef} maxLength={120} onChange={(event) => setOrderRef(event.target.value)} />
                <Button variant="primary" onClick={() => void use()}>
                  {t('loyalty.codes.use')}
                </Button>
              </>
            )}
          </div>
        )}
      </Card>
      {draft && (
        <Modal
          open
          onClose={() => setDraft(null)}
          title={draft.id ? t('loyalty.rewards.edit') : t('loyalty.rewards.new')}
          footer={
            <>
              <Button onClick={() => setDraft(null)}>{t('loyalty.cancel')}</Button>
              <Button variant="primary" loading={busy} onClick={() => void save()}>
                {t('loyalty.save')}
              </Button>
            </>
          }
        >
          <div className="loyalty-stack">
            {LANGS.map((language) => (
              <TextField
                key={language}
                label={t('loyalty.rewards.nameIn', { language: t(`events.languageNative.${language}` as MessageKey) })}
                dir={language === 'ar' ? 'rtl' : 'ltr'}
                lang={language}
                value={draft.name[language] ?? ''}
                error={language === 'en' ? errors.name : undefined}
                maxLength={120}
                onChange={(event) => setDraft({ ...draft, name: { ...draft.name, [language]: event.target.value } })}
              />
            ))}
            <TextField label={t('loyalty.rewards.cost')} inputMode="numeric" dir="ltr" required value={draft.pointsCost} error={errors.pointsCost} onChange={(event) => setDraft({ ...draft, pointsCost: event.target.value })} />
            <SelectField
              label={t('loyalty.rewards.kind')}
              value={draft.kind}
              error={errors.kind}
              options={(['fixed', 'percent'] as const).map((kind) => ({ value: kind, label: t(`loyalty.rewards.kind.${kind}` as MessageKey) }))}
              onChange={(event) => setDraft({ ...draft, kind: event.target.value as Draft['kind'] })}
            />
            <TextField label={`${t('loyalty.rewards.value')} (${draft.kind === 'percent' ? '%' : programme.currency})`} inputMode="decimal" dir="ltr" required value={draft.value} error={errors.value} onChange={(event) => setDraft({ ...draft, value: event.target.value })} />
            <TextField label={t('loyalty.rewards.stock')} help={t('loyalty.rewards.stockHelp')} inputMode="numeric" dir="ltr" value={draft.stock} error={errors.stock} onChange={(event) => setDraft({ ...draft, stock: event.target.value })} />
            <TextField label={t('loyalty.rewards.codeDays')} inputMode="numeric" dir="ltr" value={draft.codeValidDays} error={errors.codeValidDays} onChange={(event) => setDraft({ ...draft, codeValidDays: event.target.value })} />
            <SelectField
              label={t('loyalty.rewards.minTier')}
              value={draft.minTierId}
              options={[{ value: '', label: t('loyalty.rewards.anyTier') }, ...overview.tiers.map((tier) => ({ value: tier.id, label: textIn(tier.name, locale) }))]}
              onChange={(event) => setDraft({ ...draft, minTierId: event.target.value })}
            />
            {draft.id && (
              <SelectField
                label={t('loyalty.rewards.state')}
                value={draft.status}
                options={[
                  { value: 'active', label: t('loyalty.rewards.state.active') },
                  { value: 'archived', label: t('loyalty.rewards.state.archived') },
                ]}
                onChange={(event) => setDraft({ ...draft, status: event.target.value as Draft['status'] })}
              />
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
