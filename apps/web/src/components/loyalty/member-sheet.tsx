'use client';

import { Button, Card, EmptyState, FactList, SelectField, SideSheet, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { formatMoney, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { keyOf, type LoyaltyOverview, MESSAGE_TONE, type MemberDetail, REDEMPTION_TONE, REFERRAL_TONE, type ReferralStatus, textIn } from '@/lib/loyalty';

/** One member (M15): balance, tier, referral code and link, redeem / adjust, and their history. */
export function MemberSheet(props: { memberId: string; overview: LoyaltyOverview; grouping: Grouping; onClose: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const programme = props.overview.programme!;
  const [member, setMember] = useState<MemberDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [rewardId, setRewardId] = useState('');
  const [adjustPoints, setAdjustPoints] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const number = (value: number) => formatNumber(value, props.grouping);
  const zone = programme.timeZone;

  const load = useCallback(async () => {
    const result = await api<MemberDetail>(`/v1/loyalty/members/${props.memberId}`);
    if (result.ok) {
      setMember(result.data);
      setRewardId((current) => current || result.data.rewards[0]?.id || '');
    } else setFailed(true);
  }, [props.memberId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(name: string, path: string, body?: unknown, done?: (data: Record<string, unknown>) => string) {
    setBusy(name);
    setProblem(null);
    const result = await api<Record<string, unknown>>(path, { method: 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (done) toast.show({ tone: 'success', message: done(result.data) });
    await load();
    router.refresh();
  }

  const rewardLabel = (reward: MemberDetail['rewards'][number]) =>
    `${textIn(reward.name, locale)} · ${t('loyalty.points', { count: number(reward.pointsCost) })}`;

  return (
    <SideSheet open onClose={props.onClose} title={member?.contact.name ?? t('loyalty.member.title')} size="lg">
      {!member ? (
        failed ? <EmptyState icon="error" title={t('loyalty.loadFailed')} /> : <p className="muted">{t('events.loading')}</p>
      ) : (
        <div className="loyalty-stack">
          {member.status === 'closed' && <StatusChip tone="neutral">{t('loyalty.member.closed')}</StatusChip>}
          <div className="loyalty-balance">
            <span className="loyalty-balance-value">
              <bdi>{number(member.balance)}</bdi>
            </span>
            <span className="muted">{t('loyalty.members.balance')}</span>
            {member.tier && <StatusChip tone="info" icon="star">{textIn(member.tier.name, locale)}</StatusChip>}
          </div>
          <FactList
            facts={[
              { id: 'tierPoints', label: t('loyalty.member.tierPoints'), value: number(member.tierPoints) },
              ...(member.nextTier ? [{ id: 'next', label: t('loyalty.member.nextTier', { tier: textIn(member.nextTier.name, locale) }), value: t('loyalty.member.nextTierValue', { count: number(member.nextTier.pointsNeeded) }) }] : []),
              { id: 'joined', label: t('loyalty.member.joined'), value: formatDate(t, member.joinedAt, zone) },
              { id: 'code', label: t('loyalty.member.code'), value: member.referral.code ?? '—', ltr: true },
              { id: 'link', label: t('loyalty.member.link'), value: member.referral.shortUrl ?? member.referral.pageUrl ?? '—', ltr: true },
              ...(member.referredBy ? [{ id: 'by', label: t('loyalty.member.referredBy'), value: member.referredBy.name }] : []),
            ]}
          />
          <div className="loyalty-actions">
            <Link href={`/audience/${member.contact.id}`}>
              {t('loyalty.member.contact')}
            </Link>
            {props.overview.can.edit && member.status === 'active' && !member.referral.shortUrl && member.referral.code && (
              <Button size="sm" icon="copy" loading={busy === 'link'} onClick={() => void act('link', `/v1/loyalty/members/${member.id}/referral-link`)}>
                {t('loyalty.member.makeLink')}
              </Button>
            )}
          </div>
          {props.overview.can.edit && member.status === 'active' && member.rewards.length > 0 && (
            <Card title={t('loyalty.member.redeem')} titleAs="h3">
              <div className="loyalty-inline">
                <SelectField label={t('loyalty.member.reward')} value={rewardId} error={errors.rewardId} options={member.rewards.map((reward) => ({ value: reward.id, label: rewardLabel(reward) }))} onChange={(event) => setRewardId(event.target.value)} />
                <Button variant="primary" loading={busy === 'redeem'} disabled={!rewardId} onClick={() => void act('redeem', `/v1/loyalty/members/${member.id}/redeem`, { rewardId }, (data) => t('loyalty.member.redeemed', { code: String(data.code ?? data.creditNote ?? '') }))}>
                  {t('loyalty.member.redeem')}
                </Button>
              </div>
            </Card>
          )}
          {props.overview.can.manage && member.status === 'active' && (
            <Card title={t('loyalty.member.adjust')} titleAs="h3">
              <div className="loyalty-inline">
                <TextField label={t('loyalty.member.adjustPoints')} inputMode="numeric" dir="ltr" value={adjustPoints} error={errors.points} onChange={(event) => setAdjustPoints(event.target.value)} />
                <TextField label={t('loyalty.member.adjustNote')} value={adjustNote} error={errors.note} maxLength={300} onChange={(event) => setAdjustNote(event.target.value)} />
                <Button
                  loading={busy === 'adjust'}
                  onClick={() =>
                    void act('adjust', `/v1/loyalty/members/${member.id}/adjust`, { points: Number(adjustPoints.replace('−', '-')), note: adjustNote }, () => {
                      setAdjustPoints('');
                      setAdjustNote('');
                      return t('loyalty.saved');
                    })
                  }
                >
                  {t('loyalty.save')}
                </Button>
              </div>
            </Card>
          )}
          <Card title={t('loyalty.member.ledger')} titleAs="h3">
            {member.ledger.length === 0 ? (
              <p className="muted">{t('loyalty.member.none')}</p>
            ) : (
              <ol className="loyalty-list">
                {member.ledger.map((entry) => (
                  <li key={entry.id}>
                    <span>
                      <strong>{t(`loyalty.kind.${keyOf(entry.kind)}` as MessageKey)}</strong>
                      <span className="muted">
                        {' · '}
                        {t(`loyalty.source.label.${keyOf(entry.source)}` as MessageKey)}
                        {entry.note ? ` · ${entry.note}` : ''}
                        {entry.amount ? ` · ${formatMoney(entry.amount.amount, entry.amount.currency, props.grouping)}` : ''}
                        {entry.expiresAt ? ` · ${t('loyalty.member.expires', { date: formatDate(t, entry.expiresAt, zone) })}` : ''}
                      </span>
                    </span>
                    <span className={entry.points < 0 ? 'loyalty-minus' : 'loyalty-plus'}>
                      <bdi>{`${entry.points > 0 ? '+' : '−'}${number(Math.abs(entry.points))}`}</bdi>
                    </span>
                    <span className="muted small">{formatDateTime(t, entry.at, zone)}</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card title={t('loyalty.member.redemptions')} titleAs="h3">
            {member.redemptions.length === 0 ? (
              <p className="muted">{t('loyalty.member.none')}</p>
            ) : (
              <ol className="loyalty-list">
                {member.redemptions.map((r) => (
                  <li key={r.id}>
                    <span>
                      <strong>{textIn(r.reward, locale)}</strong>
                      <span className="muted">
                        {' · '}
                        <bdi dir="ltr">{r.code ?? r.creditNote ?? '—'}</bdi>
                        {r.expiresAt && r.status === 'issued' ? ` · ${t('loyalty.member.expires', { date: formatDate(t, r.expiresAt, zone) })}` : ''}
                      </span>
                    </span>
                    <StatusChip tone={REDEMPTION_TONE[r.status] ?? 'neutral'}>{t(`loyalty.redemption.${keyOf(r.status)}` as MessageKey)}</StatusChip>
                    {props.overview.can.edit && ((r.status === 'issued' && r.delivery === 'code' && (!r.expiresAt || Date.parse(r.expiresAt) > Date.now())) || r.status === 'pending_credit_note') && (
                      <Button size="sm" variant="tertiary" loading={busy === r.id} onClick={() => void act(r.id, `/v1/loyalty/redemptions/${r.id}/cancel`, undefined, () => t('loyalty.saved'))}>
                        {t(r.status === 'pending_credit_note' ? 'loyalty.member.cancelPending' : 'loyalty.member.cancelCode')}
                      </Button>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card title={t('loyalty.member.messages')} titleAs="h3">
            {member.messages.length === 0 ? (
              <p className="muted">{t('loyalty.member.none')}</p>
            ) : (
              <ol className="loyalty-list">
                {member.messages.map((m) => (
                  <li key={m.id}>
                    <strong>{t(`loyalty.message.${keyOf(m.kind)}` as MessageKey)}</strong>
                    <StatusChip tone={MESSAGE_TONE[m.status] ?? 'neutral'}>{t(`loyalty.message.${m.status}` as MessageKey)}</StatusChip>
                    <span className="muted small">{formatDateTime(t, m.at, zone)}</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
          {member.referrals.length > 0 && (
            <Card title={t('loyalty.member.referrals')} titleAs="h3">
              <ol className="loyalty-list">
                {member.referrals.map((r) => (
                  <li key={r.id}>
                    <strong>{r.friend}</strong>
                    <StatusChip tone={REFERRAL_TONE[r.status as ReferralStatus] ?? 'neutral'}>{t(`loyalty.referral.status.${keyOf(r.status)}` as MessageKey)}</StatusChip>
                    <span className="muted small">{formatDate(t, r.at, zone)}</span>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </div>
      )}
    </SideSheet>
  );
}
