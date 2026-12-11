'use client';

import { Button } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { Explanations, Share } from '@/lib/predictions';

/**
 * M24-06 on the profile: "Why?" — what moved each prediction away from the average person (scores)
 * or the typical customer (lifetime value, next purchase). The parts add up to the difference.
 */
export function WhyPanel(props: { contactId: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [why, setWhy] = useState<Explanations | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function load() {
    setBusy(true);
    const result = await api<Explanations>(`/v1/predictions/contacts/${props.contactId}/why`);
    setBusy(false);
    if (!result.ok) return setProblem(result.problem.message);
    setWhy(result.data);
  }

  const n = (value: number, digits = 0) => formatNumber(value, props.grouping, digits);
  const SIGNS: Record<string, string> = { '1': '+', '-1': '\u2212', '0': '' };
  const signed = (text: string, amount: number) => (SIGNS[String(Math.sign(amount))] ?? '') + text.replace(/^-/, '');
  const digits = (value: number) => (Number.isInteger(value) ? 0 : 1);
  const points = (share: Share) => signed(n(Math.abs(share.amount), digits(share.amount)), share.amount);

  if (!why)
    return (
      <div className="predict-stack">
        <Button icon="ai" loading={busy} onClick={() => void load()}>
          {t('predict.why.open')}
        </Button>
        {problem && <p role="alert">{problem}</p>}
      </div>
    );
  const nothing = !why.conversion && !why.churn && !why.clv && !why.nextPurchase;
  const list = (rows: { key: string; amount: string; text: string }[]) => (
    <ul className="predict-list">
      {rows.map((row) => (
        <li key={row.key}>
          <bdi className="num">{row.amount}</bdi> <bdi>{row.text}</bdi>
        </li>
      ))}
    </ul>
  );
  const input = (kind: 'clv' | 'next', share: Share) => {
    const label = t(`predict.why.${kind}.${share.input}` as MessageKey);
    if (share.value === null) return t('predict.why.inputNoValue', { input: label });
    return t('predict.why.inputText', { input: label, value: n(share.value, digits(share.value)), reference: share.reference === null ? '—' : n(share.reference, digits(share.reference)) });
  };
  return (
    <div className="predict-stack" aria-live="polite">
      <strong>{t('predict.why.title')}</strong>
      {!why.profilingConsent && <p className="muted">{t('predict.contact.noConsent')}</p>}
      {why.profilingConsent && nothing && <p className="muted">{t('predict.why.nothing')}</p>}
      {(['conversion', 'churn'] as const).map((kind) => {
        const one = why[kind];
        if (!one) return null;
        return (
          <div key={kind} className="predict-stack">
            <span>{t(`predict.why.score.${kind}` as MessageKey, { score: n(one.result), reference: n(one.reference) })}</span>
            {list(one.shares.map((share) => ({ key: share.input, amount: t('predict.why.points', { points: points(share) }), text: t(`autopilot.featureName.${share.input}` as MessageKey) })))}
          </div>
        );
      })}
      {why.clv && (
        <div className="predict-stack">
          <span>
            {t('predict.why.clvText', {
              value: `${why.clv.currency} ${amountDigits(why.clv.result, why.clv.currency, props.grouping)}`,
              reference: `${why.clv.currency} ${amountDigits(why.clv.reference, why.clv.currency, props.grouping)}`,
            })}
          </span>
          {list(why.clv.shares.map((share) => ({ key: share.input, amount: signed(`${why.clv!.currency} ${amountDigits(String(Math.abs(Number(share.amount)).toFixed(2)), why.clv!.currency, props.grouping)}`, Number(share.amount)), text: input('clv', { ...share, amount: Number(share.amount) }) })))}
        </div>
      )}
      {why.nextPurchase && (
        <div className="predict-stack">
          <span>{t(why.nextPurchase.result >= 0 ? 'predict.why.nextText' : 'predict.why.nextOverdue', { days: n(Math.abs(why.nextPurchase.result)), reference: n(why.nextPurchase.reference) })}</span>
          {list(why.nextPurchase.shares.map((share) => ({ key: share.input, amount: t('predict.why.days', { days: signed(n(Math.abs(share.amount), digits(share.amount)), share.amount) }), text: input('next', share) })))}
        </div>
      )}
      <p className="muted">{t('predict.why.note')}</p>
    </div>
  );
}
